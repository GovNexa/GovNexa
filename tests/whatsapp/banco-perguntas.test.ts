// Banco de perguntas do WhatsApp: estrutura válida, .md em dia e nenhum dado real ou pessoal.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CAMINHO_MD, gerarMarkdown, lerBanco } from '../../scripts/banco-perguntas-md.mjs';

const banco = lerBanco();

test('banco: ids únicos, tema, permissão e situação conhecidos, campos preenchidos', () => {
  const temas = new Set(banco.temas.map((t: { id: string }) => t.id));
  const ids = new Set<string>();
  for (const i of banco.itens) {
    assert.match(i.id, /^[A-K]\d{2}$/, i.id);
    assert.ok(!ids.has(i.id), `id repetido: ${i.id}`);
    ids.add(i.id);
    assert.equal(i.id[0], i.tema, `${i.id}: a letra do id é o tema`);
    assert.ok(temas.has(i.tema), `${i.id}: tema desconhecido`);
    assert.ok(i.situacao in banco.situacoes, `${i.id}: situação desconhecida`);
    assert.ok(i.permissao.length > 0 && i.permissao.every((p: string) => p in banco.permissoes), `${i.id}: permissão desconhecida`);
    assert.ok(i.perguntas.length > 0 && i.perguntas.every((p: string) => p.trim()), `${i.id}: sem perguntas`);
    for (const campo of ['intencao', 'resposta', 'fonte']) assert.ok(String(i[campo] ?? '').trim(), `${i.id}: ${campo} vazio`);
  }
  for (const t of temas) assert.ok(banco.itens.some((i: { tema: string }) => i.tema === t), `tema ${t} sem perguntas`);
});

test('banco: valores, captação e governança só com a permissão certa', () => {
  const precisa = (id: string, p: string) => assert.ok(banco.itens.find((i: { id: string }) => i.id === id).permissao.includes(p), `${id} precisa de ${p}`);
  for (const id of ['B02', 'B07', 'C04', 'D08', 'F05', 'F09']) precisa(id, 'valores');
  for (const id of ['G01', 'G02', 'G03', 'G04', 'G05']) precisa(id, 'captacao');
  for (const id of ['D05', 'D07', 'E03']) precisa(id, 'governanca');
});

test('banco: sem CPF, telefone, e-mail pessoal, data ISO nem SEI fora dos exemplos fictícios', () => {
  const texto = JSON.stringify(banco);
  assert.doesNotMatch(texto, /\d{3}\.\d{3}\.\d{3}-\d{2}/, 'CPF');
  assert.doesNotMatch(texto, /\(?\d{2}\)?\s?9\d{4}-?\d{4}/, 'telefone');
  const emails = texto.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) ?? [];
  assert.deepEqual(emails.filter((e) => !e.endsWith('@govnexa.com.br')), [], 'e-mail fora do domínio do GovNexa');
  assert.doesNotMatch(texto, /\b20\d{2}-\d{2}-\d{2}\b/, 'data em ISO');
  for (const sei of texto.match(/\d{2}\.\d{2}\.\d{9}-\d/g) ?? []) assert.match(sei, /^26\.18\.0000010\d{2}-\d$/, `SEI fora dos exemplos: ${sei}`);
});

test('banco: o .md está em dia com o JSON (rode node scripts/banco-perguntas-md.mjs)', () => {
  assert.equal(readFileSync(CAMINHO_MD, 'utf8'), gerarMarkdown(banco));
});
