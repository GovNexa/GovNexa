import { ID_TAREFA } from './edicao.ts';
import { invalidarCache } from '../repositorio/cache.ts';
import type { BancoD1, StatementD1 } from '../repositorio/d1.ts';
import { hojeEmBrasilia } from '../datas.ts';
import { usuarioPode, type Usuario } from '../usuarios/index.ts';
import { pessoaAtiva } from './equipe.ts';
import { statusNaData } from './visoes.ts';
import { ROTULO_ACAO } from '../log/tipos.ts';

export interface ContextoTarefa {
  db: BancoD1;
  usuario: Usuario;
}
export type ResultadoTarefa = { ok: true; id?: string; revisao?: number } | { ok: false; status: number; erro: string };
export const falhaTarefa = (status: number, erro: string): ResultadoTarefa => ({ ok: false, status, erro });
export const sumiuTarefa = () => falhaTarefa(404, 'Tarefa não encontrada.');
const mudou = () => falhaTarefa(409, 'A tarefa mudou. Atualize a página e tente de novo.');

export async function contextoTarefa(env: unknown, sessao: Usuario | null | undefined, gravavel: boolean) {
  const e = env as Record<string, BancoD1 | undefined>;
  if (!sessao?.ativo || !Number.isSafeInteger(sessao.prefeitura_id)) return null;
  const db = e[`DB_PREFEITURA_${sessao.prefeitura_id}`];
  if (!gravavel || !db || !e.DB_CENTRAL) return null;
  const ator = await pessoaAtiva(e.DB_CENTRAL, sessao.prefeitura_id, sessao.id);
  return ator ? { db, usuario: { ...sessao, ...ator } } : null;
}

