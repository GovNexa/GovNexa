// Tempo por macroetapa: só o que está registrado no Histórico vira duração. Data de referência fixa.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Projeto } from '../../src/lib/carteira/tipos.ts';
import { montarTempoPorEtapa, textoDias } from '../../src/lib/gestao/tempo-etapa.ts';

const AGORA = new Date('2026-11-30T15:00:00Z');
const obra = (id: string, macroetapa: Projeto['macroetapa'], nome = `Obra ${id}`) => ({ id, nome, orgao: 'ORG', macroetapa }) as Projeto;
const mov = (projeto_id: string, de: string | null, para: string, em: string) => ({ projeto_id, de, para, em: `${em}T12:00:00Z` });
const etapa = (t: ReturnType<typeof montarTempoPorEtapa>, codigo: string) => t.etapas.find((e) => e.codigo === codigo)!;

test('passagens concluídas, etapa atual e médias, com registros fora de ordem', () => {
  const t = montarTempoPorEtapa(
    [obra('P-1', '02'), obra('P-2', '01')],
    [
      mov('P-1', '01', '02', '2026-11-20'),
      mov('P-1', null, '00', '2026-11-01'),
      mov('P-1', '00', '01', '2026-11-11'),
      mov('P-2', null, '00', '2026-11-01'),
      mov('P-2', '00', '01', '2026-11-05'),
    ],
    AGORA,
  );
  const p1 = t.obras.find((o) => o.id === 'P-1')!;
  assert.deepEqual(p1.anteriores, [{ codigo: '00', dias: 10 }, { codigo: '01', dias: 9 }]);
  assert.equal(p1.atual?.dias, 10);
  assert.deepEqual(etapa(t, '00').concluidas, { obras: 2, media: 7 });
  assert.deepEqual(etapa(t, '01').atuais, { obras: 1, media: 25 });
  assert.deepEqual(t.obras.map((o) => o.id), ['P-2', 'P-1']);
});

test('voltar de etapa soma as duas passagens na mesma obra', () => {
  const t = montarTempoPorEtapa(
    [obra('P-1', '01')],
    [mov('P-1', null, '00', '2026-11-01'), mov('P-1', '00', '01', '2026-11-03'), mov('P-1', '01', '00', '2026-11-04'), mov('P-1', '00', '01', '2026-11-07')],
    AGORA,
  );
  assert.deepEqual(t.obras[0].anteriores, [{ codigo: '00', dias: 5 }, { codigo: '01', dias: 1 }]);
  assert.deepEqual(etapa(t, '00').concluidas, { obras: 1, media: 5 });
});

test('sem movimentação registrada não inventa duração', () => {
  const t = montarTempoPorEtapa([obra('P-1', '03'), obra('P-2', null)], [{ projeto_id: '*', em: '2026-11-01T12:00:00Z' }], AGORA);
  for (const o of t.obras) {
    assert.equal(o.atual, null);
    assert.deepEqual(o.anteriores, []);
  }
  assert.deepEqual(etapa(t, '03'), { codigo: '03', nome: 'Contratação', concluidas: { obras: 0, media: null }, atuais: { obras: 0, media: null }, semRegistro: 1 });
});

test('histórico com buraco: etapa mudou sem registro (importação)', () => {
  const t = montarTempoPorEtapa(
    [obra('P-1', '05')],
    // a primeira saída parte de 02, não de 01: não se sabe quanto ficou em 01; e a atual (05) não tem registro de entrada.
    [mov('P-1', '00', '01', '2026-11-01'), mov('P-1', '02', '03', '2026-11-10')],
    AGORA,
  );
  assert.deepEqual(t.obras[0].anteriores, []);
  assert.equal(t.obras[0].atual, null);
  assert.equal(etapa(t, '05').semRegistro, 1);
});

test('a primeira movimentação não revela quanto tempo ficou na etapa de origem', () => {
  const t = montarTempoPorEtapa([obra('P-1', '03')], [mov('P-1', '02', '03', '2026-11-28')], AGORA);
  assert.deepEqual(t.obras[0].anteriores, []);
  assert.equal(t.obras[0].atual?.dias, 2);
});

test('dias contados pelo calendário de Brasília e escritos em português', () => {
  // 02:00Z ainda é o dia anterior em Brasília.
  const t = montarTempoPorEtapa([obra('P-1', '00')], [{ projeto_id: 'P-1', para: '00', em: '2026-11-30T02:00:00Z' }], AGORA);
  assert.equal(t.obras[0].atual?.dias, 1);
  assert.deepEqual([textoDias(0), textoDias(1), textoDias(1200)], ['menos de 1 dia', '1 dia', '1.200 dias']);
});
