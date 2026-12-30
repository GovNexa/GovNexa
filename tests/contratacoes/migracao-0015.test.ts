import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { criarRepositorioContratacoes } from '../../src/lib/contratacoes/repositorio.ts';
import { lerFiltros, montarPainel, paraCsvContratacoes, tabelaContratacoes } from '../../src/lib/contratacoes/painel.ts';
import { bancoTeste } from '../helpers/d1.ts';

function banco(t: TestContext) {
  const { db, sqlite } = bancoTeste();
  t.after(() => sqlite.close());
  sqlite.exec(`
    INSERT INTO prefeitura (id, nome, uf) VALUES (1, 'Prefeitura fictícia', 'GO'), (2, 'Outra prefeitura fictícia', 'GO');
    INSERT INTO projeto (prefeitura_id, id, nome) VALUES (1, 'P-1', 'Obra fictícia'), (1, 'P-2', 'Outra obra'), (2, 'P-1', 'Obra fictícia'), (2, 'P-3', 'Projeto fictício');
    INSERT INTO contratacao (prefeitura_id, id, projeto_id, nome, etapa, etapa_desde, criada_por)
    VALUES (1, 'C-1', 'P-1', 'Contratação fictícia', 'julgamento', '2026-01-01', 'teste'),
           (2, 'C-1', NULL, 'Outra contratação fictícia', 'julgamento', '2026-01-01', 'teste');
  `);
  return { db, sqlite };
}

const inserir = "INSERT INTO contratacao_projeto (prefeitura_id, contratacao_id, projeto_id, criado_por) VALUES ";
const remover = "removido_em = '2026-01-02T00:00:00.000Z', removido_por = 'teste'";

test('0015 recusa duplicação, REPLACE, mudança de chave, DELETE e vínculos inválidos', (t) => {
  const { sqlite } = banco(t);
  const vinculo = inserir + "(1, 'C-1', 'P-1', 'teste')";
  sqlite.exec(vinculo);
  assert.throws(() => sqlite.exec(vinculo), /Ligação já existe/);
  assert.throws(() => sqlite.exec(vinculo.replace('INSERT', 'INSERT OR REPLACE')), /Ligação já existe/);
  assert.throws(() => sqlite.exec("UPDATE contratacao_projeto SET projeto_id = 'P-2'"), /Chave da ligação não muda/);
  assert.throws(() => sqlite.exec('DELETE FROM contratacao_projeto'), /Remoção só lógica/);
  for (const codigo of ['P-3', 'P-4']) {
    assert.throws(() => sqlite.exec(inserir + `(1, 'C-1', '${codigo}', 'teste')`), /FOREIGN KEY/);
  }
  assert.throws(() => sqlite.exec(inserir + "(3, 'C-1', 'P-1', 'teste')"), /Contratação inexistente ou removida/);
  assert.throws(() => sqlite.exec("UPDATE contratacao_projeto SET removido_por = 'teste'"), /CHECK/);
  sqlite.exec("UPDATE contratacao SET removida_em = '2026-01-02T00:00:00.000Z', removida_por = 'teste' WHERE prefeitura_id = 1");
  assert.throws(() => sqlite.exec(inserir + "(1, 'C-1', 'P-2', 'teste')"), /Contratação inexistente ou removida/);
});

test('0015 limita a 100 ligações mesmo com remoção lógica', (t) => {
  const { sqlite } = banco(t);
  sqlite.exec(`
    WITH RECURSIVE projetos(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM projetos WHERE n < 101)
    INSERT INTO projeto (prefeitura_id, id, nome)
    SELECT 1, 'P-' || (n + 100), 'Projeto fictício' FROM projetos;
    INSERT INTO contratacao_projeto (prefeitura_id, contratacao_id, projeto_id, criado_por)
    SELECT 1, 'C-1', id, 'teste' FROM projeto WHERE prefeitura_id = 1 AND CAST(substr(id, 3) AS INTEGER) BETWEEN 101 AND 200;
    UPDATE contratacao_projeto SET ${remover} WHERE projeto_id = 'P-101';
  `);
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM contratacao_projeto').get()?.n, 100);
  assert.throws(() => sqlite.exec(inserir + "(1, 'C-1', 'P-201', 'teste')"), /Limite de projetos por contratação/);
});

