import { dataBr } from '../datas.ts';
import {
  ORDEM_TELA, ROTULO_ETAPA, economia, percentualPago, valorReferencia, type Etapa,
} from './regras.ts';
import type { Contratacao, MarcoPendente } from './repositorio.ts';

export type Classe = Etapa | 'fracassada';

export interface EntradaSituacao {
  id: string; projeto_id: string | null; nome: string; orgao: string | null; etapa: Etapa; classe: Classe; grupo: string | null;
  projetos: string[];
  valor_estimado: number | null; valor_proposta: number | null; valor_contratado: number | null; valor_pago: number | null; pctPago: number | null;
  empresa: string | null; colocacao: number | null; modalidade: string | null; marco: string | null; data_marco: string | null;
  data_abertura: string | null; data_publicacao_prevista: string | null; previsaoTexto: string | null;
  onde: string | null; aguardando: string; quem: string | null; aguardaGarantia: boolean; garantiaOk: boolean; paralisada: boolean;
  valorDoGrupo: boolean; mesmoObjeto: boolean; situacao: string | null; detalhes: string[];
}

type ItemLigado = Pick<EntradaSituacao, 'nome' | 'grupo' | 'classe'>;

export interface GrupoLigadas<T extends ItemLigado> {
  nome: string;
  qtd: number;
  classes: { classe: Classe; qtd: number }[];
  itens: T[];
}

export function agruparLigadas<T extends ItemLigado>(entradas: T[]): (T | GrupoLigadas<T>)[] {
  const grupos = new Map<string, T[]>();
  for (const entrada of entradas) {
    if (!entrada.grupo) continue;
    const itens = grupos.get(entrada.grupo) ?? [];
    itens.push(entrada);
    grupos.set(entrada.grupo, itens);
  }
  const resultado: (T | GrupoLigadas<T>)[] = [];
  const numeroLote = (nome: string) => Number(nome.match(/\blote\s+(\d+)\b/i)?.[1] ?? 'Infinity');
  for (const entrada of entradas) {
    const itens = entrada.grupo ? grupos.get(entrada.grupo) : undefined;
    if (!entrada.grupo || !itens || itens.length < 2) {
      resultado.push(entrada);
      continue;
    }
    if (itens[0] !== entrada) continue;
    resultado.push({
      nome: entrada.grupo,
      qtd: itens.length,
      classes: ORDEM_CLASSES.map((classe) => ({ classe, qtd: itens.filter((item) => item.classe === classe).length }))
        .filter(({ qtd }) => qtd > 0),
      itens: [...itens].sort((a, b) => numeroLote(a.nome) - numeroLote(b.nome)
        || a.nome.localeCompare(b.nome, 'pt-BR', { numeric: true })),
    });
  }
  return resultado;
}

export function textoClasses(grupo: Pick<GrupoLigadas<ItemLigado>, 'classes' | 'qtd'>): string {
  const rotulos: Record<Classe, string> = {
    ajustes: 'em ajustes', preparacao: 'em preparação', finalizacao: 'em finalização',
    publicada: 'publicado', julgamento: 'em julgamento', concluida: 'concluído', fracassada: 'fracassado',
  };
  const flexiona = new Set<Classe>(['publicada', 'concluida', 'fracassada']);
  const classes = grupo.classes.map(({ classe, qtd }) => `${qtd} ${rotulos[classe]}${qtd > 1 && flexiona.has(classe) ? 's' : ''}`);
  return `${grupo.qtd} ${grupo.qtd === 1 ? 'lote' : 'lotes'}: ${classes.join(', ')}`;
}

export const ROTULO_TIPO_MARCO = {
  publicacao: 'Publicação', abertura: 'Abertura', envio_pgm: 'Envio à PGM', retorno_pgm: 'Retorno da PGM',
  ordem_servico: 'Ordem de serviço', contrato: 'Contrato', homologacao: 'Homologação', outro: 'Outro',
} as const;

export type TipoMarco = keyof typeof ROTULO_TIPO_MARCO;
export interface MarcoEntrada { contratacaoId: string; data: string; tipo: TipoMarco; descricao: string | null }

export const ORGAO_CENTRAL = 'SECAP';

const ORDEM_CLASSES: readonly Classe[] = [...ORDEM_TELA, 'fracassada'];
const ETAPAS_PREVISAO: readonly Etapa[] = ['ajustes', 'preparacao', 'finalizacao'];
const PARALISADA = /\bparalisad\p{L}*/iu;
const GARANTIA_OK = /^garantia ok\b[\s:;.,·–—-]*/i;

