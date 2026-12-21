import { dataBr, dataHoraBr, hojeEmBrasilia } from '../datas.ts';
import { paraCsvTabela } from '../log/visoes.ts';
import type { Tabela } from '../planilha/xlsx.ts';
import { areaAtual, ordemNome, type Equipe } from './equipe.ts';
import { ROTA_RESPONSAVEIS } from './navegacao.ts';
import { ROTULO_SEM_AREA, ROTULO_SEM_PESSOA, SEM, situacaoDoItem, type TarefaEmMaos } from './painel-responsaveis.ts';
import { dinheiro } from './recursos-csv.ts';
import { chaveNome } from './responsaveis.ts';

export const METRICAS = {
  abertas: 'Abertas',
  atrasadas: 'Atrasadas',
  noPrazo: 'Concluídas no prazo',
  foraDoPrazo: 'Concluídas fora do prazo',
  semRegistro: 'Concluídas sem registro',
  dias: 'Dias parados',
  emAndamento: 'Em andamento',
  aIniciar: 'A iniciar',
  maos: 'Dias em mãos',
  atencao: 'Atenção',
  urgente: 'Urgente',
} as const;
type Metrica = keyof typeof METRICAS;
export const metricas = Object.keys(METRICAS) as Metrica[];

export interface LinhaTarefaPainel {
  id: string | null; nome: string; cronograma_id: string; cronograma: string;
  projeto_id: string | null; obra: string | null; area_id: string | null; unidade: string | null;
  responsavel_usuario_id: string | null; responsavel: string | null;
  fim_previsto: string | null; fim_real: string | null; prazo_conclusao: string | null;
  ultimo_estado: string | null; ultima_troca: string | null;
  comentario_em: string | null; comentario: string | null;
  estimado: number | null; utilizado: number | null;
  /** Tempo na mão e alerta de duração (E13); nulo em tarefa concluída. */
  maos: TarefaEmMaos | null;
}

type Grupo = { chave: string; nome: string };
type Situacao = 'abertas' | 'atrasadas' | 'noPrazo' | 'foraDoPrazo' | 'semRegistro';
type Tarefa = {
  id: string | null; nome: string; cronograma: string; cronogramaId: string;
  obra: Grupo; projetoId: string | null; area: Grupo; pessoa: Grupo | null;
  situacao: Situacao; fimReal: string | null; prazo: string | null;
  dias: number | null; desde: string | null; comentarioEm: string | null; comentario: string | null;
  estimado: number | null; utilizado: number | null; maos: TarefaEmMaos | null;
};

interface FiltrosPainel {
  area: string | null; obra: string | null; pessoa: string | null; propria: boolean; soAlerta: boolean; metrica: Metrica | null;
}

function agrupar(tarefas: Tarefa[], eixo: 'area' | 'obra' | 'pessoa') {
  type Linha = Grupo & { totais: Record<Metrica, number>; areas: string[]; maisAntiga: { tarefa: string; dias: number } | null };
  const grupos = new Map<string, Linha>();
  for (const t of tarefas) {
    const grupo = t[eixo];
    if (!grupo) continue;
    let linha = grupos.get(grupo.chave);
    if (!linha) {
      linha = { ...grupo, totais: Object.fromEntries(metricas.map((m) => [m, 0])) as Record<Metrica, number>, areas: [], maisAntiga: null };
      grupos.set(grupo.chave, linha);
    }
    if (t.situacao === 'atrasadas') linha.totais.abertas++;
    linha.totais[t.situacao]++;
    linha.totais.dias += t.dias ?? 0;
    if (t.area.chave !== SEM && !linha.areas.includes(t.area.nome)) linha.areas.push(t.area.nome);
    const m = t.maos;
    if (!m) continue;
    if (m.alerta) linha.totais[m.alerta]++;
    if (!m.iniciada) { linha.totais.aIniciar++; continue; }
    linha.totais.emAndamento++;
    linha.totais.maos += eixo === 'pessoa' ? m.diasPessoa : m.diasArea;
    if (!linha.maisAntiga || m.diasAtual > linha.maisAntiga.dias) linha.maisAntiga = { tarefa: t.nome, dias: m.diasAtual };
  }
  for (const g of grupos.values()) g.areas.sort(ordemNome);
  return [...grupos.values()].sort((a, b) => ordemNome(a.nome, b.nome) || ordemNome(a.chave, b.chave));
}

function naMetrica(t: Tarefa, metrica: Metrica): boolean {
  if (metrica === 'dias') return t.dias !== null;
  if (metrica === 'abertas') return aberto(t);
  if (metrica === 'emAndamento' || metrica === 'maos') return !!t.maos?.iniciada;
  if (metrica === 'aIniciar') return !!t.maos && !t.maos.iniciada;
  if (metrica === 'atencao' || metrica === 'urgente') return t.maos?.alerta === metrica;
  return t.situacao === metrica;
}

