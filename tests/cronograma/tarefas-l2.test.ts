import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { contextoTarefa, gravarAcaoTarefa, type ContextoTarefa } from '../../src/lib/cronograma/tarefa-acoes.ts';
import { baixarAnexoTarefa, enviarAnexoTarefa, removerAnexoTarefa } from '../../src/lib/cronograma/tarefa-anexos.ts';
import { atenderAcaoTarefa, atenderAnexoTarefa } from '../../src/lib/cronograma/tarefa-http.ts';
import { minhasTarefas } from '../../src/lib/cronograma/minhas-tarefas.ts';
import { csvPainelChefia } from '../../src/lib/cronograma/painel-chefia.ts';
import { painelDoPedido, registrarCsv } from '../../src/lib/cronograma/painel-pessoas.ts';
import { lerEquipe } from '../../src/lib/cronograma/equipe.ts';
import { gravarCronograma } from '../../src/lib/cronograma/edicao.ts';
import { LIMITE_BYTES } from '../../src/lib/documentos/regras.ts';
import { enviarDocumento, type BucketR2 } from '../../src/lib/documentos/servico.ts';
import { repositorioD1ParaTestes } from '../../src/lib/repositorio/index.ts';
import { criarLimitadorMemoria } from '../../src/lib/seguranca/limite.ts';
import type { Usuario } from '../../src/lib/usuarios/tipos.ts';
import { bancoTeste } from '../helpers/d1.ts';

const pref = 5208707;
const fora = 1100015;
const agora = new Date('2026-12-10T12:00:00.000Z');
const hoje = '2026-12-10';
const origem = 'https://exemplo.invalid';
const usuario = (id: string, perfil: Usuario['perfil'], prefeitura_id = pref): Usuario => ({
  id, perfil, prefeitura_id, ativo: true, email: id + '@exemplo.invalid', nome: id, cargo: null, criado_em: '', atualizado_em: '',
});
const admin = usuario('admin-teste', 'admin');
const gestor = usuario('gestor-teste', 'gestor');
const leitura = usuario('leitura-teste', 'leitura');
const editor = usuario('editor-teste', 'editor');
const externo = usuario('externo-teste', 'editor', fora);
const pdf = (nome = 'prova.pdf', sufixo = 'teste') => new File(['%PDF-' + sufixo], nome);

async function montar(t: TestContext) {
  const { db, sqlite } = bancoTeste();
  const central = bancoTeste('central');
  t.after(() => { sqlite.close(); central.sqlite.close(); });
  const env = { DB_CENTRAL: central.db, [`DB_PREFEITURA_${pref}`]: db, [`DB_PREFEITURA_${fora}`]: db };
  central.sqlite.prepare('INSERT INTO prefeitura (id,codigo_ibge,nome,uf,binding_d1) VALUES (?,?,?,?,?)')
    .run(fora, fora, 'Teste externo', 'RO', 'DB_PREFEITURA_' + fora);
  for (const id of [pref, fora]) sqlite.prepare("INSERT INTO prefeitura (id,nome,uf) VALUES (?, 'Teste', 'GO')").run(id);
  for (const u of [admin, gestor, leitura, editor, externo]) {
    central.sqlite.prepare('INSERT INTO usuario (id,email,nome,perfil,prefeitura_id,ativo) VALUES (?,?,?,?,?,1)')
      .run(u.id, u.email, u.nome, u.perfil, u.prefeitura_id);
  }
  sqlite.prepare("INSERT INTO area_equipe (prefeitura_id,id,nome) VALUES (?,'a','Área A'), (?,'b','Área B')").run(pref, pref);
  for (const [u, area] of [[leitura.id, 'a'], [editor.id, 'b']]) {
    sqlite.prepare('INSERT INTO membro_area(prefeitura_id,id,usuario_id,area_id,desde,definido_por) VALUES (?,?,?,?,?,?)')
      .run(pref, u, u, area, agora.toISOString(), admin.id);
  }
  const repo = { ...repositorioD1ParaTestes(db, pref), prefeituraId: pref };
  const p = await repo.criarProjeto({ nome: 'Obra fictícia', orgao: 'Unidade teste' }, admin.email);
  assert.ok(p.ok);
  const projeto = p.projeto.id;
  const c = await repo.criarCronograma!({ projeto_id: projeto, titulo: 'Teste' }, { autor: admin.email, agora: agora.toISOString() });
  assert.ok(c.ok);
  let revisao = 0;
  const incluir = async (u: Usuario, fim_previsto: string) => {
    const r = await gravarCronograma({ usuario: admin, repositorio: repo, central: central.db }, c.id, {
      acao: 'incluir_tarefa', revisao, para_usuario_id: u.id, tarefa: { nome: 'Tarefa fictícia', fase: 'Fase teste', fim_previsto },
    }, { agora: agora.toISOString(), hoje });
    assert.ok(r.ok && r.tarefa_id, JSON.stringify(r));
    revisao = r.revisao;
    return r.tarefa_id;
  };
  const a = await incluir(leitura, hoje);
  const b = await incluir(editor, '2026-12-09');
  const objetos = new Map<string, Blob>();
  const bucket: BucketR2 = {
    async put(chave, arquivo) { assert.ok(arquivo instanceof Blob); objetos.set(chave, arquivo); },
    async get(chave) { const f = objetos.get(chave); return f ? { size: f.size, body: f.stream() } : null; },
    async delete(chave) { objetos.delete(chave); },
  };
  const contexto = async (u: Usuario) => {
    const c = await contextoTarefa(env, u, true);
    assert.ok(c);
    return c;
  };
  return { db, sqlite, central, env, contexto, projeto, cronograma: c.id, a, b, bucket, objetos, repo };
}