export function codigosProjetos(principal: string | null, ligados: string[] = []): string[] {
  return [...new Set(principal ? [principal, ...ligados] : ligados)];
}

export function paraEntrada(c: Contratacao, ligados?: string[]): EntradaSituacao;
export function paraEntrada(c: Contratacao): EntradaSituacao;
export function paraEntrada(c: Contratacao, ligados: string[] = []): EntradaSituacao {
  const situacao = c.situacao?.trim() ?? '';
  const linhas = c.observacao?.split(/\r\n|\n|\r/) ?? [];
  const mesmoObjeto = linhas.some((l) => /^Mesmo objeto de:\s*\S/i.test(l.trim()));
  return {
    id: c.id, projeto_id: c.projeto_id, nome: c.nome, orgao: c.orgao, etapa: c.etapa,
    // Array.map também usa paraEntrada e passa o índice como segundo argumento.
    projetos: codigosProjetos(c.projeto_id, Array.isArray(ligados) ? ligados : []),
    classe: c.etapa === 'julgamento' && /^fracassada\b/i.test(situacao) ? 'fracassada' : c.etapa,
    grupo: c.grupo?.trim() || null,
    valor_estimado: mesmoObjeto ? null : c.valor_estimado,
    valor_proposta: mesmoObjeto ? null : c.valor_proposta,
    valor_contratado: mesmoObjeto ? null : c.valor_contratado,
    valor_pago: mesmoObjeto ? null : c.valor_pago,
    pctPago: mesmoObjeto ? null : percentualPago(c),
    empresa: c.empresa, colocacao: c.colocacao, modalidade: c.modalidade, marco: c.marco, data_marco: c.data_marco,
    data_abertura: c.data_abertura, data_publicacao_prevista: c.data_publicacao_prevista, previsaoTexto: c.publicacao_prevista_texto,
    onde: c.onde_esta?.trim() || null, aguardando: c.aguardando, quem: c.aguardando_quem?.trim() || null,
    aguardaGarantia: c.aguardando === 'outras_areas' && /^empresa/i.test(c.aguardando_quem?.trim() ?? '')
      && /\b(?:garantias?|fianças?)\b/i.test(situacao),
    garantiaOk: GARANTIA_OK.test(situacao), paralisada: PARALISADA.test(situacao),
    valorDoGrupo: linhas.some((l) => /^Valor do grupo$/i.test(l.trim())),
    mesmoObjeto, situacao: situacao.replace(GARANTIA_OK, '') || null,
    detalhes: linhas.filter((l) => l.startsWith('• ')).map((l) => l.slice(2).trim()).filter(Boolean),
  };
}

export function tipoMarco(descricao: string | null): TipoMarco {
  const texto = descricao?.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase() ?? '';
  if (/\b(?:publicacao|publicacoes|publicar|publicad[ao]s?)\b/.test(texto)) return 'publicacao';
  if (/\babertura\b/.test(texto)) return 'abertura';
  if (/\bpgm\b/.test(texto)) {
    if (/\bretorn/.test(texto)) return 'retorno_pgm';
    if (/\b(?:re)?envi/.test(texto)) return 'envio_pgm';
  }
  if (/\bordem de servico\b/.test(texto) || /\bOS\b/.test(descricao ?? '') || texto.trim() === 'os') return 'ordem_servico';
  if (/\bhomolog/.test(texto)) return 'homologacao';
  if (/\b(?:contrato|assinatura)\b/.test(texto)) return 'contrato';
  return 'outro';
}

export function paraMarco(m: MarcoPendente): MarcoEntrada {
  return { contratacaoId: m.contratacao_id, data: m.data, tipo: tipoMarco(m.descricao), descricao: m.descricao };
}

export function reaisPainel(centavos: number | null): string {
  if (centavos === null) return '—';
  const reais = centavos / 100;
  const modulo = Math.abs(reais);
  const formatar = (numero: number, casas: number) => numero.toLocaleString('pt-BR', { maximumFractionDigits: casas });
  if (modulo >= 1e9) return 'R$ ' + formatar(reais / 1e9, 2) + ' bi';
  if (modulo >= 1e6) return 'R$ ' + formatar(reais / 1e6, 1) + ' Mi';
  if (modulo >= 1e3) return 'R$ ' + formatar(reais / 1e3, 1) + ' mil';
  return 'R$ ' + formatar(reais, 1);
}

