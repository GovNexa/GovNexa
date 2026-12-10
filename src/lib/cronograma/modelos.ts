// Modelos de cronograma (entrega 2): leitura e gravação pelo administrador. A prefeitura vem sempre da sessão.
// As linhas de modelo não são apagadas (0013): editar cria uma versão nova e desativa a anterior, no mesmo lote.
import { texto } from '../carteira/cadastro.ts';
import { hojeEmBrasilia } from '../datas.ts';
import { chaveNome } from './responsaveis.ts';
import { idEquipe, ordemNome, type Equipe } from './equipe.ts';
import { lerTarefasTexto, MAX_MODELOS_ATIVOS, MAX_VERSOES_MODELO, TIPOS_OBRA, type TarefaModelo } from './modelos-regras.ts';

export interface ModeloCronograma { id: string; tipo_obra: string; nome: string; ativo: number; tarefas: TarefaModelo[] }
export type ResultadoModelo = { status: 200 } | { status: 400 | 403 | 404 | 409; erro: string };

const MUDOU = 'Os modelos foram alterados por outra pessoa. Recarregue a página e tente de novo.';
const chave = (tipo: string, nome: string) => `${tipo}|${chaveNome(nome)}`;
// rowid cresce a cada versão gravada (modelo nunca é apagado): maior = mais recente.
const CABECALHOS = 'SELECT rowid AS versao, id, tipo_obra, nome, ativo FROM modelo_cronograma WHERE prefeitura_id = ? ORDER BY rowid DESC';

/** Modelos ativos e, para cada tipo e nome sem versão ativa, só a versão desativada mais recente. */
export async function lerModelos(e: Equipe): Promise<ModeloCronograma[]> {
  const [modelos, tarefas] = await Promise.all([
    e.db.prepare(CABECALHOS).bind(e.prefeitura).all(),
    e.db.prepare(`SELECT t.modelo_id, t.fase, t.nome, t.duracao_prevista, t.area_id FROM modelo_tarefa t
        JOIN modelo_cronograma m ON m.prefeitura_id = t.prefeitura_id AND m.id = t.modelo_id AND m.ativo = 1
       WHERE t.prefeitura_id = ? ORDER BY t.modelo_id, t.ordem`).bind(e.prefeitura).all(),
  ]);
  const porModelo = new Map<string, TarefaModelo[]>();
  for (const t of tarefas.results) {
    const lista = porModelo.get(t.modelo_id) ?? [];
    lista.push({ fase: t.fase ?? '', nome: t.nome, duracao_prevista: t.duracao_prevista ?? null, area_id: t.area_id ?? null });
    porModelo.set(t.modelo_id, lista);
  }
  const usados = new Set(modelos.results.filter((m) => Number(m.ativo) === 1).map((m) => chave(m.tipo_obra, m.nome)));
  return modelos.results
    .filter((m) => Number(m.ativo) === 1 || (!usados.has(chave(m.tipo_obra, m.nome)) && usados.add(chave(m.tipo_obra, m.nome))))
    .map((m): ModeloCronograma => ({ id: m.id, tipo_obra: m.tipo_obra, nome: m.nome, ativo: Number(m.ativo), tarefas: porModelo.get(m.id) ?? [] }))
    .sort((a, b) => ordemNome(a.tipo_obra, b.tipo_obra) || ordemNome(a.nome, b.nome));
}

