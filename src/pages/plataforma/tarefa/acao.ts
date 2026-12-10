import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { contextoTarefa } from '../../../lib/cronograma/tarefa-acoes.ts';
import { atenderAcaoTarefa } from '../../../lib/cronograma/tarefa-http.ts';
import { limitadorDoAmbiente } from '../../../lib/seguranca/limite.ts';

export const prerender = false;
export const POST: APIRoute = ({ request, locals }) =>
  atenderAcaoTarefa(request, () => contextoTarefa(env, locals.usuario, !!locals.repositorio?.podeGravar), limitadorDoAmbiente(env));
