import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { carregarExemplo } from '../helpers/carga.ts';

const PASTA = 'db/d1/prefeitura/';
const T = "'2026-11-23T12:00:00.000Z'";
const TROCA = 'INSERT INTO troca_responsavel (prefeitura_id,id,cronograma_id,tarefa_id,tipo,para_responsavel,desde,registrado_por,registrado_em';
const ENV = 'INSERT INTO tarefa_envolvido (prefeitura_id,id,cronograma_id,tarefa_id,nome,criado_por,criado_em) VALUES ';
const REC = 'INSERT INTO tarefa_recurso (prefeitura_id,id,cronograma_id,tarefa_id,tipo,descricao,criado_por,criado_em) VALUES ';
const DIA = "'2026-11-23'";
const LEVANTAMENTO = readFileSync(PASTA + 'checagens/0013-pre.sql', 'utf8');
const MIGRACAO = readFileSync(PASTA + '0013_tarefas_por_pessoa.sql', 'utf8');

function banco(t: TestContext, aplicar = true) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys = ON');
  for (const f of readdirSync(PASTA).filter((n) => n.endsWith('.sql') && n < '0013').sort()) {
    db.exec(readFileSync(PASTA + f, 'utf8'));
  }
  db.exec(`
    INSERT INTO prefeitura (id,nome,uf) VALUES (1,'Prefeitura de teste','GO'),(2,'Outra prefeitura de teste','GO');
    INSERT INTO projeto (prefeitura_id,id,nome) VALUES (1,'P','Obra de teste'),(1,'Q','Outra obra'),(2,'P','Obra de teste');
    INSERT INTO cronograma (prefeitura_id,id,projeto_id,editado_na_tela) VALUES (1,'C','P',1),(1,'L',NULL,0),(2,'C','P',0);
    INSERT INTO etapa_cronograma (prefeitura_id,id,cronograma_id,ordem,nome,responsavel,unidade) VALUES
      (1,'C#1','C',1,'Tarefa','Apoio de teste','Unidade fictícia'),(1,'C#2','C',2,'Tarefa exclusiva',NULL,NULL),
      (1,'L#1','L',1,'Sem obra',NULL,NULL),(2,'C#1','C',1,'Tarefa da outra prefeitura',NULL,NULL);
    ${TROCA}) VALUES (1,'troca-001','C','C#1','inicial','Apoio de teste',${DIA},'teste@exemplo.invalid',${T});
    ${ENV}(1,'E-000001','C','C#1','Apoio','teste@exemplo.invalid',${T});
    ${REC}(1,'R-000001','C','C#1','material','Item','teste@exemplo.invalid',${T});
  `);
  if (aplicar) db.exec(MIGRACAO);
  const recusa = (sql: string, erro: RegExp) => assert.throws(() => db.exec(sql), erro, sql);
  return { db, ok: (sql: string) => db.exec(sql), recusa };
}

test('0013: preserva as quatro tabelas e suas linhas, inclusive os dados antigos', (t) => {
  const { db } = banco(t, false);
  const tabelas = ['etapa_cronograma', 'troca_responsavel', 'tarefa_envolvido', 'tarefa_recurso'];
  const metadados = () => db.prepare(`SELECT name, rootpage FROM sqlite_schema
    WHERE type = 'table' AND name IN (${tabelas.map((n) => `'${n}'`).join(',')}) ORDER BY name`).all();
  const antes = tabelas.map((n) => {
    const colunas = db.prepare(`PRAGMA table_info(${n})`).all().map((c) => c.name).join(',');
    const consulta = db.prepare(`SELECT ${colunas} FROM ${n} ORDER BY prefeitura_id,id`);
    return { consulta, linhas: consulta.all() };
  });
  const [contagens, semObra, comObraSemEdicao] = LEVANTAMENTO.replace(/^--.*$/gm, '').split(';');
  const contagem = db.prepare(contagens!);
  const totais = contagem.all();
  assert.equal(totais.reduce((soma, linha) => soma + Number(linha.total), 0), 7);
  assert.deepEqual(Array.from(db.prepare(semObra!).all(), (r) => [r.prefeitura_id, r.tarefa_id]), [[1, 'L#1']]);
  assert.deepEqual(db.prepare(comObraSemEdicao!).all().map((r) => [r.prefeitura_id, r.total]), [[1, 0], [2, 1]]);
  db.exec('PRAGMA query_only = ON');
  db.exec(LEVANTAMENTO);
  db.exec('PRAGMA query_only = OFF');
  const objetos = () => db.prepare(`SELECT type, name, tbl_name, sql FROM sqlite_schema
    WHERE type IN ('trigger', 'index') AND tbl_name IN (${tabelas.map((n) => `'${n}'`).join(',')}) ORDER BY name`).all();
  const paginas = metadados();
  const esquemaAntes = objetos();
  db.exec(MIGRACAO);
  const nomesAntigos = new Set(esquemaAntes.map((r) => r.name));
  assert.deepEqual(objetos().filter((r) => nomesAntigos.has(r.name)), esquemaAntes);
  assert.deepEqual(metadados(), paginas);
  assert.deepEqual(contagem.all(), totais);
  for (const { consulta, linhas } of antes) assert.deepEqual(consulta.all(), linhas);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
});

