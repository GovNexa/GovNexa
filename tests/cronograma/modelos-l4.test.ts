import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { gravarArea } from '../../src/lib/cronograma/areas.ts';
import { criarCronograma, type ContextoCronograma } from '../../src/lib/cronograma/edicao.ts';
import { lerFormularioEquipe } from '../../src/lib/cronograma/equipe-http.ts';
import { lerEquipe } from '../../src/lib/cronograma/equipe.ts';
import { gravarModelo, lerModelos } from '../../src/lib/cronograma/modelos.ts';
import { datasDoModelo, LIMITE_CORPO_MODELO, MAX_MODELOS_ATIVOS, MAX_TAREFAS_MODELO, MAX_VERSOES_MODELO, tarefasEmTexto } from '../../src/lib/cronograma/modelos-regras.ts';
import { repositorioD1ParaTestes } from '../../src/lib/repositorio/index.ts';
import { criarLimitadorMemoria } from '../../src/lib/seguranca/limite.ts';
import { pode } from '../../src/lib/usuarios/index.ts';
import type { Usuario } from '../../src/lib/usuarios/tipos.ts';
import { bancoTeste } from '../helpers/d1.ts';

const pref = 5208707;
const fora = 1100015;
const agora = '2026-12-10T12:00:00.000Z';
const usuario = (id: string, perfil: Usuario['perfil'], prefeitura_id = pref): Usuario => ({
  id, perfil, prefeitura_id, ativo: true, email: id + '@exemplo.invalid', nome: id, cargo: null, criado_em: '', atualizado_em: '',
});
const admin = usuario('admin-teste', 'admin');
const adminFora = usuario('admin-fora', 'admin', fora);
const gestor = usuario('gestor-teste', 'gestor');
const editor = usuario('editor-teste', 'editor');

async function montar(t: TestContext) {
  const { db, sqlite } = bancoTeste();
  const central = bancoTeste('central');
  t.after(() => { sqlite.close(); central.sqlite.close(); });
  const env = { DB_CENTRAL: central.db, [`DB_PREFEITURA_${pref}`]: db, [`DB_PREFEITURA_${fora}`]: db };
  central.sqlite.prepare('INSERT INTO prefeitura (id,codigo_ibge,nome,uf,binding_d1) VALUES (?,?,?,?,?)')
    .run(fora, fora, 'Teste externo', 'RO', 'DB_PREFEITURA_' + fora);
  for (const id of [pref, fora]) sqlite.prepare("INSERT INTO prefeitura (id,nome,uf) VALUES (?, 'Teste', 'GO')").run(id);
  for (const u of [admin, adminFora, gestor, editor]) {
    central.sqlite.prepare('INSERT INTO usuario (id,email,nome,perfil,prefeitura_id,ativo) VALUES (?,?,?,?,?,1)')
      .run(u.id, u.email, u.nome, u.perfil, u.prefeitura_id);
  }
  sqlite.prepare("INSERT INTO area_equipe (prefeitura_id,id,nome) VALUES (?,'a','Engenharia'), (?,'x','Área de fora')").run(pref, fora);
  for (const [id, codigo, tipo] of [['P-1', 1, 'REFORMA'], ['P-2', 2, 'OBRA CIVIL']] as const) {
    sqlite.prepare("INSERT INTO projeto (prefeitura_id, id, codigo_legado, nome, orgao, tipo) VALUES (?, ?, ?, 'Obra Teste', 'SMS', ?)").run(pref, id, codigo, tipo);
  }
  const equipe = async (u: Usuario) => (await lerEquipe(env, u))!;
  const contexto = (u: Usuario): ContextoCronograma => ({ usuario: u, repositorio: { ...repositorioD1ParaTestes(db, u.prefeitura_id), prefeituraId: u.prefeitura_id }, central: central.db });
  const salvar = async (u: Usuario, tarefas: string, extra: Record<string, string> = {}) => gravarModelo(
    await equipe(u), new URLSearchParams({ acao: 'salvar', tipo_obra: 'REFORMA', nome: 'Reforma padrão', tarefas, ...extra }), '2026-12-10');
  const idAtivo = async (u: Usuario = admin) => (await lerModelos(await equipe(u))).find((m) => m.ativo === 1)!.id;
  const contar = (tabela: string) => (sqlite.prepare(`SELECT count(*) AS n FROM ${tabela}`).get() as { n: number }).n;
  const criar = (u: Usuario, corpo: Record<string, unknown>) => criarCronograma(contexto(u), { projeto_id: 'P-1', ...corpo }, { agora });
  return { db, sqlite, central, equipe, contexto, salvar, idAtivo, contar, criar };
}