test('L3 calcula prazos e dias pelo histórico e aplica o mesmo escopo à tela e ao CSV', async (t) => {
  const f = await montar(t);
  const painel = async (u: Usuario, filtros = '') => {
    const r = await painelDoPedido(f.env, u, f.repo, hoje, new URLSearchParams(filtros));
    assert.ok(r);
    return r.painel;
  };
  f.sqlite.prepare(`INSERT INTO chefia_area (prefeitura_id,id,usuario_id,area_id,desde,definido_por)
    VALUES (?, 'chefia-teste', ?, 'a', ?, ?)`).run(pref, gestor.id, agora.toISOString(), admin.id);
  assert.ok((await gravarAcaoTarefa(await f.contexto(leitura), {
    acao: 'concluir', revisao: 2, tarefa_id: f.a, data: hoje,
  }, agora)).ok);
  f.sqlite.prepare("UPDATE etapa_cronograma SET fim_previsto = '2026-12-09' WHERE prefeitura_id = ? AND id = ?").run(pref, f.a);
  const evento = f.sqlite.prepare(`INSERT INTO tarefa_evento
    (prefeitura_id,id,cronograma_id,tarefa_id,tipo,texto,autor_usuario_id,em) VALUES (?,?,?,?,?,?,?,?)`);
  evento.run(pref, 'estado-teste', f.cronograma, f.b, 'iniciada', null, editor.id, '2026-12-06T12:00:00.000Z');
  const texto = '<script>comentário fictício</script>';
  evento.run(pref, 'comentario-teste', f.cronograma, f.b, 'comentario', texto, editor.id, agora.toISOString());
  f.sqlite.prepare(`INSERT INTO troca_responsavel
    (prefeitura_id,id,cronograma_id,tarefa_id,tipo,para_unidade,desde,registrado_por,registrado_em)
    VALUES (?,'troca-teste',?,?,'troca','Área B','2026-12-07',?,'2026-12-08T01:00:00.000Z')`)
    .run(pref, f.cronograma, f.b, admin.id);
  const recurso = f.sqlite.prepare(`INSERT INTO tarefa_recurso
    (prefeitura_id,id,cronograma_id,tarefa_id,tipo,descricao,valor_estimado_centavos,valor_utilizado_centavos,criado_por,criado_em)
    VALUES (?,?,?,?,'financeiro','Teste',?,?,?,?)`);
  for (const [id, estimado, utilizado] of [
    ['R-00000000-0000-4000-8000-000000000000', 1234, 800],
    ['R-00000000-0000-4000-8000-000000000001', 6, 4],
    ['R-00000000-0000-4000-8000-000000000002', 900, 900],
  ] as const) recurso.run(pref, id, f.cronograma, f.b, estimado, utilizado, admin.id, agora.toISOString());
  f.sqlite.prepare(`UPDATE tarefa_recurso SET removido_em = ?, removido_por = ?
    WHERE prefeitura_id = ? AND id = 'R-00000000-0000-4000-8000-000000000002'`).run(agora.toISOString(), admin.id, pref);

  const doAdmin = await painel(admin, 'metrica=atrasadas');
  assert.equal(doAdmin.areas[0].totais.noPrazo, 1);
  assert.deepEqual(doAdmin.areas[1].totais, { abertas: 1, atrasadas: 1, noPrazo: 0, foraDoPrazo: 0, semRegistro: 0, dias: 3,
    emAndamento: 0, aIniciar: 1, maos: 0, atencao: 0, urgente: 0 });
  assert.equal(doAdmin.lista[0].comentario, texto);
  assert.equal(doAdmin.lista[0].estimado, 1240);
  assert.equal(doAdmin.lista[0].utilizado, 804);
  assert.match(csvPainelChefia(doAdmin), /"12,40";"8,04"/);
  assert.deepEqual((await painel(gestor)).areas.map((a) => a.nome), ['Área A']);
  assert.equal((await painel(gestor, 'pessoa=id:editor-teste')).lista.length, 0);

  const daLeitura = await painel(leitura, 'pessoa=id:editor-teste&metrica=atrasadas');
  assert.equal(daLeitura.filtros.pessoa, null);
  assert.equal(daLeitura.areas.length, 2);
  assert.equal(daLeitura.lista[0].pessoa, null);
  assert.equal(daLeitura.lista[0].comentario, null);
  assert.doesNotMatch(csvPainelChefia(daLeitura), /editor-teste|script/);
  assert.deepEqual((await painel(leitura, 'propria=1')).lista.map((i) => i.id), [f.a]);
  assert.deepEqual((await painel(editor, 'propria=1')).lista.map((i) => i.id), [f.b]);
  assert.equal((await painel(externo)).areas.length, 0);

  f.sqlite.prepare("UPDATE etapa_cronograma SET inicio_real = ?, fim_real = ? WHERE prefeitura_id = ? AND id = ?")
    .run(hoje, hoje, pref, f.b);
  assert.equal((await painel(admin, 'metrica=semRegistro')).lista[0].id, f.b);
  f.sqlite.prepare(`INSERT INTO tarefa_evento
    (prefeitura_id,id,cronograma_id,tarefa_id,tipo,fim_previsto_no_momento,autor_usuario_id,em)
    VALUES (?,'conclusao-teste',?,?,'concluida','2026-12-09',?,?)`).run(pref, f.cronograma, f.b, editor.id, agora.toISOString());
  f.central.sqlite.prepare("UPDATE usuario SET ativo = 0 WHERE id = ?").run(editor.id);
  const inativo = await painel(admin, 'metrica=foraDoPrazo');
  assert.equal(inativo.lista[0].pessoa?.nome, 'Responsável inativo');
  assert.equal(inativo.lista[0].id, f.b);
  assert.equal(await painelDoPedido(f.env, editor, f.repo, hoje, new URLSearchParams()), null);

  const equipe = await lerEquipe(f.env, leitura);
  assert.ok(await registrarCsv(equipe, daLeitura.filtros, criarLimitadorMemoria(), leitura.email));
  const auditado = f.sqlite.prepare("SELECT autor,descricao FROM evento_sistema WHERE tipo = 'csv_pessoas_gerado'").get();
  assert.equal(auditado?.autor, leitura.id);
  assert.doesNotMatch(String(auditado?.descricao), /editor-teste|script/);
  const exemplo = await painelDoPedido({}, admin, { ...f.repo, podeGravar: false }, hoje, new URLSearchParams());
  assert.ok(exemplo?.painel.areas.length);
});

