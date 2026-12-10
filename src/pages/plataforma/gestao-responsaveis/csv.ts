// CSV do painel Responsáveis (E13). GET sob /plataforma/ (login do middleware), só leitura.
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { nomeArquivoCsvResponsaveis, paraCsvAreas, paraCsvResponsaveis } from '../../../lib/cronograma/painel-responsaveis.ts';
import { painelDoPedido, registrarCsv } from '../../../lib/cronograma/painel-pessoas.ts';
import { limitadorDoAmbiente } from '../../../lib/seguranca/limite.ts';
import { usuarioPode } from '../../../lib/usuarios/index.ts';
import { hojeEmBrasilia } from '../../../lib/datas.ts';

export const prerender = false;
const SEM_CACHE = { 'Cache-Control': 'private, no-store' };

export const GET: APIRoute = async ({ locals, url }) => {
  if (!usuarioPode(locals.usuario, 'ver')) {
    return new Response('Sem permissão.', { status: 403, headers: { ...SEM_CACHE, 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  const hoje = hojeEmBrasilia();
  const { painel, escopo, equipe } = await painelDoPedido(env, locals.usuario, locals.repositorio, hoje, url.searchParams);
  if (escopo.porPessoa && !(await registrarCsv(equipe, painel.filtros, limitadorDoAmbiente(env), locals.usuario.email))) {
    return new Response('Muitas ações em pouco tempo. Tente de novo em um minuto.', { status: 429, headers: { ...SEM_CACHE, 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  // A marca inicial (BOM) faz o Excel abrir o arquivo em UTF-8; o código-fonte continua sem BOM.
  return new Response(`\uFEFF${escopo.porPessoa ? paraCsvResponsaveis(painel.lista) : paraCsvAreas(painel.areas)}`, {
    headers: {
      ...SEM_CACHE,
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${nomeArquivoCsvResponsaveis(hoje)}"`,
    },
  });
};
