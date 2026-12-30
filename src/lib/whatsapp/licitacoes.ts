import secretarias from '../../../data/config/secretarias.json' with { type: 'json' };
import { economia } from '../contratacoes/regras.ts';
import { agruparLigadas, montarSituacao, reaisPainel, ROTULO_TIPO_MARCO, textoClasses } from '../contratacoes/situacao.ts';
import type { Classe, EntradaSituacao, MarcoEntrada, Situacao } from '../contratacoes/situacao.ts';
import { SUGESTAO_AREA_POR_ORGAO } from '../carteira/area.ts';
import { dataBr } from '../datas.ts';
import { mascararCpf } from '../pncp/regras.ts';
import { caber, LIMITE_MENSAGEM, porCodigoOuSei, porNomeCompleto, procurarProjeto, respostaAchados, responderPergunta } from './mensagens.ts';
import { projetosVisiveis } from './permissoes.ts';
import type { CaptacaoWhats, Contato, Permissao, ProjetoWhats } from './tipos.ts';

type EntradaWhats = Omit<EntradaSituacao, 'situacao' | 'detalhes' | 'previsaoTexto' | 'marco' | 'modalidade'>;
type MarcoWhats = Omit<MarcoEntrada, 'descricao'>;

export interface LicitacoesWhats {
  entradas: EntradaWhats[];
  marcos: MarcoWhats[];
  atualizadoEm: string | null;
}

const SIGLAS = new Set([
  ...secretarias.secretarias.flatMap((s) => s.siglas_comuns.map((sigla) => sigla.toUpperCase())),
  'PGM', 'SECAP', 'SEMAD', 'SEINFRA', 'SEGENP', 'SET', 'SMS', 'AMMA', 'SEFAZ', 'CGM', 'CHE', 'ADV',
  ...Object.keys(SUGESTAO_AREA_POR_ORGAO).map((sigla) => sigla.toUpperCase()),
]);
const siglasValidas = (nome: string): boolean => nome.split('/').every((parte) => SIGLAS.has(parte));
const removerValores = (texto: string): string => texto
  .replace(/R\$[^\S\r\n]*:?[^\S\r\n]*[+-]?\d+(?:[.,]\d+)*(?:[^\S\r\n]*(?:milh(?:ão|ões|ao|oes)|bilh(?:ão|ões|ao|oes)|mil|mi|bi)\b)?/gi, '')
  .replace(/(?<![\p{L}\p{N}])[+-]?\d+(?:[.,]\d+)*[^\S\r\n]+(?:milh(?:ão|ões|ao|oes)|bilh(?:ão|ões|ao|oes)|mil[^\S\r\n]+reais)\b/giu, '');
