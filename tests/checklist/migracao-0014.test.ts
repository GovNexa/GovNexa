import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { chaveNome } from '../../src/lib/cronograma/responsaveis.ts';

const PASTA = 'db/d1/prefeitura/';
const MIGRACAO = readFileSync(PASTA + '0014_checklist_conformidade.sql', 'utf8');
const T = "'2026-12-10T12:00:00.000Z'";
const ATOR = "'teste'";
const MODELO = `INSERT INTO checklist_modelo
  (prefeitura_id,id,nome,chave_nome,versao,anterior_id,ativo,criado_por_usuario_id,criado_em) VALUES `;
const ITEM = 'INSERT INTO checklist_item_modelo (prefeitura_id,modelo_id,ordem,texto,base_legal,orientacao) VALUES ';
const CHECKLIST = 'INSERT INTO checklist (prefeitura_id,id,projeto_id,modelo_id,chave_nome,criado_por_usuario_id,criado_em) VALUES ';
const RESPOSTA = `INSERT INTO checklist_resposta
  (prefeitura_id,id,checklist_id,item_ordem,seq,situacao,documento_id,sei_processo,sei_volume,sei_pagina,observacao,respondido_por_usuario_id,em) VALUES `;

function banco(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys = ON');
  for (const nome of readdirSync(PASTA).filter((n) => n.endsWith('.sql') && n < '0014').sort()) {
    db.exec(readFileSync(PASTA + nome, 'utf8'));
  }
  db.exec(`INSERT INTO prefeitura (id,nome,uf) VALUES (1,'Prefeitura fictícia','GO'),(2,'Outra prefeitura fictícia','GO');
    INSERT INTO projeto (prefeitura_id,id,nome) VALUES (1,'P','Obra fictícia'),(1,'Q','Outra obra'),(2,'P','Obra fictícia');`);
  db.exec(MIGRACAO);
  return {
    db,
    ok: (sql: string) => db.exec(sql),
    recusa: (sql: string, erro: RegExp) => assert.throws(() => db.exec(sql), erro, sql),
  };
}

const substituir = (insercao: string) => insercao.replace('INSERT INTO', 'INSERT OR REPLACE INTO');
const modelo = (id: string, chave: string, versao: number, anterior = 'NULL', ativo = 0) =>
  `(1,'${id}','Peça fictícia','${chave}',${versao},${anterior},${ativo},${ATOR},${T})`;
const checklist = (id: string, modeloId = 'sug-dfd-v1', chave = 'dfd') =>
  `(1,'${id}','P','${modeloId}','${chave}',${ATOR},${T})`;
const resposta = ({
  id = 'r', c = 'C', item = 1, seq = 1, situacao = 'pendente', doc = 'NULL', proc = 'NULL', vol = 'NULL',
  pag = 'NULL', obs = 'NULL', em = T,
} = {}) => `(1,'${id}','${c}',${item},${seq},'${situacao}',${doc},${proc},${vol},${pag},${obs},${ATOR},${em})`;

