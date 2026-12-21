import assert from 'node:assert/strict';
import { test } from 'node:test';
import { conformidade, itensEmTexto, lerItensTexto, situacaoAtual, textoValido, validarResposta, type CamposResposta } from '../../src/lib/checklist/regras.ts';
import { OBSERVACAO_OBRIGATORIA, REFERENCIA_OBRIGATORIA } from '../../src/lib/checklist/textos.ts';

const contrato = '00000000-0000-4000-8000-000000000001';
const campos = (pares: Record<string, string>) => new URLSearchParams(pares);

test('conformidade: maior sequência, truncamento, itens excluídos e documento removido', () => {
  const itens = Array.from({ length: 12 }, (_, i) => ({ ordem: i + 1 }));
  const atende = { situacao: 'atende' as const, documento_id: contrato, sei_processo: null, sei_pagina: null, sei_volume: null, observacao: null };
  const semAplicacao = { ...atende, situacao: 'nao_se_aplica' as const, observacao: 'Fora do escopo' };
  const respostas = itens.slice(0, 8).map(({ ordem }) => ({ ...atende, item_ordem: ordem, seq: 2 }));
  const atuais = situacaoAtual([...respostas, { ...semAplicacao, item_ordem: 1, seq: 1 }]);
  assert.deepEqual(conformidade(itens, atuais, new Set([contrato])), { atende: 8, aplicaveis: 12, pct: 66, docRemovido: [] });
  assert.deepEqual(conformidade(itens, atuais, new Set()), { atende: 0, aplicaveis: 12, pct: 0, docRemovido: [1, 2, 3, 4, 5, 6, 7, 8] });
  const comAlternativa = new Map<number, CamposResposta>([[1, { ...atende, sei_processo: '00/1', sei_pagina: '1' }], [2, semAplicacao]]);
  assert.deepEqual(conformidade(itens.slice(0, 2), comAlternativa, new Set()), { atende: 1, aplicaveis: 1, pct: 100, docRemovido: [] });
  assert.equal(conformidade([{ ordem: 2 }], comAlternativa, new Set()).pct, null);
});

test('respostas exigem evidência e motivo conforme a situação e recusam caracteres inválidos', () => {
  const validar = (pares: Record<string, string>) => validarResposta(campos(pares));
  assert.deepEqual(validar({ situacao: 'atende', sei_processo: '00/123' }),
    { ok: false, status: 400, erro: REFERENCIA_OBRIGATORIA });
  assert.deepEqual(validar({ situacao: 'nao_se_aplica', observacao: ' ' }),
    { ok: false, status: 400, erro: OBSERVACAO_OBRIGATORIA });
  assert.ok(validar({ situacao: 'nao_se_aplica', observacao: 'Fora do escopo' }).ok);
  assert.ok(validar({ situacao: 'atende', sei_processo: '00/123', sei_volume: ' A ', sei_pagina: '1, 2-3' }).ok);
  assert.ok(validar({ situacao: 'atende', documento_id: contrato }).ok);
  for (const situacao of ['pendente', 'nao_atende']) {
    const r = validar({ situacao, documento_id: contrato, sei_processo: '00/123', sei_pagina: '42' });
    assert.ok(r.ok);
    assert.equal(r.resposta.documento_id, contrato);
    assert.equal(r.resposta.sei_pagina, '42');
  }
  for (const invalido of [{ sei_volume: '1' }, { sei_pagina: '2' }, { sei_processo: '12 abc' },
    { sei_processo: '12', sei_pagina: '1/2' }, { observacao: 'x\u0000' }, { observacao: '😀'.repeat(1001) }]) {
    const p = new URLSearchParams({ situacao: 'pendente' });
    for (const [k, v] of Object.entries(invalido)) if (v !== undefined) p.set(k, v);
    assert.equal(validarResposta(p).ok, false, JSON.stringify(invalido));
  }
  assert.ok(validar({ situacao: 'pendente', observacao: '😀'.repeat(1000) }).ok);
});

test('observação aceita LF, normaliza CRLF e recusa outros controles', () => {
  const r = validarResposta(campos({ situacao: 'nao_se_aplica', observacao: 'Primeira\r\nSegunda\nTerceira' }));
  assert.ok(r.ok);
  assert.equal(r.resposta.observacao, 'Primeira\nSegunda\nTerceira');
  for (const controle of ['\r', '\t', '\u007F', '\u0085']) {
    assert.equal(validarResposta(campos({ situacao: 'pendente', observacao: 'Antes' + controle + 'Depois' })).ok, false);
  }
  assert.equal(validarResposta(campos({ situacao: 'pendente', sei_processo: '12\n' })).ok, false);
});

test('texto recusa os controles bidirecionais de formatação e isolamento', () => {
  for (const controle of '\u202A\u202B\u202C\u202D\u202E\u2066\u2067\u2068\u2069') {
    assert.equal(textoValido('Antes' + controle + 'Depois', 80), false);
    assert.equal(validarResposta(campos({ situacao: 'pendente', observacao: 'Antes\n' + controle + 'Depois' })).ok, false);
  }
});

test('itens: dois separadores, campos opcionais, limites por ponto de código e round-trip', () => {
  const lido = lerItensTexto(' a ; b ; c;d\r\n\r\ne;; orientação\nf; ; ');
  assert.deepEqual(lido, { ok: true, itens: [
    { ordem: 1, texto: 'a', base_legal: 'b', orientacao: 'c;d' },
    { ordem: 2, texto: 'e', base_legal: null, orientacao: 'orientação' },
    { ordem: 3, texto: 'f', base_legal: null, orientacao: null },
  ] });
  assert.ok(lido.ok);
  assert.deepEqual(lerItensTexto(itensEmTexto(lido.itens)), lido);
  assert.ok(lerItensTexto('😀'.repeat(300)).ok);
  for (const invalido of ['', '   ', 'x\n'.repeat(101), 'á'.repeat(301), '😀'.repeat(301), 'x;'+ 'b'.repeat(121),
    'x;;'+ 'c'.repeat(501), 'x\u0000', ';base;orientação']) {
    assert.equal(lerItensTexto(invalido).ok, false);
  }
});
