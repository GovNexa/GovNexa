// Exportação (CSV e Excel) do painel Responsáveis (E13). GET sob /plataforma/ (login do middleware), só leitura.
import type { APIRoute } from 'astro';
import { carregarCarteira } from '../../carteira/carga.ts';
import { carregarCronogramas } from '../../cronograma/carga.ts';
import { montarPainel, nomeArquivoCsvResponsaveis, tabelaResponsaveis } from '../../cronograma/painel-responsaveis.ts';
import { usuarioPode } from '../../usuarios/index.ts';
import { hojeEmBrasilia } from '../../datas.ts';
import { respostaExportacao, type Formato } from '../resposta.ts';

const SEM_CACHE = { 'Cache-Control': 'private, no-store' };

export const rotaResponsaveis = (formato: Formato): APIRoute => ({ locals, url }) => {
  if (!usuarioPode(locals.usuario, 'ver')) {
    return new Response('Sem permissão.', { status: 403, headers: { ...SEM_CACHE, 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  const hoje = hojeEmBrasilia();
  const nomes = new Map(carregarCarteira().projetos.map((p) => [p.id, p.nome]));
  const painel = montarPainel(carregarCronogramas().cronogramas, hoje, nomes, url.searchParams);
  return respostaExportacao(formato, tabelaResponsaveis(painel.lista), nomeArquivoCsvResponsaveis(hoje), 'Responsáveis', SEM_CACHE);
};