test('0014: SQL literal, sementes imutáveis e cinco modelos com 42 itens por prefeitura', (t) => {
  const desenho = readFileSync('docs/govnexa/desenho-checklist.md', 'utf8');
  assert.equal(MIGRACAO.replace(/\r\n/g, '\n'), desenho.match(/^```sql\r?\n([\s\S]*?)^```/m)?.[1].replace(/\r\n/g, '\n'));
  const { db, ok, recusa } = banco(t);
  ok("INSERT INTO prefeitura (id,nome,uf) VALUES (3,'Prefeitura nova fictícia','GO')");
  for (const p of db.prepare('SELECT id FROM prefeitura').all()) {
    const modelos = db.prepare('SELECT nome,chave_nome,ativo,versao FROM checklist_modelo WHERE prefeitura_id=?').all(p.id!);
    assert.equal(modelos.length, 5);
    for (const m of modelos) {
      assert.equal(m.chave_nome, chaveNome(String(m.nome)));
      assert.equal(m.ativo, 1);
      assert.equal(m.versao, 1);
    }
    assert.equal(db.prepare('SELECT count(*) AS n FROM checklist_item_modelo WHERE prefeitura_id=?').get(p.id!)!.n, 42);
  }
  for (const tabela of ['checklist_semente_modelo', 'checklist_semente_item']) {
    recusa(`INSERT OR REPLACE INTO ${tabela} SELECT * FROM ${tabela} LIMIT 1`, /Semente fixa/);
    recusa(`UPDATE ${tabela} SET texto=texto`.replace('SET texto=texto', tabela.endsWith('modelo') ? 'SET nome=nome' : 'SET texto=texto'), /Semente fixa/);
    recusa(`DELETE FROM ${tabela}`, /Semente fixa/);
  }
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('0014: versão consecutiva, itens imutáveis, uma versão ativa e checklist preso ao original', (t) => {
  const { db, ok, recusa } = banco(t);
  ok(CHECKLIST + checklist('C'));
  recusa(CHECKLIST + checklist('D'), /Já existe um checklist ativo/);
  recusa(CHECKLIST + checklist('D', 'sug-etp-v1'), /Modelo de checklist inativo/);
  recusa(substituir(CHECKLIST) + checklist('C', 'sug-etp-v1', 'etp'), /Checklist já existe/);
  recusa(substituir(MODELO) + modelo('sug-dfd-v1', 'dfd', 2, "'sug-dfd-v1'"), /Modelo de checklist já existe/);
  recusa(MODELO + modelo('dfd-3', 'dfd', 3, "'sug-dfd-v1'"), /Conflito de versão/);
  recusa(MODELO + modelo('dfd-2', 'dfd', 2), /Conflito de versão|CHECK/);
  recusa(MODELO + modelo('dfd-2', 'dfd', 2, "'sug-etp-v1'"), /Conflito de versão/);
  recusa(MODELO + modelo('repetido', 'dfd', 1), /Conflito de versão/);
  recusa(MODELO + modelo('dfd-2', 'dfd', 2, "'sug-dfd-v1'", 1), /UNIQUE/);
  ok(MODELO + modelo('dfd-2', 'dfd', 2, "'sug-dfd-v1'"));
  const i = "(1,'dfd-2',1,'Texto fictício',NULL,NULL)";
  ok(ITEM + i);
  recusa(substituir(ITEM) + i, /Item do modelo já existe/);
  recusa(ITEM + "(1,'sug-dfd-v1',100,'Novo',NULL,NULL)", /Modelo já usado/);
  for (const ordem of [1.5, 101]) recusa(ITEM + `(1,'dfd-2',${ordem},'Teste',NULL,NULL)`, /CHECK/);
  recusa(ITEM + "(1,'dfd-2',2,'   ',NULL,NULL)", /CHECK/);
  recusa(ITEM + "(1,'dfd-2',2,'Teste',' ',NULL)", /CHECK/);
  recusa(ITEM + "(1,'dfd-2',2,'Teste',NULL,' ')", /CHECK/);
  recusa("UPDATE checklist_modelo SET ativo=1 WHERE id='dfd-2'", /UNIQUE/);
  ok("UPDATE checklist_modelo SET ativo=0 WHERE prefeitura_id=1 AND id='sug-dfd-v1'; UPDATE checklist_modelo SET ativo=1 WHERE id='dfd-2'");
  recusa("UPDATE checklist_modelo SET ativo=1 WHERE prefeitura_id=1 AND id='sug-dfd-v1'", /Há uma versão mais nova/);
  recusa("UPDATE checklist_modelo SET nome='Outro' WHERE id='dfd-2'", /não muda/);
  recusa("DELETE FROM checklist_modelo WHERE id='dfd-2'", /não se apaga/);
  recusa("UPDATE checklist_item_modelo SET texto='Outro' WHERE modelo_id='dfd-2'", /não muda/);
  recusa("DELETE FROM checklist_item_modelo WHERE modelo_id='dfd-2'", /não se apaga/);
  assert.equal(db.prepare("SELECT modelo_id FROM checklist WHERE id='C'").get()!.modelo_id, 'sug-dfd-v1');
  const arquivar = `UPDATE checklist SET arquivado_em=${T},arquivado_por_usuario_id=${ATOR}`;
  recusa(`${arquivar} WHERE id='C'`, /CHECK/);
  recusa(`${arquivar},motivo_arquivo='   ' WHERE id='C'`, /CHECK/);
  recusa(`${arquivar},motivo_arquivo='Teste',projeto_id='Q' WHERE id='C'`, /uma vez/);
  recusa("DELETE FROM checklist WHERE id='C'", /não se apaga/);
  ok(`${arquivar},motivo_arquivo='Outra versão' WHERE id='C'`);
  recusa(`${arquivar},motivo_arquivo='Outro motivo' WHERE id='C'`, /uma vez/);
  recusa(RESPOSTA + resposta(), /Este checklist está arquivado/);
  ok(CHECKLIST + checklist('D', 'dfd-2'));
});

test('0014: respostas verificam associação, evidência, situação, sequência e imutabilidade', (t) => {
  const { ok, recusa } = banco(t);
  ok(CHECKLIST + checklist('C'));
  const inserirDocumento = `INSERT INTO documento
    (prefeitura_id,id,projeto_id,nome_original,chave_r2,tipo_mime,tamanho_bytes,sha256,enviado_por,removido_em,removido_por) VALUES `;
  for (const [prefeitura, id, projeto, removido] of [[1, 'ativo', 'P', false], [1, 'outro-projeto', 'Q', false],
    [2, 'outra-prefeitura', 'P', false], [1, 'removido', 'P', true]] as const) {
    ok(inserirDocumento + `(${prefeitura},'${id}','${projeto}','fictício.pdf','${id}','application/pdf',14,printf('%064d',0),${ATOR},
      ${removido ? T : 'NULL'},${removido ? ATOR : 'NULL'})`);
  }
  for (const dados of [{ situacao: 'nao_se_aplica' }, { situacao: 'nao_se_aplica', obs: "' '" }, { situacao: 'atende' },
    { situacao: 'desconhecida' }, { vol: "'1'" }, { pag: "'1'" }, { item: 1.5 }, { seq: 1.5 }, { em: "'sem data'" }]) {
    recusa(RESPOSTA + resposta(dados), /CHECK|Item não pertence|Outra pessoa alterou/);
  }
  recusa(RESPOSTA + resposta({ item: 100 }), /Item não pertence/);
  for (const id of ['outro-projeto', 'outra-prefeitura', 'removido']) {
    recusa(RESPOSTA + resposta({ doc: `'${id}'` }), /Documento removido ou de outro projeto/);
  }
  const primeira = resposta({ situacao: 'atende', doc: "'ativo'" });
  ok(RESPOSTA + primeira);
  recusa(substituir(RESPOSTA) + resposta({ seq: 2 }), /Resposta já existe/);
  for (const seq of [1, 3]) recusa(RESPOSTA + resposta({ id: 'seguinte', seq }), /Outra pessoa alterou/);
  ok(RESPOSTA + resposta({ id: 'segunda', seq: 2, situacao: 'atende', proc: "'00/001'", vol: "'A'", pag: "'1'" }));
  ok(RESPOSTA + resposta({ id: 'terceira', seq: 3, situacao: 'nao_se_aplica', obs: "'Fora do escopo'" }));
  ok(RESPOSTA + resposta({ id: 'quarta', seq: 4, situacao: 'pendente', doc: "'ativo'" }));
  recusa("UPDATE checklist_resposta SET observacao='Outro'", /imutável/);
  recusa('DELETE FROM checklist_resposta', /imutável/);
});

test('0014: tetos de itens respondidos, histórico por checklist, checklists por projeto e modelos por prefeitura', (t) => {
  const { db, ok, recusa } = banco(t);
  ok(MODELO + modelo('longo', 'longo', 1, 'NULL', 1));
  const item = db.prepare("INSERT INTO checklist_item_modelo (prefeitura_id,modelo_id,ordem,texto) VALUES (1,'longo',?,'Teste')");
  for (let i = 1; i <= 100; i++) item.run(i);
  ok(CHECKLIST + checklist('C', 'longo', 'longo'));
  ok(`WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<50)
    INSERT INTO checklist_resposta (prefeitura_id,id,checklist_id,item_ordem,seq,situacao,respondido_por_usuario_id,em)
    SELECT 1,printf('r-%s-%s',i.x,n.x),'C',i.x,n.x,'pendente',${ATOR},${T}
    FROM n AS i CROSS JOIN n
    WHERE i.x<=50 ORDER BY i.x,n.x`);
  recusa(RESPOSTA + resposta({ seq: 51 }), /Limite de 50 alterações do item/);
  ok(`WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<60)
    INSERT INTO checklist_resposta (prefeitura_id,id,checklist_id,item_ordem,seq,situacao,respondido_por_usuario_id,em)
    SELECT 1,printf('r-%s-%s',i.x,n.x),'C',i.x,n.x,'pendente',${ATOR},${T}
    FROM n AS i CROSS JOIN n
    WHERE i.x>50 AND n.x<=50 ORDER BY i.x,n.x`);
  recusa(RESPOSTA + resposta({ item: 61 }), /Limite de 3000 alterações/);
  const iniciar = db.prepare(`INSERT INTO checklist (prefeitura_id,id,projeto_id,modelo_id,chave_nome,criado_por_usuario_id,criado_em)
    VALUES (1,?,'P','sug-dfd-v1','dfd',${ATOR},${T})`);
  const arquivar = db.prepare(`UPDATE checklist SET arquivado_em=${T},arquivado_por_usuario_id=${ATOR},motivo_arquivo='Teste' WHERE id=?`);
  for (let i = 1; i < 50; i++) { iniciar.run(`c-${i}`); arquivar.run(`c-${i}`); }
  recusa(CHECKLIST + checklist('limite'), /Limite de 50 checklists/);
  // A prefeitura pode guardar 2000 versões, incluindo os cinco modelos sugeridos e o modelo longo.
  const criar = db.prepare(`INSERT INTO checklist_modelo
    (prefeitura_id,id,nome,chave_nome,versao,criado_por_usuario_id,criado_em) VALUES (1,?,'Teste',?,1,${ATOR},${T})`);
  for (let i = 0; i < 1994; i++) criar.run(`m-${i}`, `m-${i}`);
  recusa(MODELO + modelo('cheio', 'cheio', 1), /Limite de 2000 modelos/);
});

test('0014: CHECKs de campos, limites de texto e vínculos compostos', (t) => {
  const { db, ok, recusa } = banco(t);
  const cadastrar = db.prepare(`INSERT INTO checklist_modelo
    (prefeitura_id,id,nome,chave_nome,versao,anterior_id,tipo_codigo,descricao,ativo,criado_por_usuario_id,criado_em)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
  const padrao = [1, 'checagem', 'Peça fictícia', 'checagem', 1, null, null, null, 0, 'teste', '2026-12-10T12:00:00Z'];
  for (const [coluna, invalido] of [
    [0, 999], [1, ' '], [1, 'x'.repeat(65)], [2, ' '], [2, 'x'.repeat(81)], [3, ' '], [3, 'x'.repeat(81)],
    [4, 0], [4, 1.5], [5, 'x'.repeat(65)], [6, 'tipo-ausente'], [7, 'x'.repeat(301)], [8, 2],
    [9, ' '], [9, 'x'.repeat(65)], [10, '2026-12-10T12:00:00'],
  ] as const) {
    const valores = padrao.slice();
    valores[coluna] = invalido;
    assert.throws(() => cadastrar.run(...valores), /CHECK|FOREIGN KEY|Conflito de versão/);
  }
  cadastrar.run(...padrao);
  for (const [texto, base, orientacao] of [
    [`printf('%0301d',0)`, 'NULL', 'NULL'], ["'Teste'", `printf('%0121d',0)`, 'NULL'],
    ["'Teste'", 'NULL', `printf('%0501d',0)`],
  ]) recusa(ITEM + `(1,'checagem',1,${texto},${base},${orientacao})`, /CHECK/);
  ok(ITEM + "(1,'checagem',1,printf('%0300d',0),printf('%0120d',0),printf('%0500d',0))");
  recusa(CHECKLIST + checklist('C').replace("'P'", "'ausente'"), /FOREIGN KEY/);
  recusa(CHECKLIST + checklist('C').replace(T, "'2026-12-10T12:00:00'"), /CHECK/);
  ok(CHECKLIST + checklist('C'));
  for (const [coluna, tamanho] of [['proc', 41], ['vol', 21], ['pag', 21], ['obs', 1001]] as const) {
    recusa(RESPOSTA + resposta({ proc: "'1'", [coluna]: `printf('%0${tamanho}d',0)` }), /CHECK/);
  }
  ok(RESPOSTA + resposta({ proc: "printf('%040d',0)", vol: "printf('%020d',0)", pag: "printf('%020d',0)", obs: "printf('%01000d',0)" }));
  recusa(`UPDATE checklist SET arquivado_em=${T},arquivado_por_usuario_id=${ATOR},motivo_arquivo=printf('%0301d',0) WHERE id='C'`, /CHECK/);
});