const TAREFAS = 'Projeto; Levantamento; 5; engenharia\nObra; Demolição; 0\nProjeto\tOrçamento\t3';

test('L4: só o administrador mantém modelos e a leitura é isolada por prefeitura', async (t) => {
  const f = await montar(t);
  assert.ok(pode('admin', 'gerir_modelos'));
  for (const p of ['gestor', 'editor', 'leitura'] as const) assert.equal(pode(p, 'gerir_modelos'), false);
  for (const u of [gestor, editor]) assert.equal((await f.salvar(u, TAREFAS)).status, 403);
  assert.equal(f.contar('modelo_cronograma'), 0);
  assert.equal((await f.salvar(admin, TAREFAS)).status, 200);
  const id = await f.idAtivo();
  assert.deepEqual((await lerModelos(await f.equipe(admin)))[0].tarefas.map((x) => [x.fase, x.nome, x.duracao_prevista, x.area_id]), [
    ['Projeto', 'Levantamento', 5, 'a'], ['Projeto', 'Orçamento', 3, null], ['Obra', 'Demolição', 0, null],
  ]);
  assert.equal((await lerModelos(await f.equipe(adminFora))).length, 0);
  assert.equal((await f.salvar(adminFora, TAREFAS.replace('engenharia', ''), { modelo: id })).status, 404);
  assert.equal((await gravarModelo(await f.equipe(adminFora), new URLSearchParams({ acao: 'desativar', modelo: id }))).status, 404);
  assert.equal((await f.salvar(admin, 'Fase; Tarefa; 1; Área de fora', { nome: 'Outro' })).status, 400);
  assert.deepEqual(await f.contexto(adminFora).repositorio.listarModelosCronograma!(), []);
  assert.equal((await f.contexto(admin).repositorio.listarModelosCronograma!())[0].tarefas, 3);
});

test('L4: formato, teto de 200 tarefas, nome repetido e versões ao editar', async (t) => {
  const f = await montar(t);
  const linhas = (n: number) => Array.from({ length: n }, (_, i) => `Fase; Tarefa ${i}; 1`).join('\n');
  for (const ruim of ['', 'Fase; Só duas', 'Fase; Tarefa; -1', 'Fase; Tarefa; 3651', '; Tarefa; 1', `Fase; ${'x'.repeat(121)}; 1`, linhas(MAX_TAREFAS_MODELO + 1)]) {
    assert.equal((await f.salvar(admin, ruim)).status, 400, ruim.slice(0, 40));
  }
  assert.equal((await f.salvar(admin, TAREFAS, { tipo_obra: 'PONTE' })).status, 400);
  assert.equal(f.contar('modelo_cronograma'), 0);
  assert.equal((await f.salvar(admin, linhas(MAX_TAREFAS_MODELO))).status, 200);
  assert.equal(f.contar('modelo_tarefa'), MAX_TAREFAS_MODELO);
  assert.equal((await f.salvar(admin, TAREFAS)).status, 409);
  const antigo = await f.idAtivo();
  assert.equal((await f.salvar(admin, TAREFAS, { modelo: antigo })).status, 200);
  const novo = await f.idAtivo();
  assert.notEqual(novo, antigo);
  assert.equal((await f.salvar(admin, TAREFAS, { modelo: antigo })).status, 409);
  assert.equal((await gravarModelo(await f.equipe(admin), new URLSearchParams({ acao: 'ativar', modelo: antigo }))).status, 409);
  assert.equal((await gravarModelo(await f.equipe(admin), new URLSearchParams({ acao: 'desativar', modelo: novo }))).status, 200);
  assert.deepEqual(await f.contexto(admin).repositorio.listarModelosCronograma!(), []);
});

