import { usuarioPode } from '../usuarios/index.ts';
import { cabecalhoDownload, ID_DOCUMENTO, nomeSeguro, sha256Hex, validarArquivo } from '../documentos/regras.ts';
import { CONTAGEM_ENVIOS, LIMITE_ENVIOS_POR_HORA, parametrosEnvios } from '../documentos/limite-envios.ts';
import type { BucketR2 } from '../documentos/servico.ts';
import { podePrevia, responderPrevia, respostaSemPrevia } from '../documentos/previa.ts';
import { invalidarCache } from '../repositorio/cache.ts';
import {
  buscarTarefa, CONDICAO_POSSE, ehIdTarefa, falhaTarefa, historicoTarefa, posseTarefa, sumiuTarefa, type ContextoTarefa,
} from './tarefa-acoes.ts';

const LIMITE_ATIVOS_POR_PESSOA = 300;
const limiteEnvios = () => falhaTarefa(429, 'Limite de envios por hora ou de comprovantes ativos atingido.');
const erroRegistro = () => falhaTarefa(503, 'Não foi possível registrar o comprovante. Tente de novo.');
const semArmazenamento = () => falhaTarefa(503, 'Armazenamento de comprovantes indisponível.');
const anexoAusente = () => ({ ok: false, status: 404, erro: 'Comprovante não encontrado.' } as const);
const ehIdAnexo = (id: unknown): id is string => typeof id === 'string' && ID_DOCUMENTO.test(id);

const COTA_ANEXO = `${CONTAGEM_ENVIOS} < ? AND (
  SELECT count(*) FROM tarefa_anexo WHERE prefeitura_id = ? AND enviado_por_usuario_id = ? AND removido_em IS NULL
) < ?`;

export async function enviarAnexoTarefa(c: ContextoTarefa, bucket: BucketR2 | undefined, id: unknown, arquivo: File,
  agora = new Date()) {
  if (!ehIdTarefa(id)) return falhaTarefa(400, 'Tarefa inválida.');
  if (!bucket) return semArmazenamento();
  const tarefa = await buscarTarefa(c, id);
  if (!tarefa) return sumiuTarefa();
  const posse = posseTarefa(c);
  if (posse !== null && tarefa.responsavel_usuario_id !== posse) return falhaTarefa(403, 'A tarefa foi atribuída a outra pessoa.');
  const validado = validarArquivo(arquivo.name, new Uint8Array(await arquivo.slice(0, 16).arrayBuffer()), arquivo.size);
  if (!validado.ok) return falhaTarefa(400, validado.erro);
  const { db, usuario: { prefeitura_id: pref, id: autor, email } } = c;
  const desde = new Date(agora.getTime() - 3600_000).toISOString();
  const cota = [...parametrosEnvios(pref, email, autor, desde), LIMITE_ENVIOS_POR_HORA, pref, autor, LIMITE_ATIVOS_POR_PESSOA];
  const podeEnviar = async () => !!(await db.prepare(`SELECT ${COTA_ANEXO} AS ok`).bind(...cota).first<{ ok: number }>())?.ok;
  if (!await podeEnviar()) return limiteEnvios();

  const hash = await sha256Hex(arquivo);
  const anexo = crypto.randomUUID();
  const chave = `tarefas-anexo/${pref}/${anexo}`;
  try {
    await bucket.put(chave, arquivo, { httpMetadata: { contentType: validado.mime } });
  } catch {
    return semArmazenamento();
  }

  const em = agora.toISOString();
  const limpar = () => bucket.delete(chave).catch(() => console.warn('[tarefas] Falha ao limpar comprovante no R2', chave));
  try {
    const [, gravado] = await db.batch([
      db.prepare(`
        UPDATE cronograma SET editado_na_tela = 1, atualizado_em = ?
        WHERE prefeitura_id = ? AND id = ? AND projeto_id = ? AND ${COTA_ANEXO}
          AND EXISTS (SELECT 1 FROM etapa_cronograma t WHERE t.prefeitura_id = cronograma.prefeitura_id
            AND t.cronograma_id = cronograma.id AND t.id = ? AND t.removida_em IS NULL AND ${CONDICAO_POSSE})
      `).bind(em, pref, tarefa.cronograma_id, tarefa.projeto_id, ...cota, id, posse, posse),
      db.prepare(`
        INSERT INTO tarefa_anexo (prefeitura_id, id, projeto_id, cronograma_id, tarefa_id, nome_original, chave_r2,
          tipo_mime, tamanho_bytes, sha256, enviado_por_usuario_id, enviado_em)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1
      `).bind(pref, anexo, tarefa.projeto_id, tarefa.cronograma_id, id, validado.nome, chave, validado.mime, arquivo.size, hash, autor, em),
      historicoTarefa(c, 'tarefa_anexo_enviado', em, tarefa.projeto_id, id, anexo),
    ]);
    if (gravado?.meta?.changes !== 1) {
      await limpar();
      return await podeEnviar() ? sumiuTarefa() : limiteEnvios();
    }
  } catch (erro) {
    await limpar();
    if (/limite (?:total )?de anexos|Anexo já existe|UNIQUE constraint failed: tarefa_anexo/i.test(String(erro))) {
      return falhaTarefa(409, 'Comprovante repetido ou limite da tarefa atingido.');
    }
    return erroRegistro();
  }
  invalidarCache(pref);
  return { ok: true, id: anexo } as const;
}