const semArea: Grupo = { chave: SEM, nome: ROTULO_SEM_AREA };
const semPessoa: Grupo = { chave: SEM, nome: ROTULO_SEM_PESSOA };
const propria: Grupo = { chave: 'propria', nome: 'Minhas tarefas' };
const inativo: Grupo = { chave: 'inativo', nome: 'Responsável inativo' };
const aberto = (t: Tarefa) => t.situacao === 'abertas' || t.situacao === 'atrasadas';
const rotuloSituacao: Record<Situacao, string> = {
  abertas: 'Aberta', atrasadas: 'Atrasada', noPrazo: 'Concluída no prazo',
  foraDoPrazo: 'Concluída fora do prazo', semRegistro: 'Concluída sem registro',
};
export const situacaoChefia = (t: Tarefa) => rotuloSituacao[t.situacao];
/** Atenção, Urgente, No prazo... pela duração prevista. Só em tarefa aberta que o perfil pode ver por pessoa. */
export const situacaoTempo = (t: Tarefa) => (t.pessoa && t.maos ? situacaoDoItem(t.maos) : '');

const INVALIDO = '__filtro_invalido__';

function chaveVisivel(valor: string | null, grupos: Grupo[]) {
  if (!valor) return null;
  if (grupos.some((g) => g.chave === valor)) return valor;
  // Links anteriores ao L3 usavam nomes. Um nome ambíguo nunca seleciona pessoas ou áreas.
  const achados = grupos.filter((g) => chaveNome(g.nome) === chaveNome(valor));
  return achados.length === 1 ? achados[0].chave : INVALIDO;
}

export function montarPainelChefia(
  linhas: LinhaTarefaPainel[], hoje: string, busca: URLSearchParams, equipe: Equipe | null,
  escopo: { admin: boolean; chefias: Set<string> },
) {
  const gestor = equipe?.ator.perfil === 'gestor';
  const porPessoa = escopo.admin || escopo.chefias.size > 0;
  const tarefas: Tarefa[] = [];
  for (const t of linhas) {
    const id = t.responsavel_usuario_id;
    const minha = !!equipe && id === equipe.ator.id;
    const cadastrada = id ? equipe?.pessoas.get(id) : null;
    const a = !t.fim_real && id && equipe
      ? areaAtual(equipe, id)
      : equipe?.areas.find((area) => area.id === t.area_id);
    const area = a ? { chave: a.id, nome: a.nome }
      : !equipe && t.unidade ? { chave: `texto:${chaveNome(t.unidade)}`, nome: t.unidade } : semArea;
    const chefiada = !!a && escopo.chefias.has(a.id);
    if (gestor && !chefiada && !minha) continue;
    // Gestor com chefia também vê o próprio nome em tarefa fora da área; sem chefia, ela fica em "Minhas tarefas".
    const nominal = escopo.admin || chefiada || (minha && porPessoa);
    const pessoa = nominal
      ? id ? cadastrada ? { chave: `id:${id}`, nome: cadastrada.nome } : inativo
        : t.responsavel ? { chave: `texto:${chaveNome(t.responsavel)}`, nome: t.responsavel } : semPessoa
      : minha ? propria : null;
    const diasDesde = t.ultimo_estado && t.ultima_troca
      ? Date.parse(t.ultimo_estado) > Date.parse(t.ultima_troca) ? t.ultimo_estado : t.ultima_troca
      : t.ultimo_estado ?? t.ultima_troca;
    const dias = !t.fim_real && diasDesde
      ? Math.max(0, (Date.parse(hoje) - Date.parse(hojeEmBrasilia(new Date(diasDesde)))) / 86_400_000)
      : null;
    const situacao: Situacao = t.fim_real
      ? !t.prazo_conclusao ? 'semRegistro' : t.fim_real <= t.prazo_conclusao ? 'noPrazo' : 'foraDoPrazo'
      : t.fim_previsto && t.fim_previsto < hoje ? 'atrasadas' : 'abertas';
    tarefas.push({
      id: t.id, nome: t.nome, cronograma: t.cronograma, cronogramaId: t.cronograma_id, projetoId: t.projeto_id,
      obra: { chave: t.projeto_id ?? SEM, nome: t.obra ?? (t.projeto_id || 'Sem obra') }, area, pessoa,
      situacao, fimReal: t.fim_real, prazo: t.fim_real ? t.prazo_conclusao : t.fim_previsto,
      dias, desde: pessoa ? diasDesde : null, comentarioEm: pessoa ? t.comentario_em : null,
      comentario: pessoa ? t.comentario : null, estimado: t.estimado, utilizado: t.utilizado,
      maos: t.fim_real ? null : t.maos,
    });
  }
  const opcoes = { areas: agrupar(tarefas, 'area'), obras: agrupar(tarefas, 'obra'), pessoas: agrupar(tarefas, 'pessoa') };
  const filtros: FiltrosPainel = {
    area: chaveVisivel(busca.get('area'), opcoes.areas),
    obra: chaveVisivel(busca.get('obra'), opcoes.obras),
    pessoa: porPessoa ? chaveVisivel(busca.get('pessoa'), opcoes.pessoas) : null,
    propria: !porPessoa && busca.get('propria') === '1',
    soAlerta: busca.get('alerta') === '1',
    metrica: metricas.find((m) => m === busca.get('metrica')) ?? null,
  };
  const filtradas = tarefas.filter((t) => (!filtros.area || t.area.chave === filtros.area)
    && (!filtros.obra || t.obra.chave === filtros.obra)
    && (!filtros.pessoa || t.pessoa?.chave === filtros.pessoa)
    && (!filtros.propria || t.pessoa === propria)
    && (!filtros.soAlerta || !!t.maos?.alerta));
  const { metrica } = filtros;
  const lista = (metrica || filtros.pessoa || filtros.propria ? filtradas : filtradas.filter((t) => t.pessoa !== null))
    .filter((t) => !metrica || naMetrica(t, metrica))
    .sort((a, b) => ordemNome(a.nome, b.nome) || ordemNome(a.obra.nome, b.obra.nome));
  const soma = (campo: 'estimado' | 'utilizado') => lista.reduce<number | null>((s, t) => t[campo] === null ? s : (s ?? 0) + t[campo], null);
  const abertas = filtradas.filter(aberto);
  return {
    porPessoa, filtros, opcoes, lista,
    resumo: {
      abertas: abertas.length,
      alertas: abertas.filter((t) => t.maos?.alerta).length,
      pessoas: new Set(abertas.flatMap((t) => (t.pessoa ? [t.pessoa.chave] : []))).size,
    },
    total: { estimado: soma('estimado'), utilizado: soma('utilizado') },
    filtroInvalido: [filtros.area, filtros.obra].includes(INVALIDO),
    pessoas: agrupar(filtradas, 'pessoa'), areas: agrupar(filtradas, 'area'), obras: agrupar(filtradas, 'obra'),
    pessoaInvalida: !!filtros.pessoa && !opcoes.pessoas.some((p) => p.chave === filtros.pessoa),
  };
}