export function destacar(texto: string | null): { texto: string; alerta: boolean }[] {
  const partes: { texto: string; alerta: boolean }[] = [];
  if (!texto) return partes;
  let inicio = 0;
  for (const m of texto.matchAll(/\b(?:(?:paralisad|fracass|revogad|anulad)\p{L}*|empenho\s+cancelado\b)/giu)) {
    if (m.index > inicio) partes.push({ texto: texto.slice(inicio, m.index), alerta: false });
    partes.push({ texto: m[0], alerta: true });
    inicio = m.index + m[0].length;
  }
  if (inicio < texto.length) partes.push({ texto: texto.slice(inicio), alerta: false });
  return partes;
}

export interface SeloSituacao {
  texto: string;
  cor: 'verde' | 'âmbar' | 'laranja' | 'verde-água' | 'lilás';
}

const COR_POR_ONDE = new Map<string, SeloSituacao['cor']>([
  ['EMPRESA', 'âmbar'], ['PGM', 'laranja'], [ORGAO_CENTRAL, 'verde-água'],
]);

export function seloSituacao(c: EntradaSituacao): SeloSituacao | null {
  if (c.garantiaOk) return { texto: 'Garantia ok', cor: 'verde' };
  if (!c.onde) return null;
  const sigla = c.onde.toUpperCase();
  return { texto: c.onde, cor: COR_POR_ONDE.get(sigla) ?? 'lilás' };
}

interface ResumoValor { qtd: number; valor: number | null; semValor: number }
type ItemLinha = EntradaSituacao & { selo: SeloSituacao | null; previsao: string };
export interface LinhaSituacao extends ResumoValor {
  nome: string; grupo: string | null; cobertura: string | null;
  valor_pago: number | null;
  itens: ItemLinha[]; filhas: LinhaSituacao[];
}

// Pares de texto e fundo do desenho, compartilhados com os componentes do painel.
export const CORES_PILULAS: Record<Classe, readonly [texto: string, fundo: string]> = {
  concluida: ['#ffffff', '#2f7a4a'],
  julgamento: ['#ffffff', '#2f6f9f'],
  publicada: ['#1b2725', '#d99a2b'],
  ajustes: ['#ffffff', '#b04f2a'],
  preparacao: ['#ffffff', '#7d68a8'],
  finalizacao: ['#ffffff', '#756d63'],
  fracassada: ['#ffffff', '#b3261e'],
};

export const CORES_SELOS: Record<SeloSituacao['cor'], readonly [texto: string, fundo: string]> = {
  verde: ['#2e6b43', '#dff0e3'],
  'âmbar': ['#875a00', '#fbeccb'],
  laranja: ['#9a4424', '#f6e1d6'],
  'verde-água': ['#1f4e4a', '#dcebe8'],
  'lilás': ['#5d4a86', '#efe6f7'],
};

export interface ClasseSituacao extends ResumoValor {
  classe: Classe; rotulo: string; pctBarra: number; linhas: LinhaSituacao[];
}

export interface EconomiaSituacao {
  valor: number | null;
  maiores: { id: string; nome: string; valor: number }[];
}

export type GrupoMarco = {
  tipo: TipoMarco; texto: string; itens: (MarcoEntrada & { nome: string })[];
};

export interface DataMarcos {
  data: string; dataBr: string; atrasado: boolean; tipos: GrupoMarco[];
}

export interface EsperaSituacao {
  nome: string; itens: { id: string; nome: string; quem: string | null; empresa: string | null }[];
}

export interface Situacao {
  total: { qtd: number; valor: number | null };
  classes: ClasseSituacao[];
  economiaFinalizadas: EconomiaSituacao;
  economiaPrevista: EconomiaSituacao;
  publicacoes: ResumoValor & { ate: string; vencidas: number };
  marcos: DataMarcos[];
  maisDatas: number;
  garantia: EsperaSituacao[];
  pgmOutras: EsperaSituacao[];
  atualizadoEm: string;
}

function agrupar<T>(itens: T[], chave: (item: T) => string): Map<string, T[]> {
  const grupos = new Map<string, T[]>();
  for (const item of itens) {
    const k = chave(item);
    const grupo = grupos.get(k);
    if (grupo) grupo.push(item);
    else grupos.set(k, [item]);
  }
  return grupos;
}

const enumerar = new Intl.ListFormat('pt-BR');

function valor(c: EntradaSituacao): number | null {
  if (c.mesmoObjeto) return null;
  const principal = c.etapa === 'concluida' ? c.valor_contratado : c.etapa === 'julgamento' ? c.valor_proposta : null;
  return (principal ?? c.valor_estimado) === null ? null : valorReferencia(c);
}

function resumir(itens: EntradaSituacao[], verValores: boolean): ResumoValor {
  const valores = itens.map(valor).filter((v): v is number => v !== null);
  return { qtd: itens.length, valor: verValores ? valores.reduce((s, v) => s + v, 0) : null, semValor: itens.length - valores.length };
}