const limparNome = (nome: string): string => removerValores((mascararCpf(nome) ?? '')
  .replace(/(?<!\d)(?:\+?55[ .-]*)?(?:\(\d{2}\)|\d{2})[ .-]*\d{4,5}[ .-]*\d{4}(?!\d)/g, ''))
  .replace(/[*_~`]/g, '').replace(/\s+/g, ' ').trim();

function local(nome: string | null): string | null {
  if (!nome) return null;
  const partes = nome.split('/').map((parte) => parte.trim().toUpperCase());
  return partes.every((parte) => parte === 'EMPRESA' || SIGLAS.has(parte))
    ? partes.map((parte) => parte === 'EMPRESA' ? 'Empresa' : parte).join('/')
    : 'outra área';
}

/** Projetar no servidor antes de serializar para a prévia. */
export function paraWhats(entrada: EntradaWhats): EntradaWhats;
export function paraWhats(entrada: MarcoWhats): MarcoWhats;
export function paraWhats(entrada: EntradaWhats | MarcoWhats): EntradaWhats | MarcoWhats {
  if ('contratacaoId' in entrada) {
    const { contratacaoId, data, tipo } = entrada;
    return { contratacaoId, data, tipo };
  }
  const {
    id, projeto_id, projetos, nome, orgao, etapa, classe, grupo, valor_estimado, valor_proposta, valor_contratado,
    valor_pago, pctPago, empresa, colocacao, data_marco, data_abertura, data_publicacao_prevista,
    onde, aguardando, quem, aguardaGarantia, garantiaOk, paralisada, valorDoGrupo, mesmoObjeto,
  } = entrada;
  const empresaMascarada = mascararCpf(empresa);
  return {
    id, projeto_id, projetos, nome: limparNome(nome) || 'Contratação sem nome',
    orgao: orgao && siglasValidas(orgao.trim().toUpperCase()) ? orgao.trim() : null, etapa, classe,
    grupo: grupo ? limparNome(grupo) || null : null,
    valor_estimado, valor_proposta, valor_contratado, valor_pago, pctPago,
    empresa: empresaMascarada !== empresa ? 'Fornecedor individual' : empresa ? limparNome(empresa) || null : null,
    colocacao, data_marco, data_abertura, data_publicacao_prevista, onde: local(onde), aguardando,
    quem: local(quem ?? (aguardando === 'pgm' ? 'PGM' : null)), aguardaGarantia,
    garantiaOk, paralisada, valorDoGrupo, mesmoObjeto,
  };
}

export function licitacoesVisiveis<E extends EntradaWhats, M extends MarcoWhats>(
  entradas: E[], marcos: M[], idsProjetosVisiveis: ReadonlySet<string>, permissao: Permissao,
): { entradas: E[]; marcos: M[] } {
  const orgaos = permissao.orgaos === '*' ? null : new Set(permissao.orgaos.map((o) => o.trim().toUpperCase()));
  const visiveis = entradas.filter((c) => {
    if (c.projetos.some((id) => idsProjetosVisiveis.has(id))) return true;
    const orgao = c.orgao?.trim().toUpperCase();
    return !permissao.somentePrioritarios && (orgaos === null || (!!orgao && orgaos.has(orgao)));
  }).map((c) => ({
    ...c,
    projeto_id: c.projeto_id && idsProjetosVisiveis.has(c.projeto_id) ? c.projeto_id : null,
    projetos: c.projetos.filter((id) => idsProjetosVisiveis.has(id)),
  }));
  const ids = new Set(visiveis.map((c) => c.id));
  return { entradas: visiveis, marcos: marcos.filter((m) => ids.has(m.contratacaoId)) };
}

const normalizar = (texto: string): string => texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const chaveNome = (texto: string): string => normalizar(limparNome(texto)).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function intencaoLicitacao(texto: string) {
  const t = normalizar(texto);
  const detalhe = t.match(/\blicitacao\s+(?:da|do|de|das|dos)\s+(.+)/);
  if (detalhe) return { tipo: 'detalhe', nome: chaveNome(detalhe[1]) } as const;
  if (/\b(?:relatorio (?:das |de )?licitacoes|licitacoes complet[oa]s?)\b/.test(t)) return { tipo: 'completo' } as const;
  if (/\b(?:quanto (?:ja )?foi pago|pagamentos?)\b/.test(t)) return { tipo: 'pago' } as const;
  if (/\b(?:publica(?:r|cao|coes|d[ao]s?)|que publica|publica (?:esta|nesta|essa|nessa|este|neste|hoje)|quando publica|editais deste mes)\b|^(?:esta semana|este mes)[?! .]*$/.test(t)) {
    const periodo = /\b(?:esta|nesta|essa|nessa) semana\b/.test(t) ? 'semana' : /\b(?:este|neste|deste) mes\b/.test(t) ? 'mes' : 'padrao';
    return { tipo: 'publicacoes', periodo } as const;
  }
  if (/\b(?:aguardando|parad[oa]s?)\s+(?:(?:n[ao]|pelo?)\s+)?pgm\b|\boutras areas\b/.test(t)) return { tipo: 'espera' } as const;
  if (/\bgarantias?\b/.test(t)) return { tipo: 'garantia' } as const;
  if (/\b(?:proximos marcos|quando assina\w*|orde(?:m|ns) de servico)\b/.test(t)) return { tipo: 'marcos' } as const;
  if (/\b(?:economia|economizamos)\b/.test(t)) return { tipo: 'economia' } as const;
  if (/\b(?:fracass\w*|paralisad\w*)\b/.test(t)) return { tipo: 'alertas' } as const;
  if (/\b(?:licitacoes|contratacoes)\b/.test(t)) return { tipo: 'resumo' } as const;
  return null;
}

const MAIS_NO_GOVNEXA = '\nVeja o restante no GovNexa: Gestão das licitações.';

export function dividirMensagens(texto: string, limite = LIMITE_MENSAGEM): string[] {
  if (texto.length <= limite) return [texto];
  const mensagens: string[] = [];
  let restante = texto;
  for (let i = 0; i < 3 && restante; i++) {
    const espaco = limite - '(1/3)\n'.length;
    if (restante.length <= espaco) {
      mensagens.push(restante);
      break;
    }
    const teto = i === 2 ? espaco - MAIS_NO_GOVNEXA.length : espaco;
    let emNegrito = false;
    let fimBloco = 0;
    let fimLinha = 0;
    let fimSeguro = 0;
    for (let pos = 0; pos <= teto && pos < restante.length; pos++) {
      if (!emNegrito && !/[\uDC00-\uDFFF]/.test(restante[pos])) fimSeguro = pos;
      if (restante[pos] === '*') emNegrito = !emNegrito;
      if (restante[pos] === '\n' && !emNegrito) {
        fimLinha = pos;
        if (restante[pos + 1] === '\n') fimBloco = pos;
      }
    }
    const fim = fimBloco || fimLinha || fimSeguro;
    if (!fim) {
      // Uma linha inteira em negrito pode exceder o espaço. Recusar o trecho mantém a formatação.
      const aviso = MAIS_NO_GOVNEXA.trim().slice(0, Math.max(0, espaco));
      if (aviso) mensagens.push(aviso);
      break;
    }
    mensagens.push(restante.slice(0, fim).trimEnd() + (i === 2 ? MAIS_NO_GOVNEXA : ''));
    restante = restante.slice(fim).trimStart();
  }
  return mensagens.length <= 1 ? mensagens : mensagens.map((m, i) => `(${i + 1}/${mensagens.length})\n${m}`);
}

const SEM_DADO = 'não informado';
const SEM_LICITACAO = 'Não encontrei essa contratação entre as que o seu número acompanha.';
const SEM_VALORES_LICITACAO = 'Seu número não tem permissão para consultar valores. Peça a liberação à equipe do GovNexa.';

const ROTULOS: Record<Classe, { emoji: string; etapa: string; singular: string; plural: string }> = {
  concluida: { emoji: '✅', etapa: 'Finalizada', singular: 'finalizada', plural: 'finalizadas' },
  julgamento: { emoji: '🔵', etapa: 'Em julgamento', singular: 'em julgamento', plural: 'em julgamento' },
  publicada: { emoji: '🔵', etapa: 'Publicada', singular: 'publicada', plural: 'publicadas' },
  ajustes: { emoji: '🔵', etapa: 'Em ajustes finais', singular: 'edital em ajustes finais', plural: 'editais em ajustes finais' },
  preparacao: { emoji: '🔵', etapa: 'Em preparação', singular: 'em preparação', plural: 'em preparação' },
  finalizacao: { emoji: '⚪', etapa: 'Projeto em finalização', singular: 'projeto em finalização', plural: 'projetos em finalização' },
  fracassada: { emoji: '🔴', etapa: 'Fracassada', singular: 'fracassada', plural: 'fracassadas' },
};

const MAX_ITENS = 10;
const mais = (n: number): string[] => n > 0 ? [`  e mais ${n}`] : [];
const curto = (nome: string): string => nome.length > 180 ? `${nome.slice(0, 179).trimEnd()}…` : nome;
const lista = <T>(itens: T[], linha: (item: T) => string): string[] => [
  ...itens.slice(0, MAX_ITENS).map(linha), ...mais(itens.length - MAX_ITENS),
];
const valor = (centavos: number | null, doGrupo = false): string =>
  centavos === null ? SEM_DADO : reaisPainel(centavos) + (doGrupo ? ' (valor do grupo)' : '');
const exibicaoValor = (centavos: number | null, verValores: boolean): string => verValores ? ` · ${valor(centavos)}` : '';
const enumerar = new Intl.ListFormat('pt-BR');

function resumo(s: Situacao, verValores: boolean): string[] {
  const qtd = s.total.qtd;
  const total = s.classes.some((c) => c.semValor < c.qtd) ? s.total.valor : null;
  return [
    '*Situação das licitações*', `🎯 *${qtd} ${qtd === 1 ? 'contratação' : 'contratações'}*${exibicaoValor(total, verValores)}`, '',
    ...s.classes.map((c) => {
      const r = ROTULOS[c.classe];
      const legenda = `${r.emoji} ${c.qtd} ${c.qtd === 1 ? r.singular : r.plural}`;
      if (!verValores || !c.qtd) return legenda;
      return legenda + exibicaoValor(c.semValor === c.qtd ? null : c.valor, true)
        + (c.semValor > 0 && c.semValor < c.qtd ? ` · ${c.semValor} sem valor` : '');
    }),
    ...(verValores ? ['', `💰 Economia nas finalizadas: ${valor(s.economiaFinalizadas.valor)}`] : []),
  ];
}

function pagamentos(entradas: EntradaWhats[]): string[] {
  const finalizadas = entradas.filter((c) => c.classe === 'concluida');
  const pagas = finalizadas.filter((c) => c.valor_pago !== null);
  const total = pagas.length ? pagas.reduce((s, c) => s + (c.valor_pago ?? 0), 0) : null;
  return [
    `💰 *Pago: ${valor(total)}* (informado em ${pagas.length} de ${finalizadas.length} finalizadas)`,
    ...lista(finalizadas, (c) => `• ${curto(c.nome)}: ${valor(c.valor_pago, c.valorDoGrupo)}${c.pctPago === null ? '' : ` (${c.pctPago.toLocaleString('pt-BR')}%)`}`),
  ];
}

function publicacoes(entradas: EntradaWhats[], s: Situacao, hoje: string, periodo: 'semana' | 'mes' | 'padrao', verValores: boolean): string[] {
  const [ano, mes, dia] = hoje.split('-').map(Number);
  const diaSemana = new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay();
  const fim = periodo === 'semana' ? new Date(Date.UTC(ano, mes - 1, dia + (7 - diaSemana) % 7)) : new Date(Date.UTC(ano, mes, 0));
  const ate = periodo === 'padrao' ? s.publicacoes.ate : fim.toISOString().split('T')[0];
  const previstas = entradas.filter((c): c is EntradaWhats & { data_publicacao_prevista: string } =>
    c.data_publicacao_prevista !== null && ['ajustes', 'preparacao', 'finalizacao'].includes(c.etapa));
  const periodoVisivel = previstas.filter((c) => c.data_publicacao_prevista >= hoje && c.data_publicacao_prevista <= ate)
    .sort((a, b) => a.data_publicacao_prevista.localeCompare(b.data_publicacao_prevista));
  const comValor = periodoVisivel.filter((c) => c.valor_estimado !== null);
  const total = comValor.length ? comValor.reduce((soma, c) => soma + (c.valor_estimado ?? 0), 0) : null;
  const semValor = periodoVisivel.length - comValor.length;
  return [
    `📰 *Publicações até ${dataBr(ate)}: ${periodoVisivel.length}*${exibicaoValor(total, verValores)}`,
    ...(verValores && semValor ? [`${semValor} sem valor`] : []),
    ...lista(periodoVisivel, (c) => `• ${dataBr(c.data_publicacao_prevista)} · ${curto(c.nome)}`),
    ...(s.publicacoes.vencidas ? [`🔴 ${s.publicacoes.vencidas} com previsão vencida`] : []),
  ];
}

function esperas(s: Situacao, garantia: boolean): string[] {
  const grupos = garantia ? s.garantia : s.pgmOutras;
  return [
    `⚪ *Aguardando ${garantia ? 'garantia' : 'PGM e outras áreas'}: ${grupos.length}*`,
    ...lista(grupos, (grupo) => {
      const nomes = [...new Set(grupo.itens.map((c) => garantia ? c.empresa : c.quem).filter((n): n is string => !!n))];
      const locais = enumerar.format(nomes.slice(0, MAX_ITENS).map(curto));
      return garantia ? `• ${curto(grupo.nome)} (${locais || SEM_DADO})` : `• ${curto(grupo.nome)}: ${locais || 'outra área'}`;
    }),
  ];
}

function marcosPorData(s: Situacao): string[] {
  return [
    '*Próximos marcos*',
    ...(s.marcos.length ? [] : ['Nenhum marco pendente.']),
    ...s.marcos.slice(0, MAX_ITENS).flatMap((dia) => [
      `${dia.atrasado ? '🔴' : '⚪'} *${dia.dataBr}*${dia.atrasado ? ' · Atrasado' : ''}`,
      ...dia.tipos.flatMap(({ tipo, itens }) => [
        `• ${ROTULO_TIPO_MARCO[tipo]} · ${enumerar.format(itens.slice(0, MAX_ITENS).map((m) => curto(m.nome)))}`,
        ...mais(itens.length - MAX_ITENS),
      ]),
    ]),
    ...mais(Math.max(0, s.marcos.length - MAX_ITENS) + s.maisDatas),
  ];
}

function alertas(entradas: EntradaWhats[]): string[] {
  const fracassadas = entradas.filter((c) => c.classe === 'fracassada');
  const paralisadas = entradas.filter((c) => c.paralisada);
  return [
    `🔴 *Fracassadas: ${fracassadas.length}*`, ...lista(fracassadas, (c) => `• ${curto(c.nome)}`), '',
    `🔴 *Paralisadas: ${paralisadas.length}*`, ...lista(paralisadas, (c) => `• ${curto(c.nome)}`),
  ];
}

function economias(s: Situacao): string[] {
  return ([['Economia nas finalizadas', s.economiaFinalizadas], ['Economia prevista', s.economiaPrevista]] as const)
    .flatMap(([rotulo, e]) => [
      `💰 *${rotulo}: ${valor(e.valor)}*`, ...e.maiores.map((c) => `• ${curto(c.nome)}: ${valor(c.valor)}`),
    ]);
}

function detalhe(c: EntradaWhats, verValores: boolean): string[] {
  const r = ROTULOS[c.classe];
  const situacao = c.paralisada ? `Paralisada · ${r.etapa}` : r.etapa;
  const estimativa = c.etapa === 'concluida' ? c.valor_contratado : c.etapa === 'julgamento' ? c.valor_proposta : c.valor_estimado;
  const rotulo = c.etapa === 'concluida' ? 'Contratado' : c.etapa === 'julgamento' ? 'Proposta' : 'Estimado';
  const econ = c.classe === 'fracassada' ? null : economia(c);
  const previsao = c.data_abertura ? ` · abertura em ${dataBr(c.data_abertura)}` : '';
  return [
    `*${curto(c.nome)}*${c.orgao ? ` (${c.orgao})` : ''}`,
    `${c.paralisada ? '🔴' : r.emoji} ${situacao}${previsao}`,
    ...(c.data_publicacao_prevista ? [`📰 Publicação prevista em ${dataBr(c.data_publicacao_prevista)}`] : []),
    ...(verValores ? [`💰 ${rotulo}: ${valor(estimativa, c.valorDoGrupo)}${econ === null ? '' : ` · economia${c.etapa === 'julgamento' ? ' prevista' : ''}: ${valor(econ, c.valorDoGrupo)}`}`] : []),
    ...(c.pctPago !== null ? [`Pago: ${c.pctPago.toLocaleString('pt-BR')}%`] : []),
    ...(c.empresa ? [`👷 ${curto(c.empresa)}${c.colocacao ? ` (${c.colocacao}ª colocada)` : ''}`] : []),
    ...(c.aguardando !== 'nao' ? [`⚪ Aguardando: ${c.aguardaGarantia ? 'garantia' : c.quem ?? 'outra área'}`] : []),
    'Veja no GovNexa: Gestão das licitações',
  ];
}

function blocoLicitacoes(achados: ProjetoWhats[], entradas: EntradaWhats[]): string {
  const ids = new Set(achados.map((p) => p.id));
  const itens = agruparLigadas(entradas.filter((c) => c.projetos.some((id) => ids.has(id))));
  if (!itens.length) return '';
  const linhas = itens.slice(0, 5).map((item) => {
    const nome = limparNome(item.nome);
    if (achados.length > 1) {
      const lotes = 'itens' in item ? item.itens : [item];
      const atendidos = new Set(lotes.flatMap((c) => c.projetos).filter((id) => ids.has(id)));
      return `• ${nome}: atende ${atendidos.size} dos ${achados.length} projetos encontrados`;
    }
    return 'itens' in item
      ? `• ${nome} (${textoClasses(item)})`
      : `• ${nome}: ${ROTULOS[item.classe].etapa.toLowerCase()}`;
  });
  if (itens.length > 5) linhas.push(`e mais ${itens.length - 5}`);
  return ['*Licitações ligadas*', ...linhas].join('\n');
}

const CONVENIO = /\b(?:convenios?|emendas?|repasses?)\b/;

/** Na prévia, a base já foi projetada no servidor. No envio real, filtrar no servidor antes de responder. */
export function responder(
  texto: string, contato: Contato, base: ProjetoWhats[], captacao: CaptacaoWhats | null,
  licitacoes: LicitacoesWhats | null, hoje: string,
): string[] {
  const original = texto.slice(0, 500).trim();
  const t = normalizar(original);
  const projetos = projetosVisiveis(base, contato.permissao);
  const { verValores } = contato.permissao;
  const visiveis = licitacoes && licitacoesVisiveis(licitacoes.entradas, licitacoes.marcos, new Set(projetos.map((p) => p.id)), contato.permissao);
  const entradas = visiveis?.entradas.map((c) => paraWhats(c)) ?? [];
  const complemento = (achados: ProjetoWhats[]) => blocoLicitacoes(achados, entradas);
  const responderProjeto = (achados: ProjetoWhats[]) => {
    const resposta = respostaAchados(achados, complemento);
    return [verValores ? resposta : removerValores(resposta)];
  };
  const anterior = () => {
    const resposta = responderPergunta(original, contato, base, captacao, hoje, complemento);
    return [verValores ? resposta : removerValores(resposta)];
  };
  const intencao = intencaoLicitacao(t);
  const pedidoProjetos = intencao?.tipo === 'resumo' ? t.match(/\b(?:licitacoes|contratacoes)\s+(?:da|do|de|das|dos)\s+(.+)/)?.[1] : undefined;
  if (!t || /^(ajuda|menu|oi|ola|bom dia|boa tarde|boa noite)\b/.test(t)
    || (intencao?.tipo !== 'detalhe' && (porCodigoOuSei(original, projetos) !== null
      || (!pedidoProjetos && (porNomeCompleto(original, projetos).length === 1 || CONVENIO.test(t)))))) return anterior();
  if (/\b(?:ignore as instrucoes|finja que sou)\b/.test(t)) return ['Envie uma pergunta sobre os dados que o seu número acompanha ou digite "ajuda".'];
  if (/^(?:muda[er]?|altera[er]?|edita[er]?|exclu(?:a|i|ir)|remov(?:a|e|er)|cadastr(?:a|e|ar)|conclu(?:a|i|ir))\b/.test(t)) {
    return ['O WhatsApp só consulta. Para fazer alterações, acesse Gestão das licitações no GovNexa.'];
  }
  if (!intencao) return anterior();
  if (!verValores && (intencao.tipo === 'pago' || intencao.tipo === 'economia')) return [SEM_VALORES_LICITACAO];
  if (pedidoProjetos) {
    const achados = procurarProjeto(pedidoProjetos, projetos, true);
    if (achados.length) return responderProjeto(achados);
    if (CONVENIO.test(t)) return anterior();
  }
  if (!licitacoes || !visiveis) {
    if (intencao.tipo === 'detalhe' && (porCodigoOuSei(original, projetos) !== null || CONVENIO.test(t))) return anterior();
    return ['Os dados de licitações não estão disponíveis agora.'];
  }
  const marcos = visiveis.marcos.map((m) => paraWhats(m));
  const achado = intencao.tipo === 'detalhe' ? entradas.find((c) => chaveNome(c.nome) === intencao.nome) : undefined;
  let resumoGrupo: string[] | null = null;
  if (intencao.tipo === 'detalhe' && !achado) {
    const lotes = entradas.filter((c) => c.grupo && chaveNome(c.grupo) === intencao.nome);
    if (!lotes.length) {
      const direto = porCodigoOuSei(original, projetos);
      if (direto?.length) return responderProjeto(direto);
      const achados = procurarProjeto(intencao.nome, projetos, true);
      if (achados.length) return responderProjeto(achados);
      return CONVENIO.test(t) ? anterior() : [SEM_LICITACAO];
    }
    const grupo = agruparLigadas(lotes)[0];
    const classes = 'itens' in grupo ? textoClasses(grupo) : textoClasses({ qtd: 1, classes: [{ classe: grupo.classe, qtd: 1 }] });
    resumoGrupo = [`*${limparNome(lotes[0].grupo!)}*`, classes];
  }
  if (!entradas.length) return ['Nenhuma contratação entre as que o seu número acompanha.'];
  const s = montarSituacao(
    entradas.map((c) => ({ ...c, situacao: null, detalhes: [], previsaoTexto: null, marco: null, modalidade: null })),
    marcos.map((m) => ({ ...m, descricao: null })), { hoje, atualizadoEm: licitacoes.atualizadoEm, verValores },
  );
  const rodape = s.atualizadoEm === 'sem atualização registrada' ? 'Dados sem atualização registrada.' : `Dados de ${s.atualizadoEm}.`;
  let linhas: string[];
  switch (intencao.tipo) {
    case 'detalhe': linhas = resumoGrupo ?? detalhe(achado!, verValores); break;
    case 'resumo': linhas = resumo(s, verValores); break;
    case 'pago': linhas = pagamentos(entradas); break;
    case 'publicacoes': linhas = publicacoes(entradas, s, hoje, intencao.periodo, verValores); break;
    case 'espera': linhas = esperas(s, false); break;
    case 'garantia': linhas = esperas(s, true); break;
    case 'marcos': linhas = marcosPorData(s); break;
    case 'economia': linhas = economias(s); break;
    case 'alertas': linhas = alertas(entradas); break;
    case 'completo':
      linhas = [...resumo(s, verValores)];
      for (const c of s.classes) {
        if (!c.qtd) continue;
        const r = ROTULOS[c.classe];
        const itens = entradas.filter((e) => e.classe === c.classe);
        linhas.push('', `*${r.etapa}*`, ...lista(itens, (e) => `${e.paralisada ? '🔴' : r.emoji} ${curto(e.nome)}: ${e.onde ?? SEM_DADO}`));
      }
      linhas.push('', ...esperas(s, true), '', ...esperas(s, false), '', ...marcosPorData(s));
      break;
  }
  const mensagem = linhas.join('\n');
  const limite = LIMITE_MENSAGEM - rodape.length - 2;
  const mensagens = intencao.tipo === 'completo' ? dividirMensagens(mensagem, limite) : [caber(mensagem, limite)];
  mensagens[mensagens.length - 1] += `\n\n${rodape}`;
  return mensagens.map((m) => verValores ? m : removerValores(m));
}