test('L4: novo cronograma grava as tarefas do modelo, com datas, área e histórico', async (t) => {
  const f = await montar(t);
  assert.equal((await f.salvar(admin, TAREFAS)).status, 200);
  const modelo_id = await f.idAtivo();
  for (const data_inicio of [undefined, '', '2026-02-30', '1999-01-01']) {
    assert.equal((await f.criar(editor, { modelo_id, data_inicio }) as any).status, 400);
  }
  // Tarefas enviadas no corpo são ignoradas.
  const r = await f.criar(editor, { modelo_id, data_inicio: '2026-12-30', tarefas: [{ nome: 'Injetada' }] });
  assert.ok(r.ok, JSON.stringify(r));
  const linhas = f.sqlite.prepare('SELECT ordem, nome, unidade, area_id, responsavel_usuario_id, inicio_previsto, fim_previsto, duracao_prevista FROM etapa_cronograma WHERE cronograma_id = ? ORDER BY ordem').all(r.id) as any[];
  assert.deepEqual(linhas.map((x) => [x.ordem, x.nome, x.inicio_previsto, x.fim_previsto]), [
    [1, 'Levantamento', '2026-12-30', '2027-01-03'], [2, 'Orçamento', '2027-01-04', '2027-01-06'], [3, 'Demolição', '2027-01-07', '2027-01-07'],
  ]);
  assert.deepEqual([linhas[0].area_id, linhas[0].unidade, linhas[0].responsavel_usuario_id, linhas[1].area_id], ['a', 'Engenharia', null, null]);
  assert.equal(f.contar('troca_responsavel'), 1);
  const ev = f.sqlite.prepare("SELECT descricao FROM evento_projeto WHERE tipo = 'cronograma_criado'").get() as any;
  assert.match(ev.descricao, /modelo «Reforma padrão» \(3 tarefas\)/);
  const repetido = await f.criar(editor, { modelo_id, data_inicio: '2026-12-30' }) as any;
  assert.equal(repetido.status, 409);
  assert.equal(repetido.existente, r.id);
  assert.equal(f.contar('etapa_cronograma'), 3);
});

test('L4: modelo de outro tipo, desativado ou de outra prefeitura é recusado; sem modelo fica vazio', async (t) => {
  const f = await montar(t);
  assert.equal((await f.salvar(admin, TAREFAS)).status, 200);
  const modelo_id = await f.idAtivo();
  const inicio = { data_inicio: '2026-12-10' };
  assert.equal((await f.criar(editor, { projeto_id: 'P-2', modelo_id, ...inicio }) as any).status, 400);
  assert.equal((await f.criar(adminFora, { modelo_id, ...inicio, titulo: 'x' }) as any).status, 404);
  await gravarModelo(await f.equipe(admin), new URLSearchParams({ acao: 'desativar', modelo: modelo_id }));
  assert.equal((await f.criar(editor, { modelo_id, ...inicio }) as any).status, 404);
  assert.equal(f.contar('cronograma'), 0);
  assert.ok((await f.criar(editor, {})).ok);
  assert.equal(f.contar('etapa_cronograma'), 0);
});

test('L4: falha em uma tarefa desfaz o cronograma e a edição do modelo inteiros', async (t) => {
  const f = await montar(t);
  assert.equal((await f.salvar(admin, TAREFAS)).status, 200);
  const modelo_id = await f.idAtivo();
  f.sqlite.exec("CREATE TRIGGER falha_etapa BEFORE INSERT ON etapa_cronograma WHEN NEW.nome = 'Demolição' BEGIN SELECT RAISE(ABORT, 'falha de teste'); END");
  await assert.rejects(f.criar(editor, { modelo_id, data_inicio: '2026-12-10' }), /falha de teste/);
  for (const tabela of ['cronograma', 'etapa_cronograma', 'troca_responsavel', 'evento_projeto']) assert.equal(f.contar(tabela), 0, tabela);
  f.sqlite.exec("CREATE TRIGGER falha_modelo BEFORE INSERT ON modelo_tarefa WHEN NEW.nome = 'Quebra' BEGIN SELECT RAISE(ABORT, 'falha de teste'); END");
  await assert.rejects(f.salvar(admin, 'Fase; Quebra; 1', { modelo: modelo_id }), /falha de teste/);
  assert.equal(await f.idAtivo(), modelo_id);
  assert.equal(f.contar('modelo_cronograma'), 1);
});