function resumoEconomia(itens: EntradaSituacao[], verValores: boolean): EconomiaSituacao {
  if (!verValores) return { valor: null, maiores: [] };
  const pares = itens.flatMap((c) => {
    const v = c.mesmoObjeto ? null : economia(c);
    return v === null ? [] : [{ id: c.id, nome: c.nome, valor: v }];
  });
  return {
    valor: pares.length ? pares.reduce((s, p) => s + p.valor, 0) : null,
    maiores: pares.filter((p) => p.valor > 0).sort((a, b) => b.valor - a.valor).slice(0, 2),
  };
}

function textoPrevisao(c: EntradaSituacao, marcos: MarcoEntrada[]): string {
  const partes: string[] = [];
  const envio = marcos.find((m) => m.tipo === 'envio_pgm');
  const retorno = marcos.find((m) => m.tipo === 'retorno_pgm');
  if (envio) partes.push('PGM ' + dataBr(envio.data));
  if (retorno) partes.push('retorno ' + dataBr(retorno.data));
  if (c.data_publicacao_prevista) partes.push('publicação ' + dataBr(c.data_publicacao_prevista));
  return partes.join(' · ') || c.previsaoTexto?.trim() || '—';
}

function itemLinha(c: EntradaSituacao, ocultar: boolean, marcos: MarcoEntrada[]): ItemLinha {
  return {
    ...c,
    ...(ocultar ? { valor_estimado: null, valor_proposta: null, valor_contratado: null, valor_pago: null } : {}),
    selo: seloSituacao(c), previsao: textoPrevisao(c, marcos),
  };
}

function nomeLotes(itens: EntradaSituacao[]): string {
  const numeros = itens.map((c) => /\blotes?\s*0*(\d{1,3})\b/i.exec(c.nome)?.[1]);
  if (numeros.every((n) => n !== undefined)) return 'Lotes ' + enumerar.format(numeros.map(Number).sort((a, b) => a - b).map(String));
  return enumerar.format(itens.map((c) => c.nome));
}

function linhasClasse(itens: EntradaSituacao[], verValores: boolean, marcosPorId: Map<string, MarcoEntrada[]>): LinhaSituacao[] {
  function linha(lotes: EntradaSituacao[], nome: string, valorNoGrupo = false): LinhaSituacao {
    const resumo = resumir(lotes, verValores);
    return {
      ...resumo, nome, grupo: lotes[0].grupo, cobertura: null, filhas: [],
      valor: valorNoGrupo || resumo.semValor === resumo.qtd ? null : resumo.valor,
      valor_pago: null,
      itens: lotes.map((c) => itemLinha(c, !verValores || valorNoGrupo, marcosPorId.get(c.id) ?? [])),
    };
  }
  return [...agrupar(itens, (c) => c.grupo ? 'grupo:' + c.grupo : 'id:' + c.id).values()].map((lotes) => {
    const primeiro = lotes[0];
    if (lotes.length === 1) return linha(lotes, primeiro.nome + (primeiro.mesmoObjeto ? ' (mesmo objeto)' : ''));

    const m3 = lotes.some((c) => c.valorDoGrupo);
    const pagamentos = m3 && verValores ? lotes.map((c) => c.valor_pago).filter((v) => v !== null) : [];
    const resumo = resumir(lotes, verValores);
    const comValor = resumo.qtd - resumo.semValor;
    const filhas = [...agrupar(lotes, (c) => JSON.stringify([
      c.empresa, c.colocacao, c.onde, c.situacao, c.garantiaOk,
    ])).values()].map((iguais) => {
      const nome = iguais.length === 1 ? iguais[0].nome : nomeLotes(iguais);
      return linha(iguais, nome + (iguais.every((c) => c.mesmoObjeto) ? ' (mesmo objeto)' : ''), m3);
    });
    return {
      ...resumo, nome: primeiro.grupo!, grupo: primeiro.grupo, itens: [], filhas,
      valor: comValor ? resumo.valor : null,
      valor_pago: pagamentos.length ? pagamentos.reduce((soma, v) => soma + v, 0) : null,
      cobertura: !m3 && comValor > 0 && resumo.semValor > 0 ? comValor + ' de ' + resumo.qtd + ' lotes com valor' : null,
    };
  });
}