test('L3 abuso: gestor sem chefia ou com duas áreas, outra prefeitura, filtros forjados e CSV', async (t) => {
  const f = await montar(t);
  const painel = async (u: Usuario, filtros = '') => {
    const r = await painelDoPedido(f.env, u, f.repo, hoje, new URLSearchParams(filtros));
    assert.ok(r);
    return r.painel;
  };
  const ids = async (u: Usuario, filtros = '') => (await painel(u, filtros)).lista.map((i) => i.id).sort();
  // Tarefa C: do próprio gestor, que é membro da Área B.
  f.sqlite.prepare("INSERT INTO membro_area(prefeitura_id,id,usuario_id,area_id,desde,definido_por) VALUES (?,'m-gestor',?,'b',?,?)")
    .run(pref, gestor.id, agora.toISOString(), admin.id);
  const revisao = Number(f.sqlite.prepare('SELECT revisao FROM cronograma WHERE id = ?').get(f.cronograma)?.revisao);
  const r = await gravarCronograma({ usuario: admin, repositorio: f.repo, central: f.central.db }, f.cronograma, {
    acao: 'incluir_tarefa', revisao, para_usuario_id: gestor.id, tarefa: { nome: '=HYPERLINK("x")', fase: 'Fase teste', fim_previsto: hoje },
  }, { agora: agora.toISOString(), hoje });
  assert.ok(r.ok && r.tarefa_id, JSON.stringify(r));
  const c = r.tarefa_id;

  // Gestor sem chefia: só as próprias, e ?pessoa= forjado é ignorado.
  const sem = await painel(gestor, 'pessoa=id:editor-teste&metrica=abertas');
  assert.equal(sem.porPessoa, false);
  assert.equal(sem.filtros.pessoa, null);
  assert.deepEqual(sem.lista.map((i) => i.id), [c]);
  assert.deepEqual(await ids(gestor, 'propria=1'), [c]);
  assert.doesNotMatch(csvPainelChefia(sem), /editor-teste|leitura-teste/);

  // Chefia só da Área A: a área chefiada e as próprias, nunca a tarefa alheia da Área B.
  const chefiar = f.sqlite.prepare('INSERT INTO chefia_area (prefeitura_id,id,usuario_id,area_id,desde,definido_por) VALUES (?,?,?,?,?,?)');
  chefiar.run(pref, 'chefia-a', gestor.id, 'a', agora.toISOString(), admin.id);
  assert.deepEqual(await ids(gestor), [f.a, c].sort());
  assert.deepEqual(await ids(gestor, 'pessoa=id:gestor-teste'), [c]);
  assert.deepEqual(await ids(gestor, 'pessoa=id:editor-teste'), []);
  assert.deepEqual(await ids(gestor, 'obra=P-forjada&metrica=abertas'), []);
  assert.equal((await painel(gestor, 'area=forjada')).filtroInvalido, true);
  assert.deepEqual(await ids(gestor, 'area=b&metrica=abertas'), [c]);

  // Duas áreas: vê as duas.
  chefiar.run(pref, 'chefia-b', gestor.id, 'b', agora.toISOString(), admin.id);
  assert.deepEqual(await ids(gestor), [f.a, f.b, c].sort());
  assert.deepEqual(await ids(gestor, 'pessoa=id:editor-teste'), [f.b]);

  // Pessoa de outra prefeitura no parâmetro, e usuário de outra prefeitura olhando o painel.
  assert.deepEqual(await ids(admin, 'pessoa=id:externo-teste'), []);
  const deFora = await painel(externo, 'pessoa=id:editor-teste&obra=' + f.projeto + '&metrica=abertas');
  assert.equal(deFora.lista.length, 0);
  assert.doesNotMatch(csvPainelChefia(deFora), /Tarefa fictícia|Obra fictícia/);

  // Perfil do pedido forjado não amplia o acesso: vale o perfil do banco central.
  const forjado = await painel({ ...editor, perfil: 'admin' }, 'pessoa=id:leitura-teste');
  assert.equal(forjado.porPessoa, false);
  assert.equal(forjado.filtros.pessoa, null);

  // CSV protege fórmula; o Histórico não guarda nome em texto livre; o limite vale.
  assert.match(csvPainelChefia(await painel(admin)), /"'=HYPERLINK\(""x""\)"/);
  const equipe = await lerEquipe(f.env, admin);
  const limite = criarLimitadorMemoria({ limite: 1 });
  assert.equal(await registrarCsv(equipe, { pessoa: 'texto:fulana ficticia' }, limite, admin.email), true);
  assert.equal(await registrarCsv(equipe, {}, limite, admin.email), false);
  const eventos = f.sqlite.prepare("SELECT descricao FROM evento_sistema WHERE tipo = 'csv_pessoas_gerado'").all();
  assert.equal(eventos.length, 1);
  assert.doesNotMatch(String(eventos[0].descricao), /fulana/);
});

