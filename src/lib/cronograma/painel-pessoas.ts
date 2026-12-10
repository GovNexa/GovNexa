import type { RepositorioProjetos } from '../repositorio/tipos.ts';
import type { Usuario } from '../usuarios/tipos.ts';
import { carregarCarteira } from '../carteira/carga.ts';
import { carregarCronogramas } from './carga.ts';
import { dentroDoLimite, type Limitador } from '../seguranca/limite.ts';
import { escopoPessoas, lerEquipe, type Equipe } from './equipe.ts';
import { montarPainelChefia, type LinhaTarefaPainel } from './painel-chefia.ts';
import { tarefasEmMaos } from './painel-responsaveis.ts';
import { tempoNaMao } from './responsaveis.ts';
import type { Cronograma } from './tipos.ts';

async function lerTarefas(equipe: Equipe) {
  const { db, prefeitura } = equipe;
  const r = await db.prepare(`
    SELECT t.id, t.nome, t.cronograma_id, c.titulo AS cronograma, c.projeto_id, p.nome AS obra,
      t.area_id, t.unidade, t.responsavel_usuario_id, t.responsavel, t.fim_previsto, t.fim_real,
      (SELECT CASE WHEN e.tipo = 'concluida' THEN e.fim_previsto_no_momento END FROM tarefa_evento e
        WHERE e.prefeitura_id = t.prefeitura_id AND e.cronograma_id = t.cronograma_id
          AND e.tarefa_id = t.id AND e.tipo IN ('concluida', 'reaberta')
        ORDER BY e.em DESC, e.id DESC LIMIT 1) AS prazo_conclusao,
      (SELECT max(e.em) FROM tarefa_evento e WHERE e.prefeitura_id = t.prefeitura_id
        AND e.cronograma_id = t.cronograma_id AND e.tarefa_id = t.id
        AND e.tipo IN ('iniciada', 'concluida', 'reaberta', 'ligada', 'desligada')) AS ultimo_estado,
      (SELECT max(tr.registrado_em) FROM troca_responsavel tr WHERE tr.prefeitura_id = t.prefeitura_id
        AND tr.cronograma_id = t.cronograma_id AND tr.tarefa_id = t.id AND tr.tipo = 'troca') AS ultima_troca,
      comentario.em AS comentario_em, comentario.texto AS comentario,
      (SELECT sum(r.valor_estimado_centavos) FROM tarefa_recurso r WHERE r.prefeitura_id = t.prefeitura_id
        AND r.cronograma_id = t.cronograma_id AND r.tarefa_id = t.id AND r.removido_em IS NULL) AS estimado,
      (SELECT sum(r.valor_utilizado_centavos) FROM tarefa_recurso r WHERE r.prefeitura_id = t.prefeitura_id
        AND r.cronograma_id = t.cronograma_id AND r.tarefa_id = t.id AND r.removido_em IS NULL) AS utilizado
    FROM etapa_cronograma t
    JOIN cronograma c ON c.prefeitura_id = t.prefeitura_id AND c.id = t.cronograma_id
    LEFT JOIN projeto p ON p.prefeitura_id = c.prefeitura_id AND p.id = c.projeto_id
    LEFT JOIN tarefa_evento comentario ON comentario.prefeitura_id = t.prefeitura_id AND comentario.id = (
      SELECT e.id FROM tarefa_evento e WHERE e.prefeitura_id = t.prefeitura_id AND e.cronograma_id = t.cronograma_id
        AND e.tarefa_id = t.id AND e.tipo = 'comentario' ORDER BY e.em DESC, e.id DESC LIMIT 1)
    WHERE t.prefeitura_id = ? AND t.removida_em IS NULL
  `).bind(prefeitura).all();
  return r.results as Omit<LinhaTarefaPainel, 'maos'>[];
}

/** Junta a cada linha o tempo na mão e o alerta, calculados como no painel anterior (E13). */
function comTempo(linhas: Omit<LinhaTarefaPainel, 'maos'>[], cronogramas: Cronograma[], hoje: string): LinhaTarefaPainel[] {
  const chave = (cronograma: string, tarefa: string | null) => JSON.stringify([cronograma, tarefa]);
  const maos = new Map(tarefasEmMaos(cronogramas, hoje, new Map()).map((i) => [chave(i.cronogramaId, i.tarefaId), i]));
  return linhas.map((l) => ({ ...l, maos: maos.get(chave(l.cronograma_id, l.id)) ?? null }));
}

function tarefasExemplo(hoje: string): LinhaTarefaPainel[] {
  const nomes = new Map(carregarCarteira().projetos.map((p) => [p.id, p.nome]));
  return carregarCronogramas().cronogramas.flatMap((c) => c.fases.flatMap((f) => f.etapas.map((t) => {
    const tempo = tempoNaMao(t, hoje);
    return {
      id: t.id ?? null, nome: t.nome, cronograma_id: c.id, cronograma: c.titulo, projeto_id: c.projeto_id,
      obra: c.projeto_id ? nomes.get(c.projeto_id) ?? null : null, area_id: null, unidade: tempo.unidade,
      responsavel_usuario_id: null, responsavel: tempo.responsavel, fim_previsto: t.fim_previsto, fim_real: t.fim_real,
      prazo_conclusao: null, ultimo_estado: null, ultima_troca: null, comentario_em: null, comentario: null,
      estimado: null, utilizado: null,
      maos: tarefasEmMaos([{ ...c, fases: [{ ...f, etapas: [t] }] }], hoje, nomes)[0] ?? null,
    };
  })));
}

export async function painelDoPedido(env: unknown, usuario: Usuario, repo: RepositorioProjetos, hoje: string, busca: URLSearchParams) {
  const exemplo = !repo.podeGravar;
  const equipe = exemplo ? null : await lerEquipe(env, usuario);
  if (!exemplo && !equipe) return null;
  const escopo = escopoPessoas(equipe ? { ...usuario, ...equipe.ator } : usuario, equipe, exemplo);
  const linhas = equipe
    ? comTempo(await lerTarefas(equipe), await repo.listarCronogramas(), hoje)
    : tarefasExemplo(hoje);
  return { painel: montarPainelChefia(linhas, hoje, busca, equipe, escopo), escopo, equipe };
}

/** Registra a geração do CSV ou do Excel, respeitando o limite por pessoa. false = limite estourado (a rota responde 429 e não grava). */
export async function registrarCsv(
  equipe: Equipe | null, filtros: object, limitador: Limitador, email: string, formato: 'csv' | 'xlsx' = 'csv',
): Promise<boolean> {
  if (!equipe) return true;
  if (!(await dentroDoLimite(limitador, equipe.prefeitura, email))) return false;
  const { db, prefeitura, ator } = equipe;
  // Nome em texto livre nunca vai para o Histórico, que todos veem.
  const semNomes = JSON.stringify(filtros, (_, v) => typeof v === 'string' && v.startsWith('texto:') ? 'nome sem cadastro' : v);
  const descricao = `${formato === 'xlsx' ? 'Excel' : 'CSV'} por pessoa gerado por ${ator.id}. Filtros ${semNomes}`;
  await db.batch([db.prepare(`INSERT INTO evento_sistema (prefeitura_id, id, tipo, origem, autor, em, descricao)
    VALUES (?, ?, 'csv_pessoas_gerado', 'cronograma', ?, ?, ?)`)
    .bind(prefeitura, crypto.randomUUID(), ator.id, new Date().toISOString(), descricao)]);
  return true;
}