test('0013: nome, fim real e troca por texto funcionam e os gatilhos antigos seguem ativos', (t) => {
  const { db, ok, recusa } = banco(t);
  ok(`UPDATE etapa_cronograma SET nome='Revisada',fim_real=${DIA} WHERE prefeitura_id=1 AND id='C#1';
    ${TROCA}) VALUES (1,'troca-002','L','L#1','troca','Unidade fictícia',${DIA},'teste@exemplo.invalid',${T});`);
  const tarefa = db.prepare("SELECT nome,fim_real,responsavel FROM etapa_cronograma WHERE prefeitura_id=1 AND id='C#1'").get()!;
  assert.deepEqual(Object.values(tarefa), ['Revisada', '2026-11-23', 'Apoio de teste']);
  assert.equal(db.prepare("SELECT para_responsavel FROM troca_responsavel WHERE id='troca-002'").get()!.para_responsavel, 'Unidade fictícia');
  recusa("UPDATE cronograma SET editado_na_tela=0 WHERE prefeitura_id=1 AND id='C'", /marca de edição/);
  recusa("DELETE FROM cronograma WHERE prefeitura_id=1 AND id='C'", /não se apaga/);
  recusa("UPDATE etapa_cronograma SET cronograma_id='L' WHERE prefeitura_id=1 AND id='C#1'", /não mudam/);
  recusa("DELETE FROM etapa_cronograma WHERE prefeitura_id=1 AND id='C#2'", /não se apaga/);
  recusa(`${TROCA}) VALUES (2,'troca-003','C','C#2','troca','Apoio',${DIA},'teste',${T})`, /não pertence/);
  recusa("UPDATE troca_responsavel SET motivo='alterado'", /Histórico imutável/);
  recusa('DELETE FROM troca_responsavel', /Histórico imutável/);
  recusa(`${ENV}(2,'E-000002','C','C#2','Apoio','teste',${T})`, /não pertence/);
  recusa(`${REC}(1,'R-000002','L','C#2','material','Item','teste',${T})`, /não pertence/);
  recusa('DELETE FROM tarefa_envolvido', /não se apaga/);
  recusa('DELETE FROM tarefa_recurso', /não se apaga/);
  ok(`UPDATE etapa_cronograma SET removida_em=${T},removida_por='teste' WHERE prefeitura_id=1 AND id='C#1'`);
  recusa("UPDATE etapa_cronograma SET removida_em=NULL WHERE prefeitura_id=1 AND id='C#1'", /removida não volta/);
  recusa("UPDATE tarefa_envolvido SET nome='Alterado'", /não pertence/);
  recusa("UPDATE tarefa_recurso SET descricao='Alterado'", /não pertence/);
});

function areas(ok: (sql: string) => void) {
  ok(`INSERT INTO area_equipe (prefeitura_id,id,nome,ativa) VALUES
    (1,'A','Área de teste',1),(1,'B','Outra área',1),(1,'I','Inativa',0),(2,'A','Área de teste',1),(2,'X','Exclusiva',1);
    INSERT INTO ligacao_nome (prefeitura_id,id,chave_nome,tipo,alvo_id,ligado_por,ligado_em)
    VALUES (1,'lg','apoio','pessoa','u','admin',${T}), (2,'lx','apoio','area','X','admin',${T});`);
}

