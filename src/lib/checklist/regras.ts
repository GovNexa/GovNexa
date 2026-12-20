import { ID_DOCUMENTO } from '../documentos/regras.ts';
import { NAO_ENCONTRADO, OBSERVACAO_OBRIGATORIA, REFERENCIA_OBRIGATORIA, ROTULOS } from './textos.ts';

export const LIMITE_CORPO = 65_536;
export const LIMITE_CORPO_MODELOS = 131_072;
export const MAX_ITENS = 100;
export const MAX_RESPOSTAS_ITEM = 50;
export const MAX_RESPOSTAS_CHECKLIST = 3000;
export const MAX_CHECKLISTS_PROJETO = 50;
export const MAX_MODELOS = 2000;
export const LIMITES = { nome: 80, descricao: 300, motivo: 300, texto: 300, base_legal: 120, orientacao: 500,
  sei_processo: 40, sei_volume: 20, sei_pagina: 20, observacao: 1000 } as const;

export type Situacao = keyof typeof ROTULOS;
export interface Item {
  ordem: number;
  texto: string;
  base_legal: string | null;
  orientacao: string | null;
}
export interface CamposResposta {
  situacao: Situacao;
  documento_id: string | null;
  sei_processo: string | null;
  sei_volume: string | null;
  sei_pagina: string | null;
  observacao: string | null;
}
export interface Resposta extends CamposResposta {
  id: string;
  item_ordem: number;
  seq: number;
  respondido_por_usuario_id: string;
  em: string;
}

export function textoValido(valor: string, maximo: number, permiteLf = false): boolean {
  const caracteres = permiteLf ? valor.replaceAll('\n', '') : valor;
  return !/[\p{Cc}\u202A-\u202E\u2066-\u2069]/u.test(caracteres) && Array.from(valor.trim()).length <= maximo;
}

export function validarResposta(campos: URLSearchParams):
  { ok: true; resposta: CamposResposta } | { ok: false; status: 400 | 404; erro: string } {
  const invalida = (erro: string) => ({ ok: false as const, status: 400 as const, erro });
  const situacao = campos.get('situacao') ?? '';
  const documento = campos.get('documento_id') || null;
  if (documento && !ID_DOCUMENTO.test(documento)) return { ok: false, status: 404, erro: NAO_ENCONTRADO };
  if (!Object.hasOwn(ROTULOS, situacao)) return invalida('Escolha a situação do item.');

  const camposTexto = ['sei_processo', 'sei_volume', 'sei_pagina', 'observacao'] as const;
  const valores = {} as Pick<CamposResposta, typeof camposTexto[number]>;
  for (const campo of camposTexto) {
    const recebido = campos.get(campo) ?? '';
    const observacao = campo === 'observacao';
    const bruto = observacao ? recebido.replaceAll('\r\n', '\n') : recebido;
    if (!textoValido(bruto, LIMITES[campo], observacao)) return invalida('Confira o tamanho e os caracteres dos campos da resposta.');
    valores[campo] = bruto.trim() || null;
  }
  const { sei_processo, sei_volume, sei_pagina, observacao } = valores;
  if ((sei_processo && !/^[0-9./-]+$/.test(sei_processo)) ||
      [sei_volume, sei_pagina].some((v) => v && !/^[0-9A-Za-z ,.-]+$/.test(v))) {
    return invalida('Confira os caracteres do processo SEI, volume e página.');
  }
  if (situacao === 'atende' && !documento && !(sei_processo && sei_pagina)) return invalida(REFERENCIA_OBRIGATORIA);
  if (situacao === 'nao_se_aplica' && !observacao) return invalida(OBSERVACAO_OBRIGATORIA);
  if (!sei_processo && (sei_volume || sei_pagina)) return invalida('Informe o processo SEI para indicar volume ou página.');
  return { ok: true, resposta: { situacao: situacao as Situacao, documento_id: documento, ...valores } };
}

export function situacaoAtual<T extends Pick<Resposta, 'item_ordem' | 'seq'>>(respostas: readonly T[]): Map<number, T> {
  const atuais = new Map<number, T>();
  for (const r of respostas) {
    if (r.seq > (atuais.get(r.item_ordem)?.seq ?? 0)) atuais.set(r.item_ordem, r);
  }
  return atuais;
}

export type Evidencia = Pick<CamposResposta, 'situacao' | 'documento_id' | 'sei_processo' | 'sei_pagina'>;

export function conformidade(
  itens: readonly Pick<Item, 'ordem'>[],
  atuais: ReadonlyMap<number, Evidencia>,
  documentosAtivos: ReadonlySet<string>,
) {
  let atende = 0;
  let aplicaveis = 0;
  const docRemovido: number[] = [];
  for (const { ordem } of itens) {
    const r = atuais.get(ordem);
    if (r?.situacao === 'nao_se_aplica') continue;
    aplicaveis++;
    if (r?.situacao !== 'atende') continue;
    if ((r.documento_id && documentosAtivos.has(r.documento_id)) || (r.sei_processo && r.sei_pagina)) atende++;
    else if (r.documento_id) docRemovido.push(ordem);
  }
  return { atende, aplicaveis, pct: aplicaveis ? Math.floor(100 * atende / aplicaveis) : null, docRemovido };
}

export function lerItensTexto(texto: string): { ok: true; itens: Item[] } | { ok: false; erro: string } {
  const linhas = texto.split(/\r?\n/).filter((l) => !/^ *$/.test(l));
  if (!linhas.length || linhas.length > MAX_ITENS) return { ok: false, erro: 'Informe de 1 a 100 itens, um por linha.' };
  const itens: Item[] = [];
  for (const linha of linhas) {
    const [, bruto, base = '', orientacao = ''] = /^([^;]*)(?:;([^;]*)(?:;([\s\S]*))?)?$/.exec(linha) ?? [];
    const ordem = itens.length + 1;
    if (!bruto?.trim() || !textoValido(bruto, LIMITES.texto) || !textoValido(base, LIMITES.base_legal) ||
        !textoValido(orientacao, LIMITES.orientacao)) {
      return { ok: false, erro: `Confira o texto, a base legal e a orientação do item ${ordem} (até 300, 120 e 500 caracteres).` };
    }
    itens.push({ ordem, texto: bruto.trim(), base_legal: base.trim() || null, orientacao: orientacao.trim() || null });
  }
  return { ok: true, itens };
}

export const itensEmTexto = (itens: readonly Item[]) => itens.map((i) =>
  i.orientacao ? [i.texto, i.base_legal ?? '', i.orientacao].join('; ') :
  i.base_legal ? [i.texto, i.base_legal].join('; ') : i.texto).join('\n');
