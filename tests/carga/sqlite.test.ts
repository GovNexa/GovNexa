import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { bancoTeste } from '../helpers/d1.ts';

import { carregarExemplo } from '../helpers/carga.ts';
test('carga SQLite aplica os exemplos duas vezes sem duplicar', () => {
 const { sqlite } = bancoTeste();
 try {
  const sql = carregarExemplo(sqlite);
  const antes = sqlite.prepare('SELECT count(*) AS n FROM log_alteracoes').get();
  const revisao = Number(sqlite.prepare('SELECT revisao FROM projeto LIMIT 1').get()!.revisao);
  sqlite.exec(sql);
  assert.equal(sqlite.prepare('SELECT revisao FROM projeto LIMIT 1').get()!.revisao, revisao + 1);
  assert.deepEqual(sqlite.prepare('SELECT count(*) AS n FROM log_alteracoes').get(), antes);
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM projeto').get()!.n, 14);
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM contratacao').get()!.n, 12);
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM contratacao_marco').get()!.n, 5);
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM evento_contratacao WHERE tipo = 'carga'").get()!.n, 12);
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM contratacao_projeto').get()!.n, 4);
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM evento_contratacao WHERE tipo = 'editada' AND descricao = 'Ligada a 2 projetos da carteira'").get()!.n, 2);
 } finally { sqlite.close(); }
});

test('carga recusa projeto ligado fora da carteira antes de escrever SQL', () => {
 mkdirSync('.tmp', { recursive: true });
 const pasta = mkdtempSync('.tmp/carga-vinculos-');
 try {
  const dados = pasta + '/dados';
  const saida = pasta + '/carga.sql';
  cpSync('data/exemplo', dados, { recursive: true });
  const fonte = dados + '/contratacoes/contratacoes.json';
  const arquivo = JSON.parse(readFileSync(fonte, 'utf8'));
  arquivo.contratacoes[0].projetos_ligados = ['P-999999'];
  writeFileSync(fonte, JSON.stringify(arquivo), 'utf8');
  assert.throws(() => execFileSync(process.execPath, ['scripts/gerar-sql-carga.ts', '--dados', dados, '--saida', saida, '--dialeto', 'sqlite'], { stdio: 'pipe' }), /projeto P-999999 fora da carteira/);
  assert.equal(existsSync(saida), false);
 } finally { rmSync(pasta, { recursive: true }); }
});