test('L3 mantém tempo na mão, Atenção e Urgente (E13) no mesmo escopo, na tela e no CSV', async (t) => {
  const f = await montar(t);
  const painel = async (u: Usuario, filtros = '') => {
    const r = await painelDoPedido(f.env, u, f.repo, '2026-12-20', new URLSearchParams(filtros));
    assert.ok(r);
    return r.painel;
  };
  // A atribuição foi gravada em 10/12; o relógio começa no início real, e o painel é lido em 20/12.
  const iniciar = f.sqlite.prepare('UPDATE etapa_cronograma SET inicio_real = ?, duracao_prevista = ? WHERE prefeitura_id = ? AND id = ?');
  iniciar.run('2026-12-14', 5, pref, f.a); // 6 dias para 5 previstos: Atenção
  iniciar.run('2026-12-10', 4, pref, f.b); // 10 dias para 4 previstos: Urgente

  const doAdmin = await painel(admin);
  assert.deepEqual(doAdmin.resumo, { abertas: 2, alertas: 2, pessoas: 2 });
  const [areaA, areaB] = doAdmin.areas;
  assert.deepEqual([areaA.totais.emAndamento, areaA.totais.maos, areaA.totais.atencao, areaA.totais.urgente], [1, 6, 1, 0]);
  assert.deepEqual([areaB.totais.maos, areaB.totais.urgente, areaB.maisAntiga?.dias], [10, 1, 10]);
  assert.deepEqual(doAdmin.pessoas.map((p) => [p.nome, p.areas.join()]), [['editor-teste', 'Área B'], ['leitura-teste', 'Área A']]);
  assert.deepEqual((await painel(admin, 'metrica=urgente')).lista.map((i) => i.id), [f.b]);
  assert.deepEqual((await painel(admin, 'metrica=atencao')).lista.map((i) => i.id), [f.a]);
  assert.match(csvPainelChefia(doAdmin), /"14\/12\/2026";"6";"6";"5";"Atenção"/);
  assert.match(csvPainelChefia(doAdmin), /"10\/12\/2026";"10";"10";"4";"Urgente"/);

  // Leitura: totais com alerta por área, mas tempo e situação só da própria tarefa.
  const daLeitura = await painel(leitura, 'alerta=1');
  assert.deepEqual(daLeitura.areas.map((a) => a.totais.atencao + a.totais.urgente), [1, 1]);
  assert.deepEqual(daLeitura.pessoas.map((p) => p.nome), ['Minhas tarefas']);
  assert.doesNotMatch(csvPainelChefia(daLeitura), /editor-teste|"10";"10";"4"/);
  const alheias = await painel(leitura, 'metrica=urgente');
  assert.deepEqual(alheias.lista.map((i) => [i.id, i.pessoa]), [[f.b, null]]);
  assert.doesNotMatch(csvPainelChefia(alheias), /editor-teste|"10";"10";"4"/);
});