function resumoPublicacoes(itens: EntradaSituacao[], hoje: string, verValores: boolean): Situacao['publicacoes'] {
  const [ano, mes] = hoje.split('-').map(Number);
  const ate = new Date(Date.UTC(ano, mes + 1, 0)).toISOString().split('T')[0];
  const previstas = itens.filter((c) => ETAPAS_PREVISAO.includes(c.etapa) && c.data_publicacao_prevista !== null);
  return {
    ate, ...resumir(previstas.filter((c) => c.data_publicacao_prevista! >= hoje && c.data_publicacao_prevista! <= ate), verValores),
    vencidas: previstas.filter((c) => c.data_publicacao_prevista! < hoje).length,
  };
}

function montarMarcos(entradas: EntradaSituacao[], marcos: MarcoEntrada[], hoje: string): Pick<Situacao, 'marcos' | 'maisDatas'> {
  const porId = new Map(entradas.map((c) => [c.id, c.nome]));
  const unicos = new Map<string, GrupoMarco['itens'][number]>();
  function incluir(m: MarcoEntrada): void {
    const nome = porId.get(m.contratacaoId);
    if (nome === undefined) return;
    const chave = JSON.stringify([m.contratacaoId, m.data, m.tipo]);
    if (!unicos.has(chave)) unicos.set(chave, { ...m, nome });
  }
  for (const m of marcos) incluir(m);
  for (const c of entradas) {
    if (ETAPAS_PREVISAO.includes(c.etapa) && c.data_publicacao_prevista) {
      incluir({ contratacaoId: c.id, data: c.data_publicacao_prevista, tipo: 'publicacao', descricao: null });
    }
    if (c.etapa === 'publicada' && c.data_abertura && c.data_abertura >= hoje) {
      incluir({ contratacaoId: c.id, data: c.data_abertura, tipo: 'abertura', descricao: null });
    }
  }
  const datas = agrupar([...unicos.values()], (m) => m.data);
  return {
    maisDatas: Math.max(0, datas.size - 20),
    marcos: [...datas.keys()].sort().slice(0, 20).map((data) => ({
      data, dataBr: dataBr(data), atrasado: data < hoje,
      tipos: [...agrupar(datas.get(data)!, (m) => m.tipo).values()].map((itens) => {
        const { tipo } = itens[0];
        return { tipo, itens, texto: ROTULO_TIPO_MARCO[tipo] + ' · ' + enumerar.format(itens.map((m) => m.nome)) };
      }),
    })),
  };
}

function listarEspera(itens: EntradaSituacao[]): EsperaSituacao[] {
  return [...agrupar(itens, (c) => c.grupo ? 'grupo:' + c.grupo : 'id:' + c.id).values()].map((grupo) => ({
    nome: grupo.length > 1 ? grupo[0].grupo! : grupo[0].nome,
    itens: grupo.map(({ id, nome, quem, empresa }) => ({ id, nome, quem, empresa })),
  }));
}

export function montarSituacao(
  e: EntradaSituacao[], m: MarcoEntrada[], o: { hoje: string; atualizadoEm: string | null; verValores: boolean },
): Situacao {
  const porClasse = agrupar(e, (c) => c.classe);
  const marcosPorId = agrupar([...m].sort((a, b) => a.data.localeCompare(b.data)), (marco) => marco.contratacaoId);
  const espera = e.filter((c) => c.classe !== 'fracassada' && c.aguardando !== 'nao');
  let acumulado = 0;
  const classes = ORDEM_CLASSES.map((classe): ClasseSituacao => {
    const itens = porClasse.get(classe) ?? [];
    const anterior = acumulado;
    acumulado += itens.length;
    const pctBarra = e.length ? Math.round(100 * acumulado / e.length) - Math.round(100 * anterior / e.length) : 0;
    return {
      classe, rotulo: classe === 'fracassada' ? 'Fracassadas' : ROTULO_ETAPA[classe],
      ...resumir(itens, o.verValores), pctBarra, linhas: linhasClasse(itens, o.verValores, marcosPorId),
    };
  });
  const { qtd, valor, semValor } = resumir(e, o.verValores);
  return {
    total: { qtd, valor: qtd > 0 && semValor === qtd ? null : valor }, classes,
    economiaFinalizadas: resumoEconomia(porClasse.get('concluida') ?? [], o.verValores),
    economiaPrevista: resumoEconomia(porClasse.get('julgamento') ?? [], o.verValores),
    publicacoes: resumoPublicacoes(e, o.hoje, o.verValores),
    ...montarMarcos(e, m, o.hoje),
    garantia: listarEspera(espera.filter((c) => c.aguardaGarantia)),
    pgmOutras: listarEspera(espera.filter((c) => !c.aguardaGarantia)),
    atualizadoEm: o.atualizadoEm ? dataBr(o.atualizadoEm) : 'sem atualização registrada',
  };
}
