export const prerender = false;
// GET /plataforma/cronograma/recursos-csv/<id>/ — CSV de envolvidos e recursos do cronograma (E20). Só leitura, sob o login da plataforma.
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { cronogramasNoEscopo, escopoPessoas, lerEquipe } from '../../../../lib/cronograma/equipe.ts';
import { registrarCsv } from '../../../../lib/cronograma/painel-pessoas.ts';
import { ID_CRONOGRAMA } from '../../../../lib/cronograma/edicao.ts';
import { nomeArquivoCsvRecursos, paraCsvRecursos } from '../../../../lib/cronograma/recursos-csv.ts';
import { limitadorDoAmbiente } from '../../../../lib/seguranca/limite.ts';
import { usuarioPode } from '../../../../lib/usuarios/index.ts';
import { hojeEmBrasilia } from '../../../../lib/datas.ts';

const SEM_CACHE = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const texto = (status: number, corpo: string): Response => new Response(corpo, { status, headers: { ...SEM_CACHE, 'Content-Type': 'text/plain; charset=utf-8' } });

export const GET: APIRoute = async ({ locals, params }) => {
  if (!usuarioPode(locals.usuario, 'ver')) return texto(403, 'Sem permissão.');
  const id = String(params.id ?? '');
  if (!ID_CRONOGRAMA.test(id)) return texto(404, 'Cronograma não encontrado.');
  const repo = locals.repositorio;
  if (!repo?.obterCronograma || !repo.listarItensCronograma) return texto(404, 'Envolvidos e recursos indisponíveis neste ambiente.');
  const achado = await repo.obterCronograma(id);
  if (!achado) return texto(404, 'Cronograma não encontrado.');
  const equipe = await lerEquipe(env, locals.usuario);
  const escopo = escopoPessoas(locals.usuario, equipe, !repo.podeGravar);
  // Todas as tarefas saem no arquivo; quem não pode ver a pessoa recebe a coluna Responsável em branco.
  const [cronograma] = cronogramasNoEscopo([achado.cronograma], () => true, equipe);
  const itens = await repo.listarItensCronograma(id);
  if (cronograma.fases.some((f) => f.etapas.some(escopo.permite))
    && !(await registrarCsv(equipe, { cronograma: id }, limitadorDoAmbiente(env), locals.usuario.email))) {
    return texto(429, 'Muitas ações em pouco tempo. Tente de novo em um minuto.');
  }
  // A marca inicial (BOM) faz o Excel abrir o arquivo em UTF-8; o código-fonte continua sem BOM.
  return new Response(`\uFEFF${paraCsvRecursos(cronograma, itens, escopo.permite)}`, {
    headers: {
      ...SEM_CACHE,
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${nomeArquivoCsvRecursos(id, hojeEmBrasilia())}"`,
    },
  });
};
