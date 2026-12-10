import { invalidarCache } from '../repositorio/cache.ts';
import type { StatementD1 } from '../repositorio/d1.ts';
import { ID_TAREFA } from './edicao.ts';
import { areaAtual, areasChefiadas, idEquipe, ordemNome, pessoaAtiva, type Equipe } from './equipe.ts';
import { chaveNome } from './responsaveis.ts';

export interface TarefaConferencia {
  id: string; nome: string; responsavel: string | null; unidade: string | null;
  responsavel_usuario_id: string | null; area_id: string | null; ligacao_id: string | null;
  cronograma_id: string; projeto_id: string | null; titulo: string; revisao: number;
  fim_real: string | null; fim_previsto: string | null;
}
export interface LigacaoNome { id: string; chave_nome: string; tipo: 'area' | 'pessoa'; alvo_id: string }
type Tipo = LigacaoNome['tipo'];

export function podeConferir(e: Equipe | null): e is Equipe {
  return e?.ator.perfil === 'admin' || !!e && areasChefiadas(e).size > 0;
}

function visibilidade(e: Equipe) {
  const chefias = areasChefiadas(e);
  return (t: TarefaConferencia) => {
    if (e.ator.perfil === 'admin') return true;
    const usuario = t.responsavel_usuario_id;
    if (usuario && !e.pessoas.has(usuario)) return false;
    const area = usuario && !t.fim_real ? areaAtual(e, usuario)?.id : t.area_id;
    return !!area && chefias.has(area);
  };
}

export async function lerConferencia(e: Equipe) {
  if (!podeConferir(e)) return { tarefas: [] as TarefaConferencia[], ligacoes: [] as LigacaoNome[] };
  const { db, prefeitura } = e;
  const [tarefas, ligacoes] = await Promise.all([
    db.prepare(`SELECT t.id, t.nome, t.responsavel, t.unidade, t.responsavel_usuario_id, t.area_id, t.ligacao_id,
        t.fim_real, t.fim_previsto, t.cronograma_id, c.projeto_id, c.titulo, c.revisao
      FROM etapa_cronograma t JOIN cronograma c ON c.prefeitura_id = t.prefeitura_id AND c.id = t.cronograma_id
      WHERE t.prefeitura_id = ? AND t.removida_em IS NULL`).bind(prefeitura).all(),
    db.prepare('SELECT id, chave_nome, tipo, alvo_id FROM ligacao_nome WHERE prefeitura_id = ? AND desfeito_em IS NULL')
      .bind(prefeitura).all(),
  ]);
  const todas = tarefas.results as TarefaConferencia[];
  const visiveis = visibilidade(e);
  return {
    tarefas: todas.filter(visiveis),
    ligacoes: (ligacoes.results as LigacaoNome[]).filter((l) => e.ator.perfil === 'admin' ||
      l.tipo === 'pessoa' && todas.some((t) => t.ligacao_id === l.id && visiveis(t)) &&
      todas.every((t) => t.ligacao_id !== l.id || !!t.fim_real || visiveis(t))),
  };
}

export function tarefasDoNome(tarefas: TarefaConferencia[], tipo: Tipo, chave: string) {
  return tarefas.filter((t) => !t.responsavel_usuario_id &&
    (tipo === 'pessoa' ? chaveNome(t.responsavel) === chave :
      !t.area_id && !t.ligacao_id && chaveNome(t.unidade) === chave));
}

export function tarefaLigavel(t: TarefaConferencia) {
  return !t.fim_real && !!t.projeto_id && ID_TAREFA.test(t.id);
}

export async function assinatura(tarefas: TarefaConferencia[]): Promise<string> {
  const dados = JSON.stringify(tarefas.map((t) => [t.id, t.revisao]).sort(([a], [b]) => String(a).localeCompare(String(b))));
  const buffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(dados));
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function gruposConferencia(tarefas: TarefaConferencia[], tipo: Tipo) {
  const grupos = new Map<string, { nome: string; tarefas: TarefaConferencia[] }>();
  for (const t of tarefas) {
    const nome = tipo === 'pessoa' ? t.responsavel : t.unidade;
    const chave = chaveNome(nome);
    if (!nome || !chave || t.responsavel_usuario_id || (tipo === 'area' && (t.area_id || t.ligacao_id))) continue;
    if (!grupos.has(chave)) grupos.set(chave, { nome, tarefas: [] });
    grupos.get(chave)!.tarefas.push(t);
  }
  return [...grupos].sort(([, a], [, b]) => ordemNome(a.nome, b.nome));
}