test('L4: formulário dos modelos confere origem, permissão, formato, limite e tamanho nesta ordem', async () => {
  const site = 'https://exemplo.invalid';
  const pedido = (h: Record<string, string> = {}) => new Request(site + '/plataforma/modelos-cronograma/', {
    method: 'POST', body: 'a=1', headers: { origin: site, 'content-type': 'application/x-www-form-urlencoded', 'content-length': '3', ...h },
  });
  const ler = async (r: Request, permitido = true, limite = criarLimitadorMemoria({ limite: 100 })) =>
    lerFormularioEquipe(r, admin, async () => permitido, limite, LIMITE_CORPO_MODELO) as Promise<any>;
  assert.equal((await ler(pedido({ origin: 'https://outro.invalid' }))).status, 403);
  assert.equal((await ler(pedido({ 'content-type': 'text/plain' }), false)).status, 403);
  assert.equal((await ler(pedido({ 'content-type': 'text/plain' }))).status, 415);
  const zero = criarLimitadorMemoria({ limite: 1 });
  assert.ok((await ler(pedido(), true, zero)).campos);
  assert.equal((await ler(pedido({ 'content-length': '99999999' }), true, zero)).status, 429);
  assert.equal((await ler(pedido({ 'content-length': String(LIMITE_CORPO_MODELO + 1) }))).status, 413);
  assert.ok((await ler(pedido({ 'content-length': '20000' }))).campos);
});

test('L4: datas em dias corridos', () => {
  assert.deepEqual(datasDoModelo([{ duracao_prevista: 1 }, { duracao_prevista: null }, { duracao_prevista: 2 }], '2028-02-28').map((x) => [x.inicio_previsto, x.fim_previsto]), [
    ['2028-02-28', '2028-02-28'], [null, null], ['2028-02-29', '2028-03-01'],
  ]);
});

const acaoModelo = (acao: string, modelo: string) => new URLSearchParams({ acao, modelo });
const formulario = (nome: string, extra: Record<string, string> = {}) =>
  new URLSearchParams({ acao: 'salvar', tipo_obra: 'REFORMA', nome, tarefas: 'Fase; Tarefa; 1', ...extra });
type Montagem = Awaited<ReturnType<typeof montar>>;
/** Equipe em que outra gravação acontece entre a leitura do pedido e o lote dele. */
async function comCorrida(f: Montagem, concorrente: () => Promise<unknown>) {
  const e = await f.equipe(admin);
  const original = e.db;
  return { ...e, db: { prepare: (sql: string) => original.prepare(sql), batch: async (c: Parameters<typeof original.batch>[0]) => { await concorrente(); return original.batch(c); } } };
}
const semear = (f: Montagem, n: number, ativo: number, tipo = 'SERVIÇO') => {
  for (let i = 0; i < n; i++) f.sqlite.prepare('INSERT INTO modelo_cronograma (prefeitura_id,id,tipo_obra,nome,ativo) VALUES (?,?,?,?,?)').run(pref, `s${ativo}-${i}`, tipo, `Semente ${ativo} ${i}`, ativo);
};

test('L4: corrida no lote da edição, da criação e da reativação responde 409 sem gravar', async (t) => {
  const f = await montar(t);
  assert.equal((await f.salvar(admin, TAREFAS)).status, 200);
  const id = await f.idAtivo();
  const e1 = await comCorrida(f, async () => assert.equal((await f.salvar(admin, 'Fase; Outra; 1', { modelo: id })).status, 200));
  assert.equal((await gravarModelo(e1, formulario('Reforma padrão', { modelo: id }))).status, 409);
  assert.equal(f.contar('modelo_cronograma'), 2);
  assert.equal(f.contar('modelo_tarefa'), 4);
  const e2 = await comCorrida(f, async () => assert.equal((await f.salvar(admin, TAREFAS, { nome: 'Réforma  NOVA' })).status, 200));
  assert.equal((await gravarModelo(e2, formulario('reforma nova'))).status, 409);
  assert.equal(f.contar('modelo_cronograma'), 3);
  const novo = (await lerModelos(await f.equipe(admin))).find((m) => m.nome === 'Réforma  NOVA')!.id;
  await gravarModelo(await f.equipe(admin), acaoModelo('desativar', novo));
  const e3 = await comCorrida(f, async () => assert.equal((await f.salvar(admin, TAREFAS, { nome: 'Reforma nova' })).status, 200));
  assert.equal((await gravarModelo(e3, acaoModelo('ativar', novo))).status, 409);
  assert.equal((f.sqlite.prepare('SELECT ativo FROM modelo_cronograma WHERE id = ?').get(novo) as any).ativo, 0);
});