test('0013: atribuições validam área, ligação, obra e tamanho dos IDs em INSERT e UPDATE', (t) => {
  const { ok, recusa } = banco(t);
  areas(ok);
  const etapa = 'INSERT INTO etapa_cronograma (prefeitura_id,id,cronograma_id,ordem,nome,area_id,ligacao_id,responsavel_usuario_id) VALUES ';
  const tarefa = "WHERE prefeitura_id=1 AND id='C#1'";
  for (const area of ['X', 'I', 'ausente']) {
    recusa(`${etapa}(1,'C#3','C',3,'Teste','${area}',NULL,NULL)`, /Área inválida/);
    recusa(`UPDATE etapa_cronograma SET area_id='${area}' ${tarefa}`, /Área inválida/);
  }
  for (const ligacao of ['lx', 'ausente']) {
    recusa(`${etapa}(1,'C#3','C',3,'Teste',NULL,'${ligacao}',NULL)`, /Ligação inválida/);
    recusa(`UPDATE etapa_cronograma SET ligacao_id='${ligacao}' ${tarefa}`, /Ligação inválida/);
  }
  recusa(`${etapa}(1,'L#3','L',3,'Teste',NULL,NULL,'u')`, /cronograma com obra/);
  recusa("UPDATE etapa_cronograma SET area_id='A' WHERE id='L#1'", /cronograma com obra/);
  for (const invalido of ["''", "'   '", "printf('%065d',0)"]) {
    recusa(`${etapa}(1,'C#3','C',3,'Teste',NULL,NULL,${invalido})`, /CHECK/);
    recusa(`UPDATE etapa_cronograma SET responsavel_usuario_id=${invalido} ${tarefa}`, /CHECK/);
    for (const coluna of ['de_usuario_id', 'para_usuario_id']) {
      recusa(`${TROCA},${coluna}) VALUES (1,'troca-003','C','C#1','troca','Apoio',${DIA},'teste',${T},${invalido})`, /CHECK/);
    }
  }
  recusa(`${TROCA},para_usuario_id) VALUES (1,'troca-003','L','L#1','troca','Apoio',${DIA},'teste',${T},'u')`, /cronograma com obra/);
  ok(`${etapa}(1,'C#3','C',3,'Teste','A','lg','u');
    UPDATE etapa_cronograma SET area_id='A',ligacao_id='lg',responsavel_usuario_id='u' ${tarefa};
    ${TROCA},de_usuario_id,para_usuario_id) VALUES (1,'troca-003','C','C#1','troca','Apoio',${DIA},'teste',${T},'u1','u');
    UPDATE ligacao_nome SET desfeito_em=${T},desfeito_por='admin' WHERE id='lg';`);
  recusa(`${etapa}(1,'C#4','C',4,'Teste',NULL,'lg',NULL)`, /Ligação inválida/);
  ok(`UPDATE area_equipe SET ativa=0 WHERE prefeitura_id=1 AND id='A';
    UPDATE etapa_cronograma SET ligacao_id='lg',area_id='A' ${tarefa};`);
  recusa("UPDATE etapa_cronograma SET area_id='A' WHERE id='C#2'", /Área inválida/);
  recusa("UPDATE etapa_cronograma SET ligacao_id='lg' WHERE id='C#2'", /Ligação inválida/);
  ok(`UPDATE etapa_cronograma SET nome='Ainda editável',fim_real=${DIA} ${tarefa};
    UPDATE etapa_cronograma SET ligacao_id=NULL,responsavel_usuario_id=NULL ${tarefa};`);
});

test('0013: áreas, membros e chefias validam prefeitura, vigência e preservam histórico', (t) => {
  const { ok, recusa } = banco(t);
  areas(ok);
  recusa("UPDATE area_equipe SET id='novo' WHERE prefeitura_id=1 AND id='A'", /não mudam/);
  recusa("DELETE FROM area_equipe WHERE id='I'", /não se apaga/);
  recusa("INSERT OR REPLACE INTO area_equipe (prefeitura_id,id,nome) VALUES (1,'A','Substituída')", /já existe/);
  for (const tabela of ['membro_area', 'chefia_area']) {
    const ins = `INSERT INTO ${tabela} (prefeitura_id,id,usuario_id,area_id,desde,definido_por,ate,encerrado_por) VALUES `;
    const trecho = `'u','A',${T},'admin',NULL,NULL`;
    ok(`${ins}(1,'v1',${trecho}),(2,'v1',${trecho})`);
    recusa(`${ins}(1,'v2','u2','X',${T},'admin',NULL,NULL)`, /área ativa da prefeitura/);
    recusa(`${ins}(1,'v2','u2','I',${T},'admin',NULL,NULL)`, /área ativa da prefeitura/);
    recusa(`${ins}(1,'v2','u2','A',${T},'admin',${T},'admin')`, /área ativa da prefeitura/);
    recusa(`${ins.replace('INSERT', 'INSERT OR REPLACE')}(1,'v2',${trecho})`, /já existe/);
    const onde = "WHERE prefeitura_id=1 AND id='v1'";
    recusa(`UPDATE ${tabela} SET ate=${T} ${onde}`, /encerrad/);
    recusa(`UPDATE ${tabela} SET prefeitura_id=2,ate=${T},encerrado_por='admin' ${onde}`, /encerrad/);
    recusa(`DELETE FROM ${tabela} ${onde}`, /não se apaga/);
    if (tabela === 'chefia_area') ok(`${ins}(1,'v3','u','B',${T},'admin',NULL,NULL)`);
    ok(`UPDATE ${tabela} SET ate=${T},encerrado_por='admin' ${onde}; ${ins}(1,'v2',${trecho})`);
    recusa(`UPDATE ${tabela} SET ate=NULL,encerrado_por=NULL ${onde}`, /encerrad/);
    recusa(`${ins.replace('INSERT', 'INSERT OR REPLACE')}(1,'v1','outro','B',${T},'admin',NULL,NULL)`, /já existe/);
    // Desabilita só a guarda anti-REPLACE para provar a restrição do índice.
    ok(`DROP TRIGGER ${tabela}_sem_substituicao`);
    const area = tabela === 'membro_area' ? 'B' : 'A';
    recusa(`${ins}(1,'v4','u','${area}',${T},'admin',NULL,NULL)`, /UNIQUE/);
  }
});