export function sugerirPessoa(nome: string, pessoas: { id: string; nome: string }[]) {
  const chave = chaveNome(nome);
  const termos = new Set(chave.split(' '));
  const pontuar = (pessoa: string) => pessoa === chave ? 100 :
    pessoa.startsWith(chave + ' ') || chave.startsWith(pessoa + ' ') ? 50 :
      pessoa.split(' ').filter((t) => t.length > 2 && termos.has(t)).length;
  return pessoas.map((p) => ({ id: p.id, pontos: pontuar(chaveNome(p.nome)) }))
    .sort((a, b) => b.pontos - a.pontos).find((p) => p.pontos > 0)?.id;
}

export async function gravarConferencia(e: Equipe, campos: URLSearchParams): Promise<number> {
  if (!podeConferir(e)) return 403;
  const { db, prefeitura, ator } = e;
  const admin = ator.perfil === 'admin';
  const chefias = areasChefiadas(e);
  const acao = campos.get('acao');
  const desfazer = acao === 'desfazer';
  const dados = await lerConferencia(e);
  const existente = desfazer
    ? dados.ligacoes.find((l) => l.id === campos.get('ligacao'))
    : dados.ligacoes.find((l) => l.tipo === campos.get('tipo') && l.chave_nome === campos.get('chave'));
  if (desfazer && !existente) return 404;
  const tipo = existente?.tipo ?? campos.get('tipo');
  const chave = existente?.chave_nome ?? campos.get('chave');
  if ((tipo !== 'area' && tipo !== 'pessoa') || !chave || chave.length > 120 ||
      (!desfazer && acao !== 'ligar')) return 400;
  if (tipo === 'area' && !admin) return 403;
  const alvo = desfazer ? existente!.alvo_id : campos.get('alvo');
  if (!idEquipe(alvo) || (!desfazer && existente && existente.alvo_id !== alvo)) return 400;
  let area: string | null = null;
  if (!desfazer && tipo === 'pessoa') {
    if (!await pessoaAtiva(e.central, prefeitura, alvo)) return 400;
    area = areaAtual(e, alvo)?.id ?? null;
    if (!admin && (!area || !chefias.has(area))) return 403;
  }
  if (!desfazer && tipo === 'area') {
    if (!e.areas.some((a) => a.id === alvo && a.ativa === 1)) return 400;
    area = alvo;
  }
  const selecao = campos.get('tarefa');
  if (selecao && !ID_TAREFA.test(selecao)) return 400;
  const tarefas = (desfazer
    ? dados.tarefas.filter((t) => t.ligacao_id === existente!.id)
    : tarefasDoNome(dados.tarefas, tipo, chave).filter((t) => !selecao || t.id === selecao)
  ).filter(tarefaLigavel);
  if (selecao && tarefas.length === 0) return 404;
  if ((!desfazer && tarefas.length === 0) || tarefas.length > 200) return 400;
  if (campos.get('revisoes') !== await assinatura(tarefas)) return 409;
  const agora = new Date().toISOString();
  const ligacao = existente?.id ?? crypto.randomUUID();
  const lote: StatementD1[] = [];
  if (!existente) {
    lote.push(db.prepare('INSERT INTO ligacao_nome (prefeitura_id, id, chave_nome, tipo, alvo_id, ligado_por, ligado_em) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(prefeitura, ligacao, chave, tipo, alvo, ator.id, agora));
  }
  const areasExigidas = new Set<string>();
  if (!admin) {
    if (area) areasExigidas.add(area);
    for (const t of tarefas) {
      const a = desfazer && t.responsavel_usuario_id ? areaAtual(e, t.responsavel_usuario_id)?.id : t.area_id;
      if (!a || !chefias.has(a)) return 403;
      areasExigidas.add(a);
    }
  }
  const porCronograma = new Map(tarefas.map((t) => [t.cronograma_id, t.revisao]));
  for (const [id, revisao] of porCronograma) {
    lote.push(db.prepare(`UPDATE cronograma SET revisao = CASE WHEN revisao = ? AND projeto_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM ligacao_nome WHERE prefeitura_id = ? AND id = ? AND desfeito_em IS NULL)
      AND NOT EXISTS (
        SELECT 1 FROM json_each(?) j WHERE NOT EXISTS (
          SELECT 1 FROM chefia_area h JOIN area_equipe a ON a.prefeitura_id = h.prefeitura_id AND a.id = h.area_id AND a.ativa = 1
          WHERE h.prefeitura_id = ? AND h.area_id = j.value AND h.usuario_id = ? AND h.ate IS NULL
        )
      ) AND (? IS NULL OR ? IS (
        SELECT a.id FROM membro_area m JOIN area_equipe a ON a.prefeitura_id = m.prefeitura_id AND a.id = m.area_id AND a.ativa = 1
        WHERE m.prefeitura_id = ? AND m.usuario_id = ? AND m.ate IS NULL
      )) THEN revisao + 1 ELSE NULL END, editado_na_tela = 1, atualizado_em = ?
      WHERE prefeitura_id = ? AND id = ?`)
      .bind(revisao, prefeitura, ligacao, JSON.stringify([...areasExigidas]), prefeitura, ator.id,
        tipo === 'pessoa' && (!desfazer || !admin) ? alvo : null, desfazer ? areaAtual(e, alvo)?.id ?? null : area,
        prefeitura, alvo, agora, prefeitura, id));
  }
  for (const t of tarefas) {
    lote.push(db.prepare(`UPDATE etapa_cronograma SET responsavel_usuario_id = ?, area_id = ?, ligacao_id = ?, atualizada_por = ?, atualizada_em = ?
      WHERE prefeitura_id = ? AND cronograma_id = ? AND id = ? AND removida_em IS NULL AND fim_real IS NULL`)
      .bind(!desfazer && tipo === 'pessoa' ? alvo : null, desfazer ? null : area, desfazer ? null : ligacao,
        ator.id, agora, prefeitura, t.cronograma_id, t.id));
    lote.push(db.prepare(`INSERT INTO tarefa_evento (prefeitura_id, id, cronograma_id, tarefa_id, tipo, texto, fim_previsto_no_momento, autor_usuario_id, em)
      VALUES (?, ?, ?, ?, ?, ?, date(?), ?, ?)`)
      .bind(prefeitura, crypto.randomUUID(), t.cronograma_id, t.id, desfazer ? 'desligada' : 'ligada', ligacao, t.fim_previsto, ator.id, agora));
  }
  if (desfazer) {
    lote.push(db.prepare(`UPDATE ligacao_nome SET desfeito_em = CASE WHEN NOT EXISTS (
        SELECT 1 FROM etapa_cronograma t WHERE t.prefeitura_id = ? AND t.ligacao_id = ?
          AND t.removida_em IS NULL AND t.fim_real IS NULL
      ) THEN ? ELSE NULL END, desfeito_por = ?
      WHERE prefeitura_id = ? AND id = ? AND desfeito_em IS NULL`).bind(prefeitura, ligacao, agora, ator.id, prefeitura, ligacao));
  }
  try {
    const resultados = await db.batch(lote);
    if (desfazer && !resultados.at(-1)?.meta?.changes) return 409;
  } catch (erro) {
    if (/NOT NULL constraint failed: cronograma\.revisao|UNIQUE constraint failed: ligacao_nome|Área inválida|área ativa|Ligação só pode ser desfeita uma vez/.test(String(erro))) return 409;
    if (/Limite de eventos da tarefa/.test(String(erro))) return 400;
    throw erro;
  }
  invalidarCache(prefeitura);
  return 200;
}