export const ehIdTarefa = (id: unknown): id is string => typeof id === 'string' && ID_TAREFA.test(id);
export function deslocarDia(dia: string, dias: number): string {
  const d = new Date(`${dia}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

interface TarefaAtiva {
  cronograma_id: string; projeto_id: string; revisao: number; responsavel_usuario_id: string | null;
  inicio_previsto: string | null; inicio_real: string | null; fim_real: string | null; fim_previsto: string | null;
}
export const buscarTarefa = (c: ContextoTarefa, id: string) => c.db.prepare(`
  SELECT t.cronograma_id, c.projeto_id, c.revisao, t.responsavel_usuario_id, t.inicio_previsto, t.inicio_real, t.fim_real, t.fim_previsto
  FROM etapa_cronograma t JOIN cronograma c ON c.prefeitura_id = t.prefeitura_id AND c.id = t.cronograma_id
  WHERE t.prefeitura_id = ? AND t.id = ? AND t.removida_em IS NULL AND c.projeto_id IS NOT NULL
`).bind(c.usuario.prefeitura_id, id).first<TarefaAtiva>();

export const posseTarefa = (c: ContextoTarefa) => usuarioPode(c.usuario, 'gerir_tarefas') ? null : c.usuario.id;
export const CONDICAO_POSSE = '(? IS NULL OR t.responsavel_usuario_id = ?)';

export function historicoTarefa(c: ContextoTarefa, tipo: keyof typeof ROTULO_ACAO, agora: string, projeto: string,
  tarefa: string, registro: string, descricao = ROTULO_ACAO[tipo]): StatementD1 {
  const detalhes = JSON.stringify({ projeto_id: projeto, campos: { tarefa_id: tarefa, registro_id: registro } });
  return c.db.prepare(`
    INSERT INTO evento_sistema (id, prefeitura_id, tipo, origem, autor, em, descricao, detalhes)
    SELECT ?, ?, ?, 'cronograma', ?, ?, ?, ? WHERE changes() = 1
  `).bind(crypto.randomUUID(), c.usuario.prefeitura_id, tipo, c.usuario.email, agora, descricao, detalhes);
}

const EVENTOS = {
  iniciar: ['iniciada', 'tarefa_iniciada'],
  concluir: ['concluida', 'tarefa_concluida'],
  reabrir: ['reaberta', 'tarefa_reaberta'],
  comentar: ['comentario', 'tarefa_comentada'],
} as const;

function dataPermitida(data: unknown, hoje: string): data is string {
  if (typeof data !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data) || data > hoje || data < deslocarDia(hoje, -30)) return false;
  const d = new Date(`${data}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === data;
}

export async function gravarAcaoTarefa(c: ContextoTarefa, bruto: unknown, agora = new Date()): Promise<ResultadoTarefa> {
  if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) return falhaTarefa(400, 'Pedido inválido.');
  const { acao, tarefa_id: id, revisao, data, comentario, motivo } = bruto as Record<string, unknown>;
  if (typeof acao !== 'string' || !Object.hasOwn(EVENTOS, acao) || !ehIdTarefa(id)) return falhaTarefa(400, 'Ação ou tarefa inválida.');
  const [tipo, tipoHistorico] = EVENTOS[acao as keyof typeof EVENTOS];
  const posse = posseTarefa(c);
  if (acao === 'reabrir' && posse !== null) return falhaTarefa(403, 'Seu perfil não permite reabrir tarefas.');
  const mudaEstado = acao !== 'comentar';
  if (mudaEstado && (typeof revisao !== 'number' || !Number.isSafeInteger(revisao) || revisao < 0)) {
    return falhaTarefa(400, 'Atualize a página para obter a revisão do cronograma.');
  }
  const brutoTexto = acao === 'comentar' ? comentario : motivo;
  const texto = acao === 'comentar' || acao === 'reabrir' ? typeof brutoTexto === 'string' ? brutoTexto.trim() : '' : null;
  if (texto !== null && (!texto || texto.length > 2000)) {
    return falhaTarefa(400, acao === 'comentar' ? 'Informe um comentário de até 2000 caracteres.' : 'Informe um motivo de até 2000 caracteres.');
  }
  const hoje = hojeEmBrasilia(agora);
  const dia = data === undefined ? hoje : data;
  if ((acao === 'iniciar' || acao === 'concluir') && !dataPermitida(dia, hoje)) {
    return falhaTarefa(400, 'Informe uma data entre hoje e 30 dias atrás.');
  }
  const tarefa = await buscarTarefa(c, id);
  if (!tarefa) return sumiuTarefa();
  if (posse !== null && tarefa.responsavel_usuario_id !== posse) return falhaTarefa(403, 'A tarefa foi atribuída a outra pessoa.');
  let { inicio_real: inicio, fim_real: fim } = tarefa;
  if (mudaEstado && revisao !== tarefa.revisao) return mudou();
  if (acao === 'iniciar') {
    if (inicio || fim) return mudou();
    inicio = dia as string;
  } else if (acao === 'concluir') {
    if (fim) return mudou();
    if (inicio && (dia as string) < inicio) return falhaTarefa(400, 'A conclusão deve ser no dia do início ou depois.');
    fim = dia as string;
    inicio ??= fim;
  } else if (acao === 'reabrir') {
    if (!fim) return mudou();
    fim = null;
  }

  const { db, usuario: { prefeitura_id: pref, email, id: autor } } = c;
  const em = agora.toISOString();
  const lote = [db.prepare(`
    UPDATE cronograma SET editado_na_tela = 1, atualizado_em = ?${mudaEstado ? ', revisao = revisao + 1' : ''}
    WHERE prefeitura_id = ? AND id = ? AND projeto_id = ? ${mudaEstado ? 'AND revisao = ?' : ''}
      AND EXISTS (SELECT 1 FROM etapa_cronograma t WHERE t.prefeitura_id = cronograma.prefeitura_id
        AND t.cronograma_id = cronograma.id AND t.id = ? AND t.removida_em IS NULL AND ${CONDICAO_POSSE})
  `).bind(em, pref, tarefa.cronograma_id, tarefa.projeto_id, ...(mudaEstado ? [revisao] : []), id, posse, posse)];
  if (mudaEstado) {
    lote.push(db.prepare(`
      UPDATE etapa_cronograma AS t SET inicio_real = ?, fim_real = ?, status = ?, atualizada_por = ?, atualizada_em = ?
      WHERE changes() = 1 AND t.prefeitura_id = ? AND t.id = ? AND t.cronograma_id = ?
        AND t.removida_em IS NULL AND ${CONDICAO_POSSE}
    `).bind(inicio, fim, statusNaData({ ...tarefa, inicio_real: inicio, fim_real: fim }, hoje), email, em, pref, id, tarefa.cronograma_id, posse, posse));
  }
  const evento = crypto.randomUUID();
  lote.push(
    db.prepare(`
      INSERT INTO tarefa_evento (prefeitura_id, id, cronograma_id, tarefa_id, tipo, texto, fim_previsto_no_momento, autor_usuario_id, em)
      SELECT t.prefeitura_id, ?, t.cronograma_id, t.id, ?, ?, date(t.fim_previsto), ?, ?
      FROM etapa_cronograma t WHERE changes() = 1 AND t.prefeitura_id = ? AND t.id = ?
    `).bind(evento, tipo, texto, autor, em, pref, id),
    historicoTarefa(c, tipoHistorico, em, tarefa.projeto_id, id, evento,
      acao === 'comentar' ? `Comentário registrado (${evento}).` : undefined),
  );
  try {
    const registros = await db.batch(lote);
    if (registros.at(-2)?.meta?.changes !== 1) return mudou();
  } catch (erro) {
    if (/Limite de (eventos|comentários) da tarefa/.test(String(erro))) return falhaTarefa(409, 'A tarefa atingiu o limite de registros.');
    return falhaTarefa(503, 'Não foi possível gravar a ação. Tente de novo.');
  }
  invalidarCache(pref);
  return { ok: true, id: evento, ...(mudaEstado ? { revisao: tarefa.revisao + 1 } : {}) };
}