test('0013: ligações vigentes são únicas por tipo e prefeitura e só podem ser desfeitas', (t) => {
  const { ok, recusa } = banco(t);
  areas(ok);
  const ins = 'INSERT INTO ligacao_nome (prefeitura_id,id,chave_nome,tipo,alvo_id,ligado_por,ligado_em,desfeito_em,desfeito_por) VALUES ';
  ok(`${ins}(1,'la','apoio','area','A','admin',${T},NULL,NULL),(2,'lg','apoio','pessoa','u','admin',${T},NULL,NULL)`);
  recusa(`${ins}(1,'l2','outra','area','X','admin',${T},NULL,NULL)`, /área ativa/);
  recusa(`${ins}(1,'l2','outra','pessoa','u','admin',${T},${T},'admin')`, /vigente/);
  recusa(`${ins.replace('INSERT', 'INSERT OR REPLACE')}(1,'l2','apoio','pessoa','u','admin',${T},NULL,NULL)`, /já existe/);
  recusa(`UPDATE ligacao_nome SET alvo_id='outro',desfeito_em=${T},desfeito_por='admin' WHERE prefeitura_id=1 AND id='lg'`, /uma vez/);
  recusa("DELETE FROM ligacao_nome WHERE prefeitura_id=1 AND id='lg'", /não se apaga/);
  ok(`UPDATE ligacao_nome SET desfeito_em=${T},desfeito_por='admin' WHERE prefeitura_id=1 AND id='lg';
    ${ins}(1,'l2','apoio','pessoa','u','admin',${T},NULL,NULL)`);
  recusa("UPDATE ligacao_nome SET desfeito_em=NULL,desfeito_por=NULL WHERE prefeitura_id=1 AND id='lg'", /uma vez/);
  ok('DROP TRIGGER ligacao_nome_sem_substituicao');
  recusa(`${ins}(1,'l3','apoio','pessoa','u','admin',${T},NULL,NULL)`, /UNIQUE/);
});

const EVENTO = 'INSERT INTO tarefa_evento (prefeitura_id,id,cronograma_id,tarefa_id,tipo,autor_usuario_id,em,texto) VALUES ';
const UUID = "'00000000-0000-4000-8000-000000000001'";
const ANEXO = 'INSERT INTO tarefa_anexo (prefeitura_id,id,cronograma_id,tarefa_id,projeto_id,nome_original,chave_r2,tipo_mime,tamanho_bytes,sha256,enviado_por_usuario_id,tipo_codigo,removido_em,removido_por_usuario_id) VALUES ';

test('0013: eventos exigem tarefa ativa da obra e são imutáveis; tetos de 200 e 500 por tarefa e prefeitura', (t) => {
  const { db, ok, recusa } = banco(t);
  recusa(`${EVENTO}(2,${UUID},'C','C#2','comentario','u',${T},'Teste')`, /tarefa ativa/);
  recusa(`${EVENTO}(1,${UUID},'L','L#1','comentario','u',${T},'Teste')`, /tarefa ativa/);
  recusa(`${EVENTO}(1,${UUID},'L','C#1','comentario','u',${T},'Teste')`, /tarefa ativa/);
  recusa(`${EVENTO}(1,${UUID},'C','C#1','comentario','u',${T},printf('%02001d',0))`, /CHECK/);
  ok(`${EVENTO}(1,${UUID},'C','C#1','comentario','u',${T},printf('%02000d',0))`);
  recusa(`${EVENTO.replace('INSERT', 'INSERT OR REPLACE')}(1,${UUID},'C','C#1','iniciada','u',${T},NULL)`, /já existe/);
  recusa("UPDATE tarefa_evento SET texto='Outro'", /imutável/);
  recusa('DELETE FROM tarefa_evento', /imutável/);
  const inserir = db.prepare(`${EVENTO}(?,printf('00000000-0000-4000-8000-%012d',?),'C','C#1',?,'u',${T},NULL)`);
  for (let i = 2; i <= 200; i++) inserir.run(1, i, 'comentario');
  assert.throws(() => inserir.run(1, 201, 'comentario'), /Limite de comentários/);
  for (let i = 201; i <= 500; i++) inserir.run(1, i, 'iniciada');
  assert.throws(() => inserir.run(1, 501, 'iniciada'), /Limite de eventos/);
  ok("UPDATE cronograma SET editado_na_tela=1 WHERE prefeitura_id=2 AND id='C'");
  inserir.run(2, 1, 'comentario');
  ok(`UPDATE etapa_cronograma SET removida_em=${T},removida_por='teste' WHERE id='C#2'`);
  recusa(`${EVENTO}(1,'evt','C','C#2','iniciada','u',${T},NULL)`, /tarefa ativa/);
});

