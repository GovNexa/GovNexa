// Envio, download e remoção de documentos (etapa 3.4). Sem dependência do Astro: recebe o R2, o repositório e o usuário.
// Segurança: permissão por perfil, projeto da própria prefeitura, chave do R2 gerada aqui (nunca vinda do navegador),
// tipo conferido pelo conteúdo, download sempre como anexo e remoção só lógica.
import { usuarioPode, type Usuario } from '../usuarios/index.ts';
import type { RepositorioProjetos } from '../repositorio/tipos.ts';
import { LIMITE_BYTES, CODIGO_TIPO, ID_DOCUMENTO, ID_PROJETO, cabecalhoDownload, sha256Hex, validarArquivo } from './regras.ts';
import type { DocumentoComChave, RepositorioDocumentos } from './repositorio.ts';
import { podePrevia, responderPrevia, respostaSemPrevia } from './previa.ts';
import { ERRO_LIMITE_ENVIOS, LIMITE_ENVIOS_POR_HORA } from './limite-envios.ts';

export interface BucketR2 {
  put(chave: string, valor: ArrayBuffer | Uint8Array | Blob, opcoes?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(chave: string): Promise<{ body: ReadableStream; size: number } | null>;
  head?(chave: string): Promise<{ size: number } | null>;
  delete(chave: string): Promise<void>;
}
export interface Contexto { usuario: Usuario; repositorio: RepositorioProjetos; bucket: BucketR2 | undefined; }
export type Resultado = { ok: true; id?: string; aviso?: string } | { ok: false; status: number; erro: string };

const falha = (status: number, erro: string) => ({ ok: false, status, erro } as const);
const prontos = (c: Contexto) => !!c.bucket && !!c.repositorio.documentos && c.repositorio.prefeituraId !== undefined;

export { LIMITE_ENVIOS_POR_HORA };
export const ERRO_TIPO = 'Tipo de documento inválido ou desativado.';
export const ERRO_MUDOU = 'O documento mudou enquanto você classificava. Confira e tente de novo.';

/** '' = sem tipo; senão, tipo ATIVO da prefeitura. Valor que não é texto (campo ausente, arquivo) é inválido. */
async function resolverTipo(docs: RepositorioDocumentos, bruto: unknown): Promise<{ ok: true; codigo: string | null } | { ok: false }> {
  if (typeof bruto !== 'string') return { ok: false };
  const t = bruto.trim();
  if (!t) return { ok: true, codigo: null };
  if (!CODIGO_TIPO.test(t)) return { ok: false };
  return (await docs.listarTipos()).some((x) => x.codigo === t) ? { ok: true, codigo: t } : { ok: false };
}

/** Confere só o perfil e o armazenamento, sem ler o corpo do pedido: as rotas chamam antes de abrir o formulário. */
export function podeEnviar(c: Contexto): Resultado {
  if (!usuarioPode(c.usuario, 'enviar_documento')) return falha(403, 'Seu perfil não permite enviar documentos.');
  if (!prontos(c)) return falha(503, 'Armazenamento de documentos indisponível.');
  return { ok: true };
}

export async function enviarDocumento(c: Contexto, projetoId: string, nome: string, arquivo: Blob, tipoBruto: unknown = ''): Promise<Resultado> {
  const pode = podeEnviar(c);
  if (!pode.ok) return pode;
  if (!ID_PROJETO.test(projetoId) || !(await c.repositorio.obterProjeto(projetoId))) return falha(404, 'Projeto não encontrado.');
  const cabecalho = new Uint8Array(await arquivo.slice(0, 16).arrayBuffer());
  const v = validarArquivo(nome, cabecalho, arquivo.size);
  if (!v.ok) return falha(400, v.erro);
  const docs = c.repositorio.documentos!;
  const tipo = await resolverTipo(docs, tipoBruto);
  if (!tipo.ok) return falha(400, ERRO_TIPO);
  const umaHoraAtras = new Date(Date.now() - 3600_000).toISOString();
  if ((await docs.enviosDesde(c.usuario.email, umaHoraAtras, c.usuario.id)) >= LIMITE_ENVIOS_POR_HORA) return falha(429, ERRO_LIMITE_ENVIOS);
  const hash = await sha256Hex(arquivo);
  const repetido = await docs.duplicado(projetoId, hash);
  if (repetido) return falha(409, `Este arquivo já foi enviado neste projeto (“${repetido.nome_original}”).`);
  const id = crypto.randomUUID();
  const chave = `${c.repositorio.prefeituraId}/${projetoId}/${id}`;
  try {
    await c.bucket!.put(chave, arquivo, { httpMetadata: { contentType: v.mime } });
  } catch {
    return falha(503, 'Armazenamento de documentos indisponível.');
  }
  try {
    await docs.registrar({ id, projeto_id: projetoId, nome_original: v.nome, chave_r2: chave, tipo_mime: v.mime, tamanho_bytes: arquivo.size, sha256: hash, enviado_por: c.usuario.email, tipo_codigo: tipo.codigo }, { usuario: c.usuario.id, desde: umaHoraAtras });
  } catch (erro) {
    await c.bucket!.delete(chave).catch(() => console.warn('[documentos] arquivo órfão no R2 (limpeza falhou)', chave));
    if (erro instanceof Error && erro.message === ERRO_LIMITE_ENVIOS) return falha(429, ERRO_LIMITE_ENVIOS);
    // Dois envios iguais ao mesmo tempo: o índice único do banco deixa passar só um.
    if (/UNIQUE constraint failed/i.test(String(erro))) return falha(409, 'Este arquivo já foi enviado neste projeto.');
    if (/Tipo de documento inválido/.test(String(erro))) return falha(400, ERRO_TIPO);
    return falha(503, 'Não foi possível registrar o documento. Tente de novo.');
  }
  return { ok: true, id };
}

export async function obterDocumentoVisivel(c: Contexto, id: string): Promise<
  { ok: true; arquivo: DocumentoComChave } | ReturnType<typeof falha>
> {
  if (!usuarioPode(c.usuario, 'ver')) return falha(403, 'Sem permissão.');
  if (!prontos(c)) return falha(503, 'Armazenamento de documentos indisponível.');
  if (!ID_DOCUMENTO.test(id)) return falha(404, 'Documento não encontrado.');
  const d = await c.repositorio.documentos!.obter(id);
  if (!d) return falha(404, 'Documento não encontrado.');
  return { ok: true, arquivo: d };
}

export async function baixarDocumento(c: Contexto, id: string): Promise<Response | Resultado> {
  const visivel = await obterDocumentoVisivel(c, id);
  if (!visivel.ok) return visivel;
  const d = visivel.arquivo;
  const objeto = await c.bucket!.get(d.chave_r2);
  if (!objeto) return falha(404, 'Arquivo não encontrado no armazenamento.');
  return new Response(objeto.body, {
    headers: {
      'Content-Type': d.tipo_mime, 'Content-Length': String(objeto.size),
      'Content-Disposition': cabecalhoDownload(d.nome_original),
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store',
    },
  });
}

export async function verDocumento(c: Contexto, id: string) {
  const visivel = await obterDocumentoVisivel(c, id);
  if (!visivel.ok) return visivel;
  const d = visivel.arquivo;
  if (!podePrevia(d.nome_original, d.tipo_mime)) return respostaSemPrevia();
  try {
    const objeto = await c.bucket!.get(d.chave_r2);
    if (!objeto) return falha(404, 'Arquivo não encontrado no armazenamento.');
    return await responderPrevia(d.nome_original, d.tipo_mime, objeto);
  } catch {
    return falha(503, 'Armazenamento de documentos indisponível.');
  }
}

export async function removerDocumento(c: Contexto, id: string): Promise<Resultado> {
  if (!usuarioPode(c.usuario, 'enviar_documento')) return falha(403, 'Seu perfil não permite remover documentos.');
  if (!prontos(c)) return falha(503, 'Armazenamento de documentos indisponível.');
  if (!ID_DOCUMENTO.test(id)) return falha(404, 'Documento não encontrado.');
  return (await c.repositorio.documentos!.remover(id, c.usuario.email)) ? { ok: true } : falha(404, 'Documento não encontrado.');
}

export async function classificarDocumento(c: Contexto, id: string, tipoBruto: unknown): Promise<Resultado> {
  if (!usuarioPode(c.usuario, 'enviar_documento')) return falha(403, 'Seu perfil não permite classificar documentos.');
  if (!prontos(c)) return falha(503, 'Armazenamento de documentos indisponível.');
  if (!ID_DOCUMENTO.test(id)) return falha(404, 'Documento não encontrado.');
  const docs = c.repositorio.documentos!;
  const d = await docs.obter(id);
  if (!d) return falha(404, 'Documento não encontrado.');
  const de = d.tipo_codigo ?? null;
  // Manter o tipo atual não é troca, mesmo que ele tenha sido desativado depois.
  if (typeof tipoBruto === 'string' && tipoBruto.trim() === (de ?? '')) return { ok: true };
  const tipo = await resolverTipo(docs, tipoBruto);
  if (!tipo.ok) return falha(400, ERRO_TIPO);
  const nomes = await docs.nomesTipos();
  const nome = (codigo: string | null) => (codigo ? nomes[codigo] ?? codigo : 'Sem tipo');
  // O Histórico mostra esta frase; as chaves do evento são tipo_de/tipo_para para não se confundirem com troca de etapa.
  const descricao = `Tipo do documento ${d.nome_original}: ${nome(de)} → ${nome(tipo.codigo)}`;
  const r = await docs.classificar(id, de, tipo.codigo, c.usuario.email, d.projeto_id, descricao);
  if (r === 'tipo') return falha(400, ERRO_TIPO);
  if (r === 'mudou') return falha(409, ERRO_MUDOU);
  return { ok: true };
}

export { LIMITE_BYTES };
