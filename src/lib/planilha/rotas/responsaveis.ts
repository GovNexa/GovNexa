// Exportação (CSV e Excel) do painel Responsáveis. GET sob /plataforma/ (login do middleware).
// Permissão, escopo, filtros, limite e Histórico são os mesmos para os dois formatos.
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { nomeArquivoCsvResponsaveis } from '../../cronograma/painel-responsaveis.ts';
import { tabelaPainelChefia } from '../../cronograma/painel-chefia.ts';
import { painelDoPedido, registrarCsv } from '../../cronograma/painel-pessoas.ts';
import { limitadorDoAmbiente } from '../../seguranca/limite.ts';
import { usuarioPode } from '../../usuarios/index.ts';
import { hojeEmBrasilia } from '../../datas.ts';
import { respostaExportacao, type Formato } from '../resposta.ts';

const SEM_CACHE = { 'Cache-Control': 'private, no-store' };
const erro = (texto: string, status: number) =>
  new Response(texto, { status, headers: { ...SEM_CACHE, 'Content-Type': 'text/plain; charset=utf-8' } });

export const rotaResponsaveis = (formato: Formato): APIRoute => async ({ locals, url }) => {
  if (!usuarioPode(locals.usuario, 'ver')) return erro('Sem permissão.', 403);
  const hoje = hojeEmBrasilia();
  const dados = await painelDoPedido(env, locals.usuario, locals.repositorio, hoje, url.searchParams);
  if (!dados) return erro('Sem permissão.', 403);
  const { painel, equipe } = dados;
  if (!(await registrarCsv(equipe, painel.filtros, limitadorDoAmbiente(env), locals.usuario.email, formato))) {
    return erro('Muitas ações em pouco tempo. Tente de novo em um minuto.', 429);
  }
  return respostaExportacao(formato, tabelaPainelChefia(painel), nomeArquivoCsvResponsaveis(hoje), 'Responsáveis', SEM_CACHE);
};
