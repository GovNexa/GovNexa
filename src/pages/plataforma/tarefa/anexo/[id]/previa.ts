import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { contextoTarefa, falhaTarefa } from '../../../../../lib/cronograma/tarefa-acoes.ts';
import { verAnexoTarefa } from '../../../../../lib/cronograma/tarefa-anexos.ts';
import { respostaTarefa } from '../../../../../lib/cronograma/tarefa-http.ts';
import type { BucketR2 } from '../../../../../lib/documentos/servico.ts';

export const prerender = false;
export const GET: APIRoute = async ({ locals, params }) => {
  const c = await contextoTarefa(env, locals.usuario, !!locals.repositorio?.podeGravar);
  if (!c) return respostaTarefa(falhaTarefa(403, 'Sem permissão.'));
  const resultado = await verAnexoTarefa(c, (env as unknown as { DOCUMENTOS?: BucketR2 }).DOCUMENTOS, params.id,
    (id) => locals.repositorio.obterProjeto(id));
  return resultado instanceof Response ? resultado : respostaTarefa(resultado);
};