test('0013: anexos respeitam obra, prefeitura, tipo, chave R2, remoção lógica e 30 ativos', (t) => {
  const { db, ok, recusa } = banco(t);
  const linha = (pref: number, tarefa = "'C#1'", projeto = "'P'", cronograma = "'C'",
    chave = `'tarefas-anexo/${pref}/' || ${UUID}`, tamanho = 1, tipo = 'NULL', remocao = 'NULL,NULL') =>
    `(${pref},${UUID},${cronograma},${tarefa},${projeto},'teste.pdf',${chave},'application/pdf',${tamanho},printf('%064d',0),'u',${tipo},${remocao})`;
  recusa(ANEXO + linha(1, "'C#1'", "'Q'"), /obra informada/);
  recusa(ANEXO + linha(2, "'C#2'"), /obra informada/);
  recusa(ANEXO + linha(1, "'L#1'", "'P'", "'L'"), /obra informada/);
  recusa(ANEXO + linha(1, "'C#1'", "'P'", "'C'", "'tarefas-anexo/2/' || " + UUID), /CHECK/);
  recusa(ANEXO + linha(1, "'C#1'", "'P'", "'C'", undefined, 26214401), /CHECK/);
  recusa(ANEXO + linha(1, "'C#1'", "'P'", "'C'", undefined, 1, "'mapa_riscos'"), /Tipo de documento inválido/);
  recusa(ANEXO + linha(1, "'C#1'", "'P'", "'C'", undefined, 1, 'NULL', `${T},'admin'`), /exige anexo ativo/);
  ok(ANEXO + linha(1, "'C#1'", "'P'", "'C'", undefined, 26214400, "'dfd'"));
  recusa(ANEXO.replace('INSERT', 'INSERT OR REPLACE') + linha(1), /já existe/);
  recusa("UPDATE tarefa_anexo SET projeto_id='Q'", /removido uma vez/);
  recusa('DELETE FROM tarefa_anexo', /não se apaga/);
  const inserir = db.prepare(`${ANEXO}(?,?,'C','C#1','P','teste.pdf',?,'application/pdf',1,printf('%064d',?),'u',NULL,NULL,NULL)`);
  const anexo = (pref: number, i: number, hash = i) => {
    const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    inserir.run(pref, id, `tarefas-anexo/${pref}/${id}`, hash);
  };
  // O índice parcial também protege a inclusão direta de conteúdo duplicado.
  ok('DROP TRIGGER tarefa_anexo_sem_substituicao');
  assert.throws(() => anexo(1, 2, 0), /UNIQUE/);
  for (let i = 2; i <= 30; i++) anexo(1, i);
  assert.throws(() => anexo(1, 31), /limite de anexos/);
  ok("UPDATE cronograma SET editado_na_tela=1 WHERE prefeitura_id=2 AND id='C'");
  anexo(2, 1, 0);
  const onde = `WHERE prefeitura_id=1 AND id=${UUID}`;
  ok(`UPDATE tarefa_anexo SET removido_em=${T},removido_por_usuario_id='admin' ${onde}`);
  recusa(`UPDATE tarefa_anexo SET removido_em=NULL,removido_por_usuario_id=NULL ${onde}`, /removido uma vez/);
  anexo(1, 31, 0);
  const remover = db.prepare(`UPDATE tarefa_anexo SET removido_em=${T},removido_por_usuario_id='admin'
    WHERE prefeitura_id=1 AND removido_em IS NULL`);
  remover.run();
  for (let i = 32; i <= 300; i++) {
    anexo(1, i);
    remover.run();
  }
  assert.equal(db.prepare('SELECT count(*) AS n FROM tarefa_anexo WHERE prefeitura_id=1').get()!.n, 300);
  assert.throws(() => anexo(1, 301), /Limite total de anexos/);
  anexo(2, 301);
});