// Em tarefa aberta com responsável, vale a área vigente. Em tarefa encerrada ou sem responsável, vale a área gravada.
const REMOVIVEL = `
  a.prefeitura_id = ? AND a.id = ? AND a.removido_em IS NULL
  AND EXISTS (
    SELECT 1 FROM etapa_cronograma t JOIN cronograma c ON c.prefeitura_id = t.prefeitura_id AND c.id = t.cronograma_id
    WHERE t.prefeitura_id = a.prefeitura_id AND t.id = a.tarefa_id AND t.cronograma_id = a.cronograma_id
      AND t.removida_em IS NULL AND c.projeto_id = a.projeto_id AND (
        a.enviado_por_usuario_id = ? OR ? = 'admin' OR (? = 'gestor' AND EXISTS (
          SELECT 1 FROM chefia_area h JOIN area_equipe e ON e.prefeitura_id = h.prefeitura_id AND e.id = h.area_id
          WHERE h.prefeitura_id = t.prefeitura_id AND h.usuario_id = ? AND h.ate IS NULL AND e.ativa = 1
            AND h.area_id = CASE WHEN t.fim_real IS NULL AND t.responsavel_usuario_id IS NOT NULL THEN (
              SELECT m.area_id FROM membro_area m WHERE m.prefeitura_id = t.prefeitura_id
                AND m.usuario_id = t.responsavel_usuario_id AND m.ate IS NULL
            ) ELSE t.area_id END
        ))
      )
  )
`;

