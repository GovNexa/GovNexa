// Exportação (CSV e Excel) da Gestão das licitações (E12). GET sob /plataforma/ (login do middleware); todos os perfis veem a tela, então todos baixam.
import type { APIRoute } from 'astro';
import { lerFiltros, montarPainel, nomeArquivoCsvLicitacoes, tabelaContratacoes } from '../../contratacoes/painel.ts';
import { hojeBrasilia } from '../../contratacoes/regras.ts';
import { respostaExportacao, type Formato } from '../resposta.ts';

const SEM_CACHE = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

export const rotaLicitacoes = (formato: Formato): APIRoute => async ({ locals, url }) => {
  const repo = locals.repositorio.contratacoes;
  if (!repo) return new Response('Indisponível.', { status: 503, headers: { ...SEM_CACHE, 'Content-Type': 'text/plain; charset=utf-8' } });
  const lista = await repo.listar();
  const ligados = await repo.projetosLigados();
  const pendentes = await repo.listarMarcosPendentes(200);
  const datasPendentes = await repo.datasMarcosPendentes();
  const orgaos = [...new Set(lista.map((c) => c.orgao).filter((o): o is string => !!o))];
  const { filtros } = lerFiltros(url.searchParams, orgaos);
  const hoje = hojeBrasilia();
  const painel = montarPainel(lista, pendentes, filtros, hoje, datasPendentes);
  return respostaExportacao(formato, tabelaContratacoes(painel.filtradas, ligados), nomeArquivoCsvLicitacoes(hoje), 'Licitações', SEM_CACHE);
};