test('0013: modelos e tarefas de modelo ficam na prefeitura e preservam sua identidade', (t) => {
  const { ok, recusa } = banco(t);
  areas(ok);
  ok("INSERT INTO modelo_cronograma (prefeitura_id,id,tipo_obra,nome) VALUES (1,'M','obra','Teste'),(2,'M','obra','Teste')");
  const ins = 'INSERT INTO modelo_tarefa (prefeitura_id,modelo_id,ordem,nome,area_id) VALUES ';
  ok(ins + "(1,'M',1,'Teste','A'),(2,'M',1,'Teste','X')");
  recusa(ins + "(1,'M',2,'Teste','X')", /FOREIGN KEY/);
  recusa(ins + "(1,'ausente',1,'Teste','A')", /FOREIGN KEY/);
  recusa('DELETE FROM modelo_cronograma', /não se apaga/);
  recusa('DELETE FROM modelo_tarefa', /não se apaga/);
  recusa("UPDATE modelo_cronograma SET id='novo' WHERE prefeitura_id=1", /não mudam/);
  recusa('UPDATE modelo_tarefa SET ordem=2 WHERE prefeitura_id=1', /não mudam/);
  recusa("INSERT OR REPLACE INTO modelo_cronograma (prefeitura_id,id,tipo_obra,nome) VALUES (1,'M','obra','Outro')", /já existe/);
  recusa(ins.replace('INSERT', 'INSERT OR REPLACE') + "(1,'M',1,'Outra','A')", /já existe/);
  ok('UPDATE modelo_cronograma SET ativo=0 WHERE prefeitura_id=1');
});

test('0013: avisos deduplicam por prefeitura, exigem alvo válido e só expiram depois de 90 dias', (t) => {
  const { db, ok, recusa } = banco(t);
  const ins = 'INSERT INTO aviso_email (prefeitura_id,id,usuario_id,tipo,tarefa_id,projeto_id,chave_unica,criado_em) VALUES ';
  const agora = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
  const linha = (p: number, id: string, tarefa = 'NULL', projeto = 'NULL', tipo = 'resumo', criado = agora) =>
    `(${p},'${id}','u','${tipo}',${tarefa},${projeto},'u-${tipo}-alvo-dia',${criado})`;
  ok(ins + [linha(1, 'aviso'), linha(2, 'aviso'), linha(1, 'expirado', 'NULL', "'P'", 'macroetapa', "strftime('%Y-%m-%dT%H:%M:%fZ','now','-91 days')")].join(','));
  const avisos = () => db.prepare('SELECT * FROM aviso_email ORDER BY prefeitura_id,id').all();
  const antes = avisos();
  ok(ins + linha(1, 'duplicado'));
  ok(ins.replace('INSERT', 'INSERT OR REPLACE') + linha(1, 'duplicado'));
  ok(ins + linha(1, 'aviso', "'L#1'", 'NULL', 'nova'));
  assert.deepEqual(avisos(), antes);
  recusa(ins + linha(2, 'novo', "'C#2'", 'NULL', 'nova'), /tarefa ativa/);
  recusa(ins + linha(1, 'novo', "'L#1'", 'NULL', 'nova'), /tarefa ativa/);
  recusa(ins + linha(1, 'novo', "'C#1'", "'Q'", 'nova'), /tarefa ativa/);
  recusa(ins + linha(2, 'novo', 'NULL', "'Q'", 'macroetapa'), /FOREIGN KEY/);
  ok(`BEGIN;
    ${ins}${linha(1, 'duplicado')},${linha(1, 'outro', "'C#1'", "'P'", 'nova')};
    UPDATE aviso_email SET tentativas=1 WHERE id='outro';
    COMMIT;`);
  assert.equal(db.prepare("SELECT tentativas FROM aviso_email WHERE id='outro'").get()!.tentativas, 1);
  recusa("UPDATE aviso_email SET criado_em='2020-01-01' WHERE id='aviso'", /não mudam/);
  recusa("UPDATE aviso_email SET estado='simulado' WHERE id='aviso'", /CHECK/);
  recusa('DELETE FROM aviso_email WHERE id=\'aviso\'', /depois de 90 dias/);
  ok(`UPDATE aviso_email SET estado='simulado',processado_em=${agora},tentativas=1 WHERE prefeitura_id=1 AND id='aviso';
    DELETE FROM aviso_email WHERE id='expirado';`);
  for (const [id, estado] of [['aviso', 'enviado'], ['outro', 'descartado']]) {
    ok(`UPDATE aviso_email SET estado='${estado}',processado_em=${agora} WHERE prefeitura_id=1 AND id='${id}';
      UPDATE aviso_email SET estado=estado WHERE prefeitura_id=1 AND id='${id}';`);
    recusa(`UPDATE aviso_email SET estado='falhou' WHERE prefeitura_id=1 AND id='${id}'`, /Estado final/);
  }
  ok('DROP TRIGGER aviso_email_sem_substituicao');
  recusa(ins + linha(1, 'duplicado'), /UNIQUE/);
});

