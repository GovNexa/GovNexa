// Exportação (CSV e Excel) do relatório de inconsistências (E10). GET sob /plataforma/ (login do middleware), só para a equipe e só leitura.
import type { APIRoute } from 'astro';
import { podeVerEquipe } from '../../gestao/equipe.ts';
import { nomeArquivoCsv, tabelaInconsistencias } from '../../gestao/inconsistencias.ts';
import { relatorioDaRequisicao } from '../../gestao/inconsistencias-carga.ts';
import { respostaExportacao, type Formato } from '../resposta.ts';

const SEM_CACHE = { 'Cache-Control': 'private, no-store' };

export const rotaInconsistencias = (formato: Formato): APIRoute => async ({ locals, url }) => {
  if (!podeVerEquipe(locals.usuario)) {
    return new Response('Sem permissão.', { status: 403, headers: { ...SEM_CACHE, 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  const tela = await relatorioDaRequisicao(locals.repositorio, url.searchParams);
  return respostaExportacao(formato, tabelaInconsistencias(tela.relatorio.itens), nomeArquivoCsv(tela.hoje), 'Inconsistências', SEM_CACHE);
};
