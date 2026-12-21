// Tempo por macroetapa (Gestão): quanto cada obra ficou em cada macroetapa, quanto está na atual e a média por macroetapa.
// Funções puras: `agora` é injetável. Só conta o que está registrado no Histórico (de → para, quando); nunca inventa duração.
// Não lê autor nem responsável: nada aqui é por pessoa.
import { MACROETAPAS } from '../carteira/macroetapas.ts';
import type { CodigoMacroetapa, Projeto } from '../carteira/tipos.ts';
import { diasEntre } from '../cronograma/visoes.ts';
import { hojeEmBrasilia } from '../datas.ts';

/** O que o cálculo usa de cada registro do Histórico. */
export interface MovimentoRegistrado {
  projeto_id: string;
  de?: string | null;
  para?: string | null;
  em: string;
}
export interface TempoEtapa {
  codigo: CodigoMacroetapa;
  dias: number;
}
export interface TempoObra {
  id: string;
  nome: string;
  orgao: string | null;
  macroetapa: CodigoMacroetapa | null;
  /** Entrada registrada na etapa atual; null = sem registro. */
  atual: { desde: string; dias: number } | null;
  /** Passagens concluídas (entrada e saída registradas), somadas por macroetapa, na ordem do ciclo. */
  anteriores: TempoEtapa[];
}
export interface MediaEtapa {
  codigo: CodigoMacroetapa;
  nome: string;
  concluidas: { obras: number; media: number | null };
  atuais: { obras: number; media: number | null };
  /** Obras que estão nesta etapa sem registro de quando entraram. */
  semRegistro: number;
}
export interface TempoPorEtapa {
  etapas: MediaEtapa[];
  obras: TempoObra[];
}

const CODIGOS = new Set<string>(MACROETAPAS.map((m) => m.codigo));
const ehEtapa = (v: unknown): v is CodigoMacroetapa => typeof v === 'string' && CODIGOS.has(v);
const dias = (de: string, ate: string): number => Math.max(0, diasEntre(hojeEmBrasilia(new Date(de)), hojeEmBrasilia(new Date(ate))));
const media = (l: number[]): number | null => (l.length ? Math.round(l.reduce((s, n) => s + n, 0) / l.length) : null);

export function montarTempoPorEtapa(projetos: Projeto[], registros: MovimentoRegistrado[], agora: Date = new Date()): TempoPorEtapa {
  const porProjeto = new Map<string, MovimentoRegistrado[]>();
  for (const r of registros) {
    if (!ehEtapa(r.para) || Number.isNaN(Date.parse(r.em))) continue;
    const l = porProjeto.get(r.projeto_id);
    if (l) l.push(r);
    else porProjeto.set(r.projeto_id, [r]);
  }

  const obras = projetos.map((p): TempoObra => {
    const movimentos = (porProjeto.get(p.id) ?? []).slice().sort((a, b) => Date.parse(a.em) - Date.parse(b.em));
    const somas = new Map<CodigoMacroetapa, number>();
    for (let i = 0; i + 1 < movimentos.length; i++) {
      const etapa = movimentos[i].para as CodigoMacroetapa;
      // Só vale se a saída partiu da mesma etapa da entrada; senão houve mudança sem registro no meio.
      if (movimentos[i + 1].de !== etapa) continue;
      somas.set(etapa, (somas.get(etapa) ?? 0) + dias(movimentos[i].em, movimentos[i + 1].em));
    }
    const ultimo = movimentos.at(-1);
    return {
      id: p.id,
      nome: p.nome,
      orgao: p.orgao,
      macroetapa: p.macroetapa,
      atual: ultimo && ultimo.para === p.macroetapa ? { desde: ultimo.em, dias: dias(ultimo.em, agora.toISOString()) } : null,
      anteriores: MACROETAPAS.filter((m) => somas.has(m.codigo)).map((m) => ({ codigo: m.codigo, dias: somas.get(m.codigo)! })),
    };
  });
  // Com registro primeiro (mais tempo na etapa atual no topo); depois as sem registro, por nome.
  obras.sort((a, b) => (b.atual?.dias ?? -1) - (a.atual?.dias ?? -1) || a.nome.localeCompare(b.nome, 'pt-BR'));

  // Conclusão (06) é o fim do ciclo: não há permanência a medir.
  const etapas = MACROETAPAS.filter((m) => m.codigo !== '06').map((m): MediaEtapa => {
    const concluidas = obras.flatMap((o) => o.anteriores.filter((a) => a.codigo === m.codigo).map((a) => a.dias));
    const nela = obras.filter((o) => o.macroetapa === m.codigo);
    const atuais = nela.flatMap((o) => (o.atual ? [o.atual.dias] : []));
    return {
      codigo: m.codigo,
      nome: m.nome,
      concluidas: { obras: concluidas.length, media: media(concluidas) },
      atuais: { obras: atuais.length, media: media(atuais) },
      semRegistro: nela.length - atuais.length,
    };
  });
  return { etapas, obras };
}

export const textoDias = (n: number): string => (n === 0 ? 'menos de 1 dia' : n === 1 ? '1 dia' : `${n.toLocaleString('pt-BR')} dias`);
