// GET /plataforma/cronograma/recursos-{csv,xlsx}/<id>/ — Exportação (CSV e Excel) de envolvidos e recursos do cronograma (E20). Só leitura, sob o login da plataforma.
import type { APIRoute } from 'astro';
import { ID_CRONOGRAMA } from '../../cronograma/edicao.ts';
import { nomeArquivoCsvRecursos, tabelaRecursos } from '../../cronograma/recursos-csv.ts';
import { usuarioPode } from '../../usuarios/index.ts';
import { hojeEmBrasilia } from '../../datas.ts';
import { respostaExportacao, type Formato } from '../resposta.ts';

const SEM_CACHE = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const texto = (status: number, corpo: string): Response => new Response(corpo, { status, headers: { ...SEM_CACHE, 'Content-Type': 'text/plain; charset=utf-8' } });

export const rotaRecursos = (formato: Formato): APIRoute => async ({ locals, params }) => {
  if (!usuarioPode(locals.usuario, 'ver')) return texto(403, 'Sem permissão.');
  const id = String(params.id ?? '');
  if (!ID_CRONOGRAMA.test(id)) return texto(404, 'Cronograma não encontrado.');
  const repo = locals.repositorio;
  if (!repo?.obterCronograma || !repo.listarItensCronograma) return texto(404, 'Envolvidos e recursos indisponíveis neste ambiente.');
  const achado = await repo.obterCronograma(id);
  if (!achado) return texto(404, 'Cronograma não encontrado.');
  const itens = await repo.listarItensCronograma(id);
  return respostaExportacao(formato, tabelaRecursos(achado.cronograma, itens), nomeArquivoCsvRecursos(id, hojeEmBrasilia()), 'Envolvidos e recursos', SEM_CACHE);
};