test('L2 protege posse, prefeitura, revisão, datas e histórico das ações', async (t) => {
  const f = await montar(t);
  const agir = async (u: Usuario, acao: string, revisao: number, campos: object = {}) =>
    gravarAcaoTarefa(await f.contexto(u), { acao, revisao, tarefa_id: f.a, ...campos }, agora);
  for (const [u, status] of [[editor, 403], [externo, 404]] as const) {
    for (const acao of ['iniciar', 'concluir']) assert.equal((await agir(u, acao, 2) as any).status, status);
  }
  for (const data of ['2026-12-11', '2026-11-09', '2026-11-31']) {
    assert.equal((await agir(leitura, 'concluir', 2, { data }) as any).status, 400);
  }
  assert.equal((await agir(leitura, 'concluir', 1) as any).status, 409);
  assert.equal((await agir(leitura, 'reabrir', 2, { motivo: 'Teste' }) as any).status, 403);
  assert.equal((await agir(leitura, 'comentar', 2, { comentario: 'x'.repeat(2001) }) as any).status, 400);
  const texto = '<script>texto de teste</script>';
  const comentario = await agir(leitura, 'comentar', 1, { comentario: texto });
  assert.ok(comentario.ok);
  const historico = f.sqlite.prepare("SELECT descricao,detalhes FROM evento_sistema WHERE tipo='tarefa_comentada'").get();
  assert.match(String(historico?.descricao), new RegExp(comentario.id!));
  assert.doesNotMatch(JSON.stringify(historico), /script/);
  assert.equal(f.sqlite.prepare("SELECT texto FROM tarefa_evento WHERE id = ?").get(comentario.id!)?.texto, texto);
  assert.ok((await agir(leitura, 'iniciar', 2, { data: '2026-11-10' })).ok);
  assert.equal((await agir(leitura, 'iniciar', 3) as any).status, 409);
  assert.equal((await agir(leitura, 'concluir', 3, { data: '2026-11-09' }) as any).status, 400);
  const conclusoes = await Promise.all([agir(leitura, 'concluir', 3), agir(leitura, 'concluir', 3)]);
  assert.equal(conclusoes.filter((r) => r.ok).length, 1);
  assert.equal((await agir(gestor, 'reabrir', 4) as any).status, 400);
  assert.ok((await agir(gestor, 'reabrir', 4, { motivo: 'Ajuste de teste' })).ok);
  assert.equal(f.sqlite.prepare('SELECT fim_real FROM etapa_cronograma WHERE id = ?').get(f.a)?.fim_real, null);

  const leituraAtual = await f.contexto(leitura);
  const comReatribuicao: ContextoTarefa = { ...leituraAtual, db: { ...f.db, batch: (lote) => {
    f.sqlite.prepare('UPDATE etapa_cronograma SET responsavel_usuario_id = ? WHERE prefeitura_id = ? AND id = ?').run(editor.id, pref, f.a);
    return f.db.batch(lote);
  } } };
  assert.equal((await gravarAcaoTarefa(comReatribuicao, { acao: 'concluir', revisao: 5, tarefa_id: f.a }, agora) as any).status, 409);
  assert.equal(f.sqlite.prepare('SELECT revisao FROM cronograma WHERE id = ?').get(f.cronograma)?.revisao, 5);
  f.central.sqlite.prepare('UPDATE usuario SET ativo = 0 WHERE id = ?').run(leitura.id);
  assert.equal(await contextoTarefa(f.env, leitura, true), null);
  assert.equal(await contextoTarefa({}, leitura, false), null);
});

