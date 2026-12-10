import { mesmaOrigem } from '../documentos/http.ts';
import { LIMITE_BYTES } from '../documentos/regras.ts';
import type { BucketR2 } from '../documentos/servico.ts';
import { dentroDoLimite, type Limitador } from '../seguranca/limite.ts';
import { usuarioPode } from '../usuarios/index.ts';
import { LIMITE_CORPO_CRONOGRAMA } from './edicao.ts';
import { contextoTarefa, gravarAcaoTarefa, type ResultadoTarefa } from './tarefa-acoes.ts';
import { enviarAnexoTarefa, removerAnexoTarefa } from './tarefa-anexos.ts';

type Contexto = NonNullable<Awaited<ReturnType<typeof contextoTarefa>>>;
type ConsultarAtor = () => Promise<Contexto | null>;

export function respostaTarefa(resultado: ResultadoTarefa): Response {
  return Response.json(resultado, { status: resultado.ok ? 200 : resultado.status, headers: { 'Cache-Control': 'private, no-store' } });
}
const erro = (status: number, mensagem: string) => respostaTarefa({ ok: false, status, erro: mensagem });

async function receber(request: Request, consultarAtor: ConsultarAtor, limite: Limitador, formato: RegExp, teto: number) {
  if (!mesmaOrigem(request)) return erro(403, 'Pedido de outra origem.');
  const contexto = await consultarAtor();
  if (!contexto || !usuarioPode(contexto.usuario, 'atualizar_propria_tarefa')) return erro(403, 'Sem permissão.');
  const tipo = request.headers.get('content-type') ?? '';
  if (!formato.test(tipo)) return erro(415, 'Formato do pedido inválido.');
  if (!await dentroDoLimite(limite, contexto.usuario.prefeitura_id, contexto.usuario.email)) {
    return erro(429, 'Muitas ações. Tente de novo em um minuto.');
  }
  const tamanho = request.headers.get('content-length') ?? '';
  const bytes = Number(tamanho);
  if (!/^\d+$/.test(tamanho) || !Number.isSafeInteger(bytes) || bytes <= 0 || bytes > teto) return erro(413, 'Tamanho do pedido inválido.');

  const leitor = request.body?.getReader();
  if (!leitor) return erro(400, 'Pedido vazio.');
  const corpo = new Uint8Array(bytes);
  let total = 0;
  try {
    while (true) {
      const { done, value } = await leitor.read();
      if (done) break;
      if (total + value.byteLength > bytes) {
        void leitor.cancel().catch(() => undefined);
        return erro(413, 'Pedido maior que o tamanho informado.');
      }
      corpo.set(value, total);
      total += value.byteLength;
    }
  } catch {
    return erro(400, 'Não foi possível ler o pedido.');
  } finally {
    leitor.releaseLock();
  }
  if (total !== bytes) return erro(400, 'Pedido incompleto.');
  return { contexto, corpo, tipo };
}

export async function atenderAcaoTarefa(request: Request, ator: ConsultarAtor, limite: Limitador, agora?: Date) {
  const pedido = await receber(request, ator, limite, /^application\/json\s*(?:;|$)/i, LIMITE_CORPO_CRONOGRAMA);
  if (pedido instanceof Response) return pedido;
  let dados: unknown;
  try { dados = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(pedido.corpo)); }
  catch { return erro(400, 'Pedido inválido.'); }
  return respostaTarefa(await gravarAcaoTarefa(pedido.contexto, dados, agora));
}

export async function atenderAnexoTarefa(request: Request, ator: ConsultarAtor, limite: Limitador, bucket?: BucketR2, agora?: Date) {
  const pedido = await receber(request, ator, limite, /^multipart\/form-data\s*;/i, LIMITE_BYTES + 1024 * 1024);
  if (pedido instanceof Response) return pedido;
  let form: FormData;
  let dados: { acao?: unknown; tarefa_id?: unknown; id?: unknown };
  try {
    form = await new Response(pedido.corpo, { headers: { 'Content-Type': pedido.tipo } }).formData();
    const json = form.get('dados');
    if (typeof json !== 'string') return erro(400, 'Dados do comprovante ausentes.');
    dados = JSON.parse(json);
    if (!dados || typeof dados !== 'object' || Array.isArray(dados)) return erro(400, 'Dados do comprovante inválidos.');
  } catch { return erro(400, 'Comprovante inválido.'); }
  if (dados.acao === 'remover') return respostaTarefa(await removerAnexoTarefa(pedido.contexto, dados.id, agora));
  if (dados.acao !== 'enviar') return erro(400, 'Ação inválida.');
  const arquivo = form.get('arquivo');
  if (!arquivo || typeof arquivo === 'string') return erro(400, 'Selecione um comprovante.');
  return respostaTarefa(await enviarAnexoTarefa(pedido.contexto, bucket, dados.tarefa_id, arquivo, agora));
}
