import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { verDocumento, type BucketR2 } from '../../../../../lib/documentos/servico.ts';

export const prerender = false;
export const GET: APIRoute = async ({ params, locals }) => {
  const bucket = (env as unknown as { DOCUMENTOS?: BucketR2 }).DOCUMENTOS;
  const r = await verDocumento({ usuario: locals.usuario, repositorio: locals.repositorio, bucket }, params.id ?? '');
  if (r instanceof Response) return r;
  return new Response(r.erro, { status: r.status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'private, no-store' } });
};