test('L2 confere posse, áreas vigentes, filtro e períodos da lista', async (t) => {
  const f = await montar(t);
  const linhas = async (u: Usuario, pessoa: string | null) =>
    minhasTarefas(await lerEquipe(f.env, u), u, hoje, pessoa);
  const ids = (r: Awaited<ReturnType<typeof linhas>>) => r.grupos.map((g) => g.tarefas.map((t) => t.id));
  assert.deepEqual(ids(await linhas(leitura, editor.id)), [[], [f.a], []]);
  assert.deepEqual(ids(await linhas(admin, null)), [[f.b], [f.a], []]);
  assert.deepEqual(ids(await linhas(gestor, null)), [[], [], []]);
  f.sqlite.prepare('INSERT INTO chefia_area (prefeitura_id,id,area_id,usuario_id,desde,definido_por) VALUES (?,?,?,?,?,?)')
    .run(pref, 'chefia-teste', 'a', gestor.id, agora.toISOString(), admin.id);
  assert.deepEqual(ids(await linhas(gestor, leitura.id)), [[], [f.a], []]);
  assert.deepEqual(ids(await linhas(gestor, editor.id)), [[], [], []]);
  assert.deepEqual(ids(await linhas(admin, externo.id)), [[], [], []]);
  f.central.sqlite.prepare("UPDATE usuario SET perfil = 'editor' WHERE id = ?").run(gestor.id);
  assert.equal((await linhas(gestor, leitura.id)).porPessoa, false);
  assert.deepEqual(ids(await linhas(gestor, leitura.id)), [[], [], []]);
});

