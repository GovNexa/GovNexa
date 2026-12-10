import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { nomeArquivoCsvResponsaveis } from '../../../lib/cronograma/painel-responsaveis.ts';
import { csvPainelChefia } from '../../../lib/cronograma/painel-chefia.ts';
import { painelDoPedido, registrarCsv } from '../../../lib/cronograma/painel-pessoas.ts';
import { limitadorDoAmbiente } from '../../../lib/seguranca/limite.ts';
import { usuarioPode } from '../../../lib/usuarios/index.ts';
import { hojeEmBrasilia } from '../../../lib/datas.ts';

export const prerender = false;
const SEM_CACHE = { 'Cache-Control': 'private, no-store' };
const erro = (texto: string, status: number) =>
  new Response(texto, { status, headers: { ...SEM_CACHE, 'Content-Type': 'text/plain; charset=utf-8' } });

export const GET: APIRoute = async ({ locals, url }) => {
  if (!usuarioPode(locals.usuario, 'ver')) return erro('Sem permissão.', 403);
  const hoje = hojeEmBrasilia();
  const dados = await painelDoPedido(env, locals.usuario, locals.repositorio, hoje, url.searchParams);
  if (!dados) return erro('Sem permissão.', 403);
  const { painel, equipe } = dados;
  if (!(await registrarCsv(equipe, painel.filtros, limitadorDoAmbiente(env), locals.usuario.email))) {
    return erro('Muitas ações em pouco tempo. Tente de novo em um minuto.', 429);
  }
  // A marca inicial (BOM) faz o Excel abrir o arquivo em UTF-8; o código-fonte continua sem BOM.
  return new Response(`\uFEFF${csvPainelChefia(painel)}`, {
    headers: {
      ...SEM_CACHE,
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${nomeArquivoCsvResponsaveis(hoje)}"`,
    },
  });
};