test('0013: cronograma com obra exige marca antes de atribuir, registrar ações ou avisar', (t) => {
  const { ok, recusa } = banco(t);
  areas(ok);
  const etapa = "INSERT INTO etapa_cronograma (prefeitura_id,id,cronograma_id,ordem,nome,responsavel_usuario_id) VALUES (2,'C#3','C',3,'Teste','u')";
  const atribuir = "UPDATE etapa_cronograma SET area_id='A',ligacao_id='lx',responsavel_usuario_id='u' WHERE prefeitura_id=2 AND id='C#1'";
  const troca = `${TROCA},para_usuario_id) VALUES (2,'troca-edicao','C','C#1','troca','Apoio',${DIA},'teste',${T},'u')`;
  const evento = `${EVENTO}(2,'evento','C','C#1','iniciada','u',${T},NULL)`;
  const anexo = `${ANEXO}(2,'anexo','C','C#1','P','teste.pdf','tarefas-anexo/2/anexo','application/pdf',1,printf('%064d',0),'u',NULL,NULL,NULL)`;
  const aviso = `INSERT INTO aviso_email (prefeitura_id,id,usuario_id,tipo,tarefa_id,chave_unica,criado_em)
    VALUES (2,'aviso','u','nova','C#1','chave',${T})`;
  for (const sql of [etapa, atribuir, troca]) recusa(sql, /editado na tela/);
  for (const sql of [evento, anexo, aviso]) recusa(sql, /tarefa ativa/);
  ok(`BEGIN;
    UPDATE cronograma SET editado_na_tela=1 WHERE prefeitura_id=2 AND id='C';
    ${[etapa, atribuir, troca, evento, anexo, aviso].join(';\n    ')};
    COMMIT;`);
});

test('0013: REPLACE recusa a mesma chave de tarefa editada, removida ou atribuída', (t) => {
  const { db, ok, recusa } = banco(t);
  const substituir = (prefeitura: number, ordem = 1) =>
    `INSERT OR REPLACE INTO etapa_cronograma (prefeitura_id,id,cronograma_id,ordem,nome)
      VALUES (${prefeitura},'C#${ordem}','C',${ordem},'Substituída')`;
  const tarefas = () => db.prepare('SELECT * FROM etapa_cronograma ORDER BY prefeitura_id,id').all();
  const antes = tarefas();
  recusa(substituir(1), /Tarefa protegida/);
  assert.deepEqual(tarefas(), antes);
  ok(substituir(2));
  ok(`UPDATE etapa_cronograma SET removida_em=${T},removida_por='teste' WHERE prefeitura_id=2 AND id='C#1'`);
  recusa(substituir(2), /Tarefa protegida/);

  // Simula uma atribuição sem a marca para isolar essa condição da guarda.
  ok(`DROP TRIGGER etapa_cronograma_atribuicao_upd;
    ${substituir(2, 2)};
    UPDATE etapa_cronograma SET responsavel_usuario_id='u' WHERE prefeitura_id=2 AND id='C#2'`);
  recusa(substituir(2, 2), /Tarefa protegida/);
});

test('0013: SQL real da carga atualiza tarefa de planilha e preserva tarefa editada na tela', (t) => {
  const { db } = banco(t);
  // A carga de exemplo usa o esquema atual.
  for (const f of readdirSync(PASTA).filter((n) => n.endsWith('.sql') && n >= '0014').sort()) {
    db.exec(readFileSync(PASTA + f, 'utf8'));
  }
  const sql = carregarExemplo(db);
  const tarefa = db.prepare(`SELECT t.prefeitura_id,t.id,t.cronograma_id,t.nome
    FROM etapa_cronograma t JOIN cronograma c ON c.prefeitura_id=t.prefeitura_id AND c.id=t.cronograma_id
    WHERE c.editado_na_tela=0 AND c.projeto_id IS NOT NULL AND t.prefeitura_id NOT IN (1,2)
    ORDER BY t.prefeitura_id,t.id LIMIT 1`).get()!;
  const ler = db.prepare('SELECT nome,responsavel_usuario_id FROM etapa_cronograma WHERE prefeitura_id=? AND id=?');
  const renomear = db.prepare('UPDATE etapa_cronograma SET nome=? WHERE prefeitura_id=? AND id=?');
  renomear.run('Alteração de teste na planilha', tarefa.prefeitura_id, tarefa.id);
  db.exec(sql);
  assert.equal(ler.get(tarefa.prefeitura_id, tarefa.id)!.nome, tarefa.nome);
  db.prepare('UPDATE cronograma SET editado_na_tela=1 WHERE prefeitura_id=? AND id=?')
    .run(tarefa.prefeitura_id, tarefa.cronograma_id);
  renomear.run('Alteração de teste na tela', tarefa.prefeitura_id, tarefa.id);
  db.prepare('UPDATE etapa_cronograma SET responsavel_usuario_id=? WHERE prefeitura_id=? AND id=?')
    .run('u-teste', tarefa.prefeitura_id, tarefa.id);
  db.exec(sql);
  assert.deepEqual(Object.values(ler.get(tarefa.prefeitura_id, tarefa.id)!), ['Alteração de teste na tela', 'u-teste']);
});