test('L4: só a versão desativada mais recente aparece e pode ser reativada', async (t) => {
  const f = await montar(t);
  assert.equal((await f.salvar(admin, TAREFAS)).status, 200);
  const v1 = await f.idAtivo();
  assert.equal((await f.salvar(admin, 'Fase; Dois; 1', { modelo: v1 })).status, 200);
  const v2 = await f.idAtivo();
  await gravarModelo(await f.equipe(admin), acaoModelo('desativar', v2));
  const lista = await lerModelos(await f.equipe(admin));
  assert.deepEqual(lista.map((m) => [m.id, m.ativo]), [[v2, 0]]);
  assert.equal((await gravarModelo(await f.equipe(admin), acaoModelo('ativar', v1))).status, 409);
  assert.equal((await gravarModelo(await f.equipe(admin), acaoModelo('ativar', v2))).status, 200);
});

test('L4: tetos de modelos ativos e de versões valem dentro do próprio comando', async (t) => {
  const f = await montar(t);
  semear(f, MAX_MODELOS_ATIVOS - 1, 1);
  // O 100º entra por outra pessoa entre a leitura e o lote.
  const e = await comCorrida(f, async () => f.sqlite.prepare("INSERT INTO modelo_cronograma (prefeitura_id,id,tipo_obra,nome) VALUES (?, 'centesimo', 'OBRA INFRA', 'Centésimo')").run(pref));
  assert.equal((await gravarModelo(e, formulario('Passa do teto'))).status, 409);
  assert.equal(f.contar('modelo_cronograma'), MAX_MODELOS_ATIVOS);
  assert.equal((await f.salvar(admin, TAREFAS)).status, 409);
});

test('L4: no máximo 2000 versões por prefeitura', async (t) => {
  const f = await montar(t);
  semear(f, MAX_VERSOES_MODELO - 1, 0);
  const e = await comCorrida(f, async () => semear(f, 1, 1));
  assert.equal((await gravarModelo(e, formulario('Passa do teto'))).status, 409);
  assert.equal(f.contar('modelo_cronograma'), MAX_VERSOES_MODELO);
  assert.equal((await f.salvar(admin, TAREFAS)).status, 409);
});

test('L4: admin rebaixado no central, gestor e leitura não gravam', async (t) => {
  const f = await montar(t);
  for (const perfil of ['gestor', 'leitura'] as const) {
    f.central.sqlite.prepare('UPDATE usuario SET perfil = ? WHERE id = ?').run(perfil, admin.id);
    // A sessão ainda diz "admin": vale o perfil atual do banco central.
    assert.equal((await f.salvar(admin, TAREFAS)).status, 403, perfil);
    assert.equal(pode(perfil, 'gerir_modelos'), false);
  }
  assert.equal(f.contar('modelo_cronograma'), 0);
});

test('L4: área inativa continua no texto e o salvar acusa; nome de área sem ";" nem tabulação', async (t) => {
  const f = await montar(t);
  assert.equal((await f.salvar(admin, TAREFAS)).status, 200);
  f.sqlite.prepare("UPDATE area_equipe SET ativa = 0 WHERE prefeitura_id = ? AND id = 'a'").run(pref);
  const e = await f.equipe(admin);
  const texto = tarefasEmTexto((await lerModelos(e))[0].tarefas, e.areas);
  assert.match(texto, /Levantamento; 5; Engenharia/);
  assert.equal((await f.salvar(admin, texto, { modelo: await f.idAtivo() })).status, 400);
  for (const nome of ['Obras; Vias', 'Obras\tVias']) {
    assert.equal(await gravarArea(e, new URLSearchParams({ acao: 'criar', nome })), 400);
    assert.equal(await gravarArea(e, new URLSearchParams({ acao: 'renomear', area: 'a', nome })), 400);
  }
});

test('L4: fim previsto depois de 2100 é recusado e nada é criado', async (t) => {
  const f = await montar(t);
  assert.equal((await f.salvar(admin, 'Fase; Longa; 3650')).status, 200);
  const r = await f.criar(editor, { modelo_id: await f.idAtivo(), data_inicio: '2100-12-01' }) as any;
  assert.equal(r.status, 400);
  assert.equal(f.contar('cronograma'), 0);
});