test('L2 confere sequência das recusas, teto do corpo e a 31ª ação', async (t) => {
  const f = await montar(t);
  const ator = () => f.contexto(leitura);
  const limite = criarLimitadorMemoria({ agora: () => 0 });
  const texto = JSON.stringify({ acao: 'iniciar', tarefa_id: f.a, revisao: 2 });
  const pedido = (orig = origem, tipo = 'application/json', tamanho = String(texto.length)) =>
    new Request(origem + '/plataforma/tarefa/acao/', { method: 'POST', body: texto,
      headers: { origin: orig, 'content-type': tipo, 'content-length': tamanho } });
  let consultou = false;
  assert.equal((await atenderAcaoTarefa(pedido('https://outro.invalid'), async () => { consultou = true; return ator(); }, limite)).status, 403);
  assert.equal(consultou, false);
  assert.equal((await atenderAcaoTarefa(pedido(origem, 'text/plain', '99999'), async () => null, limite)).status, 403);
  assert.equal((await atenderAcaoTarefa(pedido(origem, 'text/plain', '99999'), ator, limite)).status, 415);
  const grande = pedido(origem, 'application/json', '16385');
  assert.equal((await atenderAcaoTarefa(grande, ator, limite)).status, 413);
  assert.equal(grande.bodyUsed, false);
  assert.equal((await atenderAcaoTarefa(pedido(origem, 'application/json', '1'), ator, limite)).status, 413);
  for (let i = 0; i < 28; i++) {
    const r = await atenderAcaoTarefa(pedido(), ator, limite, agora);
    assert.equal(r.status, i === 0 ? 200 : 409);
  }
  assert.equal((await atenderAcaoTarefa(pedido(), ator, limite)).status, 429);
  const form = new FormData();
  form.set('dados', JSON.stringify({ acao: 'enviar', tarefa_id: f.a }));
  form.set('arquivo', pdf());
  const serializado = new Response(form);
  const partes = await serializado.arrayBuffer();
  const multipart = new Request(origem + '/plataforma/tarefa/anexo/', { method: 'POST', body: partes,
    headers: { origin: origem, 'content-type': serializado.headers.get('content-type')!, 'content-length': String(partes.byteLength) } });
  assert.equal((await atenderAnexoTarefa(multipart, ator, criarLimitadorMemoria(), f.bucket, agora)).status, 200);
});

test('L2 valida comprovantes, protege download e remoção e limpa o R2 em falha do lote', async (t) => {
  const f = await montar(t);
  const l = await f.contexto(leitura);
  assert.equal((await enviarAnexoTarefa(l, f.bucket, f.a, pdf('prova.jpg'), agora) as any).status, 400);
  const grande = new File([new Uint8Array(LIMITE_BYTES + 1)], 'grande.pdf');
  assert.equal((await enviarAnexoTarefa(l, f.bucket, f.a, grande, agora) as any).status, 400);
  assert.equal((await enviarAnexoTarefa({ ...l, db: { ...f.db, batch: async () => { throw new Error('falha simulada'); } } },
    f.bucket, f.a, pdf(), agora) as any).status, 503);
  assert.equal(f.objetos.size, 0);
  const r = await enviarAnexoTarefa(l, f.bucket, f.a, pdf(), agora);
  assert.ok(r.ok && r.id);
  assert.deepEqual([...f.objetos.keys()], [`tarefas-anexo/${pref}/${r.id}`]);
  assert.equal(f.sqlite.prepare("SELECT count(*) AS n FROM tarefa_evento WHERE tarefa_id = ? AND tipo <> 'ligada'").get(f.a)?.n, 0);
  assert.doesNotMatch(JSON.stringify(f.sqlite.prepare("SELECT * FROM evento_sistema WHERE tipo = 'tarefa_anexo_enviado'").get()), /prova\.pdf/);
  const download = async (u: Usuario) => baixarAnexoTarefa(await f.contexto(u), f.bucket, r.id, (id) => f.repo.obterProjeto(id));
  assert.equal((await download(externo) as any).status, 404);
  const arq = await download(editor);
  assert.ok(arq instanceof Response);
  assert.equal(arq.headers.get('x-content-type-options'), 'nosniff');
  assert.match(arq.headers.get('cache-control')!, /no-store/);
  assert.match(arq.headers.get('content-disposition')!, /^attachment/);
  assert.equal((await removerAnexoTarefa(await f.contexto(editor), r.id, agora) as any).status, 404);
  assert.equal((await removerAnexoTarefa(await f.contexto(gestor), r.id, agora) as any).status, 404);
  f.sqlite.prepare('INSERT INTO chefia_area (prefeitura_id,id,area_id,usuario_id,desde,definido_por) VALUES (?,?,?,?,?,?)')
    .run(pref, 'chefia-teste', 'a', gestor.id, agora.toISOString(), admin.id);
  assert.ok((await removerAnexoTarefa(await f.contexto(gestor), r.id, agora)).ok);
  assert.equal(f.objetos.size, 1);
  assert.equal((await download(editor) as any).status, 404);
});