test('0013: datas usam ISO UTC e fim de vigência não antecede o início', (t) => {
  const { ok, recusa } = banco(t);
  areas(ok);
  const semZ = "'2026-11-23T12:00:00'";
  const anterior = "'2026-11-23T11:59:59Z'";
  for (const tabela of ['membro_area', 'chefia_area']) {
    const inicio = `INSERT INTO ${tabela} (prefeitura_id,id,usuario_id,area_id,desde,definido_por) VALUES (1,'v','u','A',DATA,'admin')`;
    recusa(inicio.replace('DATA', semZ), /CHECK/);
    ok(inicio.replace('DATA', T));
    const fim = `UPDATE ${tabela} SET ate=DATA,encerrado_por='admin' WHERE id='v'`;
    for (const data of [semZ, anterior]) recusa(fim.replace('DATA', data), /CHECK/);
    ok(fim.replace('DATA', T));
  }
  recusa(`INSERT INTO ligacao_nome (prefeitura_id,id,chave_nome,tipo,alvo_id,ligado_por,ligado_em)
    VALUES (1,'nova','nova','pessoa','u','admin',${semZ})`, /CHECK/);
  recusa(`UPDATE ligacao_nome SET desfeito_em=${semZ},desfeito_por='admin' WHERE id='lg'`, /CHECK/);
  recusa(`${EVENTO}(1,'e','C','C#1','iniciada','u',${semZ},NULL)`, /CHECK/);
  const aviso = `INSERT INTO aviso_email (prefeitura_id,id,usuario_id,tipo,chave_unica,criado_em)
    VALUES (1,'a','u','resumo','a',DATA)`;
  recusa(aviso.replace('DATA', semZ), /CHECK/);
  ok(aviso.replace('DATA', T));
  for (const data of [semZ, anterior]) {
    recusa(`UPDATE aviso_email SET estado='simulado',processado_em=${data} WHERE id='a'`, /CHECK/);
  }
});

test('0013: limites de tamanho aceitam o máximo e recusam valores acima dele', (t) => {
  const { ok, recusa } = banco(t);
  const casos: [number, string][] = [
    [64, "INSERT INTO area_equipe (prefeitura_id,id,nome) VALUES (1,VALOR,'Área')"],
    [120, "INSERT INTO area_equipe (prefeitura_id,id,nome) VALUES (1,'limite',VALOR)"],
    [120, `INSERT INTO ligacao_nome (prefeitura_id,id,chave_nome,tipo,alvo_id,ligado_por,ligado_em)
      VALUES (1,'limite',VALOR,'pessoa','u','admin',${T})`],
    [120, "INSERT INTO modelo_cronograma (prefeitura_id,id,tipo_obra,nome) VALUES (1,'M',VALOR,'Modelo')"],
    [120, "INSERT INTO modelo_tarefa (prefeitura_id,modelo_id,ordem,fase,nome) VALUES (1,'M',1,VALOR,'Tarefa')"],
    [255, `${ANEXO}(1,'nome','C','C#1','P',VALOR,'tarefas-anexo/1/nome','application/pdf',1,printf('%064d',1),'u',NULL,NULL,NULL)`],
    [100, `${ANEXO}(1,'mime','C','C#1','P','teste.pdf','tarefas-anexo/1/mime',VALOR,1,printf('%064d',2),'u',NULL,NULL,NULL)`],
  ];
  for (const [maximo, sql] of casos) {
    recusa(sql.replace('VALOR', `printf('%0${maximo + 1}d',0)`), /CHECK/);
    ok(sql.replace('VALOR', `printf('%0${maximo}d',0)`));
  }
});

test('0013: índices parciais cobrem chefias vigentes, tarefas ativas e avisos pendentes', (t) => {
  const { db } = banco(t);
  const indice = db.prepare("SELECT sql FROM sqlite_schema WHERE type='index' AND name=?");
  for (const [nome, definicao] of [
    ['chefia_area_usuario_vigente_idx', 'chefia_area(prefeitura_id, usuario_id) WHERE ate IS NULL'],
    ['etapa_cronograma_area_ativa_idx', 'etapa_cronograma(prefeitura_id, area_id) WHERE removida_em IS NULL'],
    ['aviso_email_pendente_idx', "aviso_email(prefeitura_id, estado) WHERE estado = 'pendente'"],
  ]) {
    assert.ok(String(indice.get(nome)!.sql).endsWith(definicao));
  }
});

test('0013: aceita o maior código de tarefa que o editor aceita (87 caracteres)', (t) => {
  const { ok } = banco(t);
  const longo = `C-${'x'.repeat(80)}#9999`;
  ok(`UPDATE cronograma SET editado_na_tela=1 WHERE prefeitura_id=2 AND id='C';
    INSERT INTO etapa_cronograma (prefeitura_id,id,cronograma_id,ordem,nome) VALUES (2,'${longo}','C',9,'Teste');
    ${EVENTO}(2,'evento-longo','C','${longo}','iniciada','u',${T},NULL);`);
});