export async function removerAnexoTarefa(c: ContextoTarefa, id: unknown, agora = new Date()) {
  if (!ehIdAnexo(id)) return anexoAusente();
  const { db, usuario: { prefeitura_id: pref, id: autor, perfil } } = c;
  const alvo = await db.prepare('SELECT cronograma_id, projeto_id, tarefa_id FROM tarefa_anexo WHERE prefeitura_id = ? AND id = ? AND removido_em IS NULL')
    .bind(pref, id).first<{ cronograma_id: string; projeto_id: string; tarefa_id: string }>();
  if (!alvo) return anexoAusente();
  const em = agora.toISOString();
  const filtro = [pref, id, autor, perfil, perfil, autor];
  try {
    const [, removido] = await db.batch([
      db.prepare(`
        UPDATE cronograma SET editado_na_tela = 1, atualizado_em = ?
        WHERE prefeitura_id = ? AND id = ? AND projeto_id = ?
          AND EXISTS (SELECT 1 FROM tarefa_anexo a WHERE ${REMOVIVEL})
      `).bind(em, pref, alvo.cronograma_id, alvo.projeto_id, ...filtro),
      db.prepare(`
        UPDATE tarefa_anexo AS a SET removido_em = ?, removido_por_usuario_id = ?
        WHERE changes() = 1 AND ${REMOVIVEL}
      `).bind(em, autor, ...filtro),
      historicoTarefa(c, 'tarefa_anexo_removido', em, alvo.projeto_id, alvo.tarefa_id, id),
    ]);
    if (removido?.meta?.changes !== 1) return anexoAusente();
  } catch {
    return erroRegistro();
  }
  invalidarCache(pref);
  return { ok: true, id } as const;
}

export async function baixarAnexoTarefa(c: ContextoTarefa, bucket: BucketR2 | undefined, id: unknown,
  verObra: (id: string) => Promise<unknown>) {
  if (!usuarioPode(c.usuario, 'ver')) return falhaTarefa(403, 'Sem permissão.');
  if (!ehIdAnexo(id)) return anexoAusente();
  if (!bucket) return semArmazenamento();
  const visivel = await obterAnexoVisivel(c, id, verObra);
  if (!visivel.ok) return visivel;
  const a = visivel.arquivo;
  const objeto = await bucket.get(a.chave_r2).catch(() => null);
  if (!objeto) return anexoAusente();
  return new Response(objeto.body, {
    headers: {
      'Content-Type': a.tipo_mime,
      'Content-Length': String(objeto.size),
      'Content-Disposition': cabecalhoDownload(nomeSeguro(a.nome_original) || 'comprovante'),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
}

export async function obterAnexoVisivel(c: ContextoTarefa, id: unknown, verObra: (id: string) => Promise<unknown>) {
  if (!usuarioPode(c.usuario, 'ver')) return { ok: false, status: 403, erro: 'Sem permissão.' } as const;
  if (!ehIdAnexo(id)) return anexoAusente();
  const a = await c.db.prepare(`
    SELECT a.projeto_id, a.chave_r2, a.nome_original, a.tipo_mime
    FROM tarefa_anexo a JOIN etapa_cronograma t ON t.prefeitura_id = a.prefeitura_id AND t.id = a.tarefa_id
    JOIN cronograma c ON c.prefeitura_id = t.prefeitura_id AND c.id = t.cronograma_id
    WHERE a.prefeitura_id = ? AND a.id = ? AND a.removido_em IS NULL AND t.removida_em IS NULL
      AND c.id = a.cronograma_id AND c.projeto_id = a.projeto_id
  `).bind(c.usuario.prefeitura_id, id).first<{ projeto_id: string; chave_r2: string; nome_original: string; tipo_mime: string }>();
  if (!a || !await verObra(a.projeto_id)) return anexoAusente();
  return { ok: true, arquivo: a } as const;
}

export async function verAnexoTarefa(c: ContextoTarefa, bucket: BucketR2 | undefined, id: unknown,
  verObra: (id: string) => Promise<unknown>) {
  if (!usuarioPode(c.usuario, 'ver')) return falhaTarefa(403, 'Sem permissão.');
  if (!ehIdAnexo(id)) return anexoAusente();
  if (!bucket) return semArmazenamento();
  const visivel = await obterAnexoVisivel(c, id, verObra);
  if (!visivel.ok) return visivel;
  const a = visivel.arquivo;
  if (!podePrevia(a.nome_original, a.tipo_mime)) return respostaSemPrevia();
  try {
    const objeto = await bucket.get(a.chave_r2);
    if (!objeto) return anexoAusente();
    return await responderPrevia(a.nome_original, a.tipo_mime, objeto);
  } catch {
    return anexoAusente();
  }
}