test('L2 limita anexos por tarefa e soma documentos e comprovantes nos dois sentidos', async (t) => {
  const f = await montar(t);
  const l = await f.contexto(leitura);
  const real = new Date();
  const documento = f.sqlite.prepare(`
    INSERT INTO documento (prefeitura_id,id,projeto_id,nome_original,chave_r2,tipo_mime,tamanho_bytes,sha256,enviado_por,enviado_em)
    VALUES (?,?,?,?,?,'application/pdf',5,?,?,?)
  `);
  const anexo = f.sqlite.prepare(`
    INSERT INTO tarefa_anexo (prefeitura_id,id,projeto_id,cronograma_id,tarefa_id,nome_original,chave_r2,tipo_mime,
      tamanho_bytes,sha256,enviado_por_usuario_id,enviado_em) VALUES (?,?,?,?,?,?,?,'application/pdf',5,?,?,?)
  `);
  const hash = (n: number) => n.toString(16).padStart(64, '0');
  for (let i = 0; i < 15; i++) {
    const id = crypto.randomUUID();
    documento.run(pref, id, f.projeto, 'teste.pdf', `${pref}/${f.projeto}/${id}`, hash(i), leitura.email, real.toISOString());
  }
  for (let i = 0; i < 30; i++) {
    const id = crypto.randomUUID();
    anexo.run(pref, id, f.projeto, f.cronograma, f.b, 'teste.pdf', `tarefas-anexo/${pref}/${id}`, hash(i),
      i < 15 ? leitura.id : gestor.id, real.toISOString());
  }
  assert.equal((await enviarAnexoTarefa(l, f.bucket, f.a, pdf(), real) as any).status, 429);
  assert.equal((await enviarDocumento({ usuario: editor, repositorio: f.repo, bucket: f.bucket }, f.projeto, 'prova.pdf', pdf()) as any).ok, true);
  assert.equal((await enviarDocumento({ usuario: { ...leitura, perfil: 'editor' }, repositorio: f.repo, bucket: f.bucket },
    f.projeto, 'prova.pdf', pdf()) as any).status, 429);
  const antes = f.objetos.size;
  assert.equal((await enviarAnexoTarefa(await f.contexto(admin), f.bucket, f.b, pdf(), real) as any).status, 409);
  assert.equal(f.objetos.size, antes);
});

test('L2 mostra tarefa sem prazo e responde 409 a comprovante repetido', async (t) => {
  const f = await montar(t);
  f.sqlite.prepare('UPDATE etapa_cronograma SET fim_previsto = NULL WHERE prefeitura_id = ? AND responsavel_usuario_id = ?').run(pref, leitura.id);
  const equipe = await lerEquipe(f.env as never, leitura);
  const lista = await minhasTarefas(equipe, leitura, hoje, null);
  assert.equal(lista.grupos[2].tarefas.length, 1);
});

test('L2 comprovante repetido responde 409', async (t) => {
  const f = await montar(t);
  const l = await f.contexto(leitura);
  assert.equal((await enviarAnexoTarefa(l, f.bucket, f.a, pdf(), agora) as any).ok, true);
  assert.equal((await enviarAnexoTarefa(l, f.bucket, f.a, pdf(), agora) as any).status, 409);
});
