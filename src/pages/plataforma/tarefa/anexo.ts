import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { contextoTarefa } from '../../../lib/cronograma/tarefa-acoes.ts';
import { atenderAnexoTarefa } from '../../../lib/cronograma/tarefa-http.ts';
import type { BucketR2 } from '../../../lib/documentos/servico.ts';
import { limitadorDoAmbiente } from '../../../lib/seguranca/limite.ts';

export const prerender = false;
export const POST: APIRoute = ({ request, locals }) =>
  atenderAnexoTarefa(request, () => contextoTarefa(env, locals.usuario, !!locals.repositorio?.podeGravar),
    limitadorDoAmbiente(env), (env as unknown as { DOCUMENTOS?: BucketR2 }).DOCUMENTOS);