export async function gravarModelo(e: Equipe, campos: URLSearchParams, hoje: string = hojeEmBrasilia()): Promise<ResultadoModelo> {
  if (e.ator.perfil !== 'admin') return { status: 403, erro: 'Sem permissão.' };
  const acao = campos.get('acao');
  const id = campos.get('modelo') ?? '';
  if (acao !== 'salvar' && acao !== 'desativar' && acao !== 'ativar') return { status: 400, erro: 'Ação inválida.' };
  const modelos = await e.db.prepare(CABECALHOS).bind(e.prefeitura).all();
  const atual = id && idEquipe(id) ? modelos.results.find((m) => m.id === id) : undefined;
  if ((id || acao !== 'salvar') && !atual) return { status: 404, erro: 'Modelo não encontrado.' };
  const ativos = modelos.results.filter((m) => Number(m.ativo) === 1);
  const REPETIDO = 'Já existe um modelo ativo com este nome neste tipo de obra.';
  const CHEIO = `Há ${MAX_MODELOS_ATIVOS} modelos ativos: desative algum antes.`;
  const repetido = (tipo: string, nome: string) => ativos.some((m) => m.id !== atual?.id && chave(m.tipo_obra, m.nome) === chave(tipo, nome));
  // O nome é comparado sem acento nem maiúsculas, o que o SQL não faz. Por isso o próprio comando só aceita, como ativos do
  // mesmo tipo, os modelos já conferidos aqui: qualquer um gravado ou reativado depois da leitura derruba a gravação.
  const conferidos = (tipo: string, nome: string) => JSON.stringify(modelos.results
    .filter((m) => m.id === atual?.id || chave(m.tipo_obra, m.nome) !== chave(tipo, nome)).map((m) => m.id));

  if (acao === 'desativar') {
    await e.db.batch([e.db.prepare('UPDATE modelo_cronograma SET ativo = 0 WHERE prefeitura_id = ? AND id = ?').bind(e.prefeitura, id)]);
    return { status: 200 };
  }
  if (acao === 'ativar') {
    if (Number(atual!.ativo) === 1) return { status: 200 };
    if (repetido(atual!.tipo_obra, atual!.nome)) return { status: 409, erro: REPETIDO };
    if (modelos.results.some((m) => Number(m.versao) > Number(atual!.versao) && chave(m.tipo_obra, m.nome) === chave(atual!.tipo_obra, atual!.nome))) {
      return { status: 409, erro: 'Há uma versão mais nova deste modelo. Reative a mais recente.' };
    }
    if (ativos.length >= MAX_MODELOS_ATIVOS) return { status: 409, erro: CHEIO };
    const [r] = await e.db.batch([e.db.prepare(`UPDATE modelo_cronograma SET ativo = 1 WHERE prefeitura_id = ? AND id = ?
        AND (SELECT count(*) FROM modelo_cronograma WHERE prefeitura_id = ? AND ativo = 1) < ?
        AND NOT EXISTS (SELECT 1 FROM modelo_cronograma WHERE prefeitura_id = ? AND tipo_obra = ? AND (ativo = 1 OR rowid > ?)
              AND id NOT IN (SELECT value FROM json_each(?)))`)
      .bind(e.prefeitura, id, e.prefeitura, MAX_MODELOS_ATIVOS, e.prefeitura, atual!.tipo_obra, atual!.versao, conferidos(atual!.tipo_obra, atual!.nome))]);
    return r.meta?.changes ? { status: 200 } : { status: 409, erro: MUDOU };
  }

  const tipo = campos.get('tipo_obra') ?? '';
  const nomeBruto = campos.get('nome') ?? '';
  const nome = Array.from(nomeBruto.trim()).length > 120 ? null : texto(nomeBruto, 120);
  if (!TIPOS_OBRA.includes(tipo)) return { status: 400, erro: 'Escolha o tipo de obra.' };
  if (!nome) return { status: 400, erro: 'O nome do modelo é obrigatório e tem até 120 letras.' };
  const lido = lerTarefasTexto(campos.get('tarefas') ?? '', e.areas, hoje);
  if (!lido.ok) return { status: 400, erro: lido.erro };
  if (atual && Number(atual.ativo) !== 1) return { status: 409, erro: MUDOU };
  if (repetido(tipo, nome)) return { status: 409, erro: REPETIDO };
  if (!atual && ativos.length >= MAX_MODELOS_ATIVOS) return { status: 409, erro: CHEIO };
  if (modelos.results.length >= MAX_VERSOES_MODELO) return { status: 409, erro: `Limite de ${MAX_VERSOES_MODELO} versões de modelos atingido.` };

  const novo = crypto.randomUUID();
  const anterior = atual?.id ?? '';
  const GRAVOU = 'EXISTS (SELECT 1 FROM modelo_cronograma WHERE prefeitura_id = ? AND id = ?)';
  const lote = [
    // Todas as condições ficam no primeiro comando; os demais só valem se a versão nova existir.
    e.db.prepare(`INSERT INTO modelo_cronograma (prefeitura_id, id, tipo_obra, nome)
        SELECT ?, ?, ?, ?
         WHERE (SELECT count(*) FROM modelo_cronograma WHERE prefeitura_id = ?) < ?
           AND (SELECT count(*) FROM modelo_cronograma WHERE prefeitura_id = ? AND ativo = 1 AND id <> ?) < ?
           AND (? = '' OR EXISTS (SELECT 1 FROM modelo_cronograma WHERE prefeitura_id = ? AND id = ? AND ativo = 1))
           AND NOT EXISTS (SELECT 1 FROM modelo_cronograma WHERE prefeitura_id = ? AND tipo_obra = ? AND ativo = 1
                 AND id NOT IN (SELECT value FROM json_each(?)))`)
      .bind(e.prefeitura, novo, tipo, nome, e.prefeitura, MAX_VERSOES_MODELO, e.prefeitura, anterior, MAX_MODELOS_ATIVOS,
        anterior, e.prefeitura, anterior, e.prefeitura, tipo, conferidos(tipo, nome)),
    // Um comando só para as até 200 tarefas: json_each com um único parâmetro (limite do D1: 100 por comando).
    e.db.prepare(`INSERT INTO modelo_tarefa (prefeitura_id, modelo_id, ordem, fase, nome, duracao_prevista, area_id)
        SELECT ?, ?, key + 1, json_extract(value, '$.fase'), json_extract(value, '$.nome'), json_extract(value, '$.duracao_prevista'), json_extract(value, '$.area_id')
          FROM json_each(?) WHERE ${GRAVOU}`).bind(e.prefeitura, novo, JSON.stringify(lido.tarefas), e.prefeitura, novo),
  ];
  if (atual) {
    lote.push(e.db.prepare(`UPDATE modelo_cronograma SET ativo = 0 WHERE prefeitura_id = ? AND id = ? AND ${GRAVOU}`).bind(e.prefeitura, atual.id, e.prefeitura, novo));
  }
  const [r] = await e.db.batch(lote);
  return r.meta?.changes ? { status: 200 } : { status: 409, erro: MUDOU };
}