test('0015 consulta o principal e as ligações ativas sem duplicar e separa prefeituras', async (t) => {
  const { db, sqlite } = banco(t);
  const repo = criarRepositorioContratacoes(db, 1);
  const outra = criarRepositorioContratacoes(db, 2);
  const ids = async (codigo: string) => (await repo.listarDoProjeto(codigo)).map((c) => c.id);
  assert.deepEqual(await ids('P-1'), ['C-1']);
  assert.deepEqual(await ids('P-2'), []);
  sqlite.exec(inserir + "(1, 'C-1', 'P-1', 'teste'), (1, 'C-1', 'P-2', 'teste')");
  assert.deepEqual(await ids('P-1'), ['C-1']);
  assert.deepEqual(await ids('P-2'), ['C-1']);
  assert.deepEqual(await outra.listarDoProjeto('P-1'), []);
  assert.deepEqual(await repo.projetosLigados(), new Map([['C-1', ['P-1', 'P-2']]]));
  sqlite.exec(`UPDATE contratacao_projeto SET ${remover} WHERE projeto_id = 'P-2'`);
  assert.deepEqual(await ids('P-2'), []);
  assert.deepEqual(await repo.projetosLigadosDe('C-1'), ['P-1']);
  sqlite.exec("UPDATE contratacao_projeto SET removido_em = NULL, removido_por = NULL WHERE projeto_id = 'P-2'");
  assert.deepEqual(await ids('P-2'), ['C-1']);
  sqlite.exec("UPDATE contratacao SET removida_em = '2026-01-02T00:00:00.000Z', removida_por = 'teste' WHERE prefeitura_id = 1");
  assert.deepEqual(await ids('P-2'), []);
  assert.deepEqual(await ids('P-1'), []);
});

test('14 ligações preservam as somas do painel e uma linha por contratação no CSV', async (t) => {
  const { db, sqlite } = banco(t);
  sqlite.exec(`
    UPDATE contratacao SET valor_proposta = 123456, valor_estimado = 200000 WHERE prefeitura_id = 1;
    WITH RECURSIVE projetos(n) AS (SELECT 3 UNION ALL SELECT n + 1 FROM projetos WHERE n < 14)
    INSERT INTO projeto (prefeitura_id, id, nome) SELECT 1, 'P-' || n, 'Projeto fictício' FROM projetos;
  `);
  const repo = criarRepositorioContratacoes(db, 1);
  const { filtros } = lerFiltros(new URLSearchParams(), []);
  const antes = await repo.listar();
  const painelAntes = montarPainel(antes, [], filtros, '2026-01-01');
  sqlite.exec(`
    INSERT INTO contratacao_projeto (prefeitura_id, contratacao_id, projeto_id, criado_por)
    SELECT 1, 'C-1', id, 'teste' FROM projeto WHERE prefeitura_id = 1;
  `);
  const depois = await repo.listar();
  const ligados = await repo.projetosLigados();
  assert.equal(ligados.get('C-1')?.length, 14);
  const painelDepois = montarPainel(depois, [], filtros, '2026-01-01');
  assert.equal(painelDepois.total.qtd, 1);
  assert.deepEqual(painelDepois, painelAntes);
  const tabelaAntes = tabelaContratacoes(antes);
  const tabelaDepois = tabelaContratacoes(depois, ligados);
  assert.equal(tabelaDepois.length, tabelaAntes.length);
  assert.deepEqual(tabelaDepois[0], tabelaAntes[0]);
  assert.deepEqual(tabelaDepois[1].slice(5), tabelaAntes[1].slice(5));
  assert.equal(tabelaDepois[1][4], ligados.get('C-1')?.join('; '));
  const csv = paraCsvContratacoes(depois, ligados);
  assert.match(csv, /P-1; P-10; P-11/);
  assert.equal(csv.split('\n').length, paraCsvContratacoes(antes).split('\n').length);
});
