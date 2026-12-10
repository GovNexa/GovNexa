// Modelos de cronograma (entrega 2): leitura e gravação pelo administrador. A prefeitura vem sempre da sessão.
// As linhas de modelo não são apagadas (0013): editar cria uma versão nova e desativa a anterior, no mesmo lote.
import { texto } from '../carteira/cadastro.ts';
import { hojeEmBrasilia } from '../datas.ts';
import { chaveNome } from './responsaveis.ts';
import { idEquipe, ordemNome, type Equipe } from './equipe.ts';
import { lerTarefasTexto, MAX_MODELOS_ATIVOS, TIPOS_OBRA, type TarefaModelo } from './modelos-regras.ts';

export interface ModeloCronograma { id: string; tipo_obra: string; nome: string; ativo: number; tarefas: TarefaModelo[] }
export type ResultadoModelo = { status: 200 } | { status: 400 | 403 | 404 | 409; erro: string };

const MUDOU = 'Este modelo foi desativado ou alterado. Recarregue a página.';

export async function lerModelos(e: Equipe): Promise<ModeloCronograma[]> {
  const [modelos, tarefas] = await Promise.all([
    e.db.prepare('SELECT id, tipo_obra, nome, ativo FROM modelo_cronograma WHERE prefeitura_id = ?').bind(e.prefeitura).all(),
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
  return modelos.results
    .map((m): ModeloCronograma => ({ id: m.id, tipo_obra: m.tipo_obra, nome: m.nome, ativo: Number(m.ativo), tarefas: porModelo.get(m.id) ?? [] }))
    .sort((a, b) => ordemNome(a.tipo_obra, b.tipo_obra) || ordemNome(a.nome, b.nome));
}

export async function gravarModelo(e: Equipe, campos: URLSearchParams, hoje: string = hojeEmBrasilia()): Promise<ResultadoModelo> {
  if (e.ator.perfil !== 'admin') return { status: 403, erro: 'Sem permissão.' };
  const acao = campos.get('acao');
  const id = campos.get('modelo') ?? '';
  if (acao !== 'salvar' && acao !== 'desativar' && acao !== 'ativar') return { status: 400, erro: 'Ação inválida.' };
  const modelos = await e.db.prepare('SELECT id, tipo_obra, nome, ativo FROM modelo_cronograma WHERE prefeitura_id = ?').bind(e.prefeitura).all();
  const atual = id && idEquipe(id) ? modelos.results.find((m) => m.id === id) : undefined;
  if ((id || acao !== 'salvar') && !atual) return { status: 404, erro: 'Modelo não encontrado.' };
  const ativos = modelos.results.filter((m) => Number(m.ativo) === 1);
  const repetido = (tipo: string, nome: string) => ativos.some((m) => m.id !== atual?.id && m.tipo_obra === tipo && chaveNome(m.nome) === chaveNome(nome));
  const REPETIDO = 'Já existe um modelo ativo com este nome neste tipo de obra.';
  const CHEIO = `Há ${MAX_MODELOS_ATIVOS} modelos ativos: desative algum antes.`;

  if (acao !== 'salvar') {
    const ativar = acao === 'ativar';
    if (ativar && Number(atual!.ativo) !== 1) {
      if (repetido(atual!.tipo_obra, atual!.nome)) return { status: 409, erro: REPETIDO };
      if (ativos.length >= MAX_MODELOS_ATIVOS) return { status: 409, erro: CHEIO };
    }
    await e.db.batch([e.db.prepare('UPDATE modelo_cronograma SET ativo = ? WHERE prefeitura_id = ? AND id = ?').bind(ativar ? 1 : 0, e.prefeitura, id)]);
    return { status: 200 };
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

  const novo = crypto.randomUUID();
  const lote = [];
  // NOT NULL aborta o lote inteiro se outra pessoa já tiver trocado ou desativado a versão lida.
  if (atual) lote.push(e.db.prepare('UPDATE modelo_cronograma SET ativo = CASE WHEN ativo = 1 THEN 0 ELSE NULL END WHERE prefeitura_id = ? AND id = ?').bind(e.prefeitura, atual.id));
  lote.push(
    e.db.prepare('INSERT INTO modelo_cronograma (prefeitura_id, id, tipo_obra, nome) VALUES (?, ?, ?, ?)').bind(e.prefeitura, novo, tipo, nome),
    // Um comando só para as até 200 tarefas: json_each com um único parâmetro (limite do D1: 100 por comando).
    e.db.prepare(`INSERT INTO modelo_tarefa (prefeitura_id, modelo_id, ordem, fase, nome, duracao_prevista, area_id)
      SELECT ?, ?, key + 1, json_extract(value, '$.fase'), json_extract(value, '$.nome'), json_extract(value, '$.duracao_prevista'), json_extract(value, '$.area_id')
        FROM json_each(?)`).bind(e.prefeitura, novo, JSON.stringify(lido.tarefas)),
  );
  try {
    await e.db.batch(lote);
  } catch (erro) {
    if (/NOT NULL constraint failed: modelo_cronograma\.ativo/.test(String(erro))) return { status: 409, erro: MUDOU };
    throw erro;
  }
  return { status: 200 };
}
