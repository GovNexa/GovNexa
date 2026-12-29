import test from 'node:test';
import assert from 'node:assert/strict';
import { montarSituacao } from '../../src/lib/contratacoes/situacao.ts';

test('o resumo vazio de licitações mantém as sete situações sem expor valores', () => {
  const s = montarSituacao([], [], { hoje: '2026-12-29', atualizadoEm: null, verValores: false });
  assert.equal(s.classes.length, 7);
  assert.deepEqual(s.total, { qtd: 0, valor: null });
});