export function urlPainelChefia(f: Partial<FiltrosPainel>, saida: boolean | 'xlsx' = false): string {
  const q = new URLSearchParams();
  for (const k of ['area', 'obra', 'pessoa', 'metrica'] as const) if (f[k]) q.set(k, f[k]);
  if (f.propria) q.set('propria', '1');
  if (f.soAlerta) q.set('alerta', '1');
  return ROTA_RESPONSAVEIS + (saida === 'xlsx' ? 'xlsx/' : saida ? 'csv/' : '') + (q.size ? `?${q}` : '');
}

/** Linhas da exportação: a mesma tabela alimenta o CSV e o Excel, com o mesmo escopo do painel. */
export function tabelaPainelChefia(p: ReturnType<typeof montarPainelChefia>): Tabela {
  const linhas: Tabela = [
    ['Grupo', 'Área', 'Obra', 'Pessoa', 'Tarefa', 'Situação', 'Prazo', 'Fim real', 'Último comentário',
      'Fase', 'Cronograma', 'Com a pessoa desde', 'Dias com a pessoa (agora)', 'Dias com a pessoa (total na tarefa)', 'Duração prevista (dias)', 'Situação do tempo',
      ...metricas.map((m) => METRICAS[m]), 'Valor estimado', 'Valor utilizado'],
  ];
  for (const eixo of ['areas', 'obras', 'pessoas'] as const) {
    for (const g of p[eixo]) {
      linhas.push([eixo === 'areas' ? 'Área' : eixo === 'obras' ? 'Obra' : 'Pessoa',
        eixo === 'areas' ? g.nome : '', eixo === 'obras' ? g.nome : '', eixo === 'pessoas' ? g.nome : '',
        '', '', '', '', '', '', '', '', '', '', '', '', ...metricas.map((m) => g.totais[m]), '', '']);
    }
  }
  for (const t of p.lista) {
    const m = t.pessoa ? t.maos : null;
    linhas.push(['Tarefa', t.area.nome, t.obra.nome, t.pessoa?.nome ?? '', t.nome, situacaoChefia(t),
      t.prazo ? dataBr(t.prazo) : '', t.fimReal ? dataBr(t.fimReal) : '',
      t.comentarioEm ? dataHoraBr(t.comentarioEm) : '',
      t.maos?.fase ?? '', t.cronograma, m?.desde ? dataBr(m.desde) : '', m?.iniciada ? m.diasAtual : '', m?.iniciada ? m.diasPessoa : '',
      m?.duracao ?? '', situacaoTempo(t),
      ...metricas.map((metrica) => (metrica === 'dias' && t.pessoa ? t.dias ?? '' : '')), dinheiro(t.estimado), dinheiro(t.utilizado)]);
  }
  return linhas;
}
export const csvPainelChefia = (p: ReturnType<typeof montarPainelChefia>): string => paraCsvTabela(tabelaPainelChefia(p));
