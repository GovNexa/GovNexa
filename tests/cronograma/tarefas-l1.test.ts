import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gravarArea } from '../../src/lib/cronograma/areas.ts';
import { assinatura, gravarConferencia, lerConferencia, MAX_TAREFAS_POR_OPERACAO } from '../../src/lib/cronograma/conferencia.ts';
import { gravarCronograma } from '../../src/lib/cronograma/edicao.ts';
import { lerFormularioEquipe } from '../../src/lib/cronograma/equipe-http.ts';
import { escopoPessoas, lerEquipe } from '../../src/lib/cronograma/equipe.ts';
import { registrarCsv } from '../../src/lib/cronograma/painel-pessoas.ts';
import { paraCsvRecursos } from '../../src/lib/cronograma/recursos-csv.ts';
import type { Cronograma } from '../../src/lib/cronograma/tipos.ts';
import { comInvalidacao } from '../../src/lib/repositorio/cache.ts';
import { repositorioD1ParaTestes } from '../../src/lib/repositorio/index.ts';
import { criarLimitadorMemoria } from '../../src/lib/seguranca/limite.ts';
import type { Usuario } from '../../src/lib/usuarios/tipos.ts';
import { bancoTeste } from '../helpers/d1.ts';

const prefeitura = 5208707;
const outra = 1100015;
const relogio = { agora: '2026-12-10T12:00:00.000Z', hoje: '2026-12-10' };
const form = (dados: Record<string, string>) => new URLSearchParams(dados);
const usuario = (id: string, perfil: Usuario['perfil']): Usuario => ({
  id, perfil, prefeitura_id: prefeitura, ativo: true, email: id + '@exemplo.invalid',
  nome: id, cargo: null, criado_em: '', atualizado_em: '',
});

test('L1 valida usuários, restringe chefias, liga e desfaz sem apagar o histórico', async (t) => {
  const local = bancoTeste();
  const central = bancoTeste('central');
  t.after(() => { local.sqlite.close(); central.sqlite.close(); });
  local.sqlite.prepare("INSERT INTO prefeitura (id, nome, uf) VALUES (?, 'Teste', 'GO')").run(prefeitura);
  local.sqlite.prepare("INSERT INTO prefeitura (id, nome, uf) VALUES (?, 'Outra', 'RO')").run(outra);
  central.sqlite.prepare("INSERT INTO prefeitura(id,codigo_ibge,nome,uf,binding_d1) VALUES(?,?,'Outra','RO',?)")
    .run(outra, outra, 'DB_PREFEITURA_' + outra);
  for (const [id, perfil, pref, ativo] of [
    ['admin-teste', 'admin', prefeitura, 1], ['gestor-teste', 'gestor', prefeitura, 1],
    ['editor-teste', 'editor', prefeitura, 1], ['pessoa-a', 'leitura', prefeitura, 1],
    ['pessoa-b', 'leitura', prefeitura, 1], ['pessoa-inativa', 'leitura', prefeitura, 0],
    ['pessoa-outra', 'leitura', outra, 1],
  ] as const) {
    central.sqlite.prepare('INSERT INTO usuario (id,email,nome,perfil,prefeitura_id,ativo) VALUES (?,?,?,?,?,?)')
      .run(id, id + '@exemplo.invalid', id, perfil, pref, ativo);
  }
  const admin = usuario('admin-teste', 'admin');
  const gestor = usuario('gestor-teste', 'gestor');
  const editor = usuario('editor-teste', 'editor');
  const env = { DB_CENTRAL: central.db, ['DB_PREFEITURA_' + prefeitura]: local.db };
  const equipe = async (u: Usuario) => {
    const e = await lerEquipe(env, u);
    assert.ok(e);
    return e;
  };
  const atuar = async (dados: Record<string, string>) => gravarArea(await equipe(admin), form(dados));
  for (const nome of ['Área A', 'Área B']) assert.equal(await atuar({ acao: 'criar', nome }), 200);
  const [a, b] = (await equipe(admin)).areas.map((area) => area.id);
  assert.equal(await atuar({ acao: 'membro', area: a, usuario: 'pessoa-a' }), 200);
  assert.equal(await atuar({ acao: 'membro', area: b, usuario: 'pessoa-b' }), 200);
  assert.equal(await atuar({ acao: 'chefia', area: a, usuario: gestor.id }), 200);
  assert.equal(await atuar({ acao: 'chefia', area: b, usuario: editor.id }), 400);
  assert.equal(await atuar({ acao: 'membro', area: a, usuario: 'pessoa-outra' }), 400);
  assert.equal((await equipe(admin)).pessoas.has('pessoa-inativa'), false);
  const repo = comInvalidacao(repositorioD1ParaTestes(local.db, prefeitura), prefeitura);
  const projeto = await repo.criarProjeto({ nome: 'Obra teste', orgao: 'Unidade teste' }, admin.email);
  assert.ok(projeto.ok);
  const c = await repo.criarCronograma!({ projeto_id: projeto.projeto.id, titulo: 'Obra teste' }, { autor: admin.email, agora: relogio.agora });
  assert.ok(c.ok);
  const gravar = (u: Usuario, dados: object) => gravarCronograma({ usuario: u, repositorio: repo, central: central.db }, c.id, dados, relogio);
  const incluir = (revisao: number, nome: string, responsavel: string, para_usuario_id?: string) => ({
    acao: 'incluir_tarefa', revisao, para_usuario_id,
    tarefa: { nome, fase: 'Fase teste', responsavel, unidade: 'Unidade antiga' },
  });
  for (const id of ['pessoa-outra', 'pessoa-inativa']) {
    const r = await gravar(editor, incluir(0, 'Teste', '', id));
    assert.ok(!r.ok && r.status === 400);
  }
  const r = await gravar(editor, incluir(0, '<script>Tarefa A</script>', 'Nome antigo A'));
  assert.ok(r.ok && r.tarefa_id);
  const r2 = await gravar(editor, incluir(1, 'Tarefa B', 'Nome antigo B', 'pessoa-b'));
  assert.ok(r2.ok && r2.tarefa_id);
  const dadosAdmin = await lerConferencia(await equipe(admin));
  const dadosGestor = await lerConferencia(await equipe(gestor));
  assert.equal(dadosGestor.tarefas.length, 0);
  const tarefa = dadosAdmin.tarefas.find((x) => x.id === r.tarefa_id)!;
  const ligar = (tipo: string, chave: string, alvo: string, revisoes: string) =>
    form({ acao: 'ligar', tipo, chave, alvo, tarefa: tarefa.id, revisoes, prefeitura_id: String(outra) });
  assert.equal(await gravarConferencia(await equipe(admin), ligar('area', 'unidade antiga', a, await assinatura([tarefa]))), 200);
  const visiveis = await lerConferencia(await equipe(gestor));
  assert.deepEqual(visiveis.tarefas.map((x) => x.id), [tarefa.id]);
  const assinaturaA = await assinatura(visiveis.tarefas);
  for (const [alvo, status] of [['pessoa-inativa', 400], ['pessoa-outra', 400], ['pessoa-b', 403]] as const) {
    assert.equal(await gravarConferencia(await equipe(gestor), ligar('pessoa', 'nome antigo a', alvo, assinaturaA)), status);
  }
  assert.equal(await gravarConferencia(await equipe(gestor), ligar('pessoa', 'nome antigo a', 'pessoa-a', assinaturaA)), 200);
  let visao = await lerConferencia(await equipe(gestor));
  assert.equal(visao.tarefas[0].responsavel, 'Nome antigo A');
  const ligacao = visao.ligacoes.find((l) => l.tipo === 'pessoa')!;
  assert.ok(ligacao);
  assert.equal(await gravarConferencia(await equipe(gestor), form({
    acao: 'desfazer', ligacao: ligacao.id, revisoes: await assinatura(visao.tarefas),
  })), 200);
  // A área vinda da ligação de área vigente permanece; só a ligação de pessoa sai.
  assert.equal((await lerConferencia(await equipe(gestor))).tarefas.length, 1);
  assert.equal(local.sqlite.prepare('SELECT desfeito_por FROM ligacao_nome WHERE id = ?').get(ligacao.id)?.desfeito_por, gestor.id);
  assert.equal(local.sqlite.prepare('SELECT count(*) AS n FROM tarefa_evento WHERE tarefa_id = ?').get(tarefa.id)?.n, 3);

  const trocar = { acao: 'trocar_responsavel', revisao: 5, tarefa_id: r2.tarefa_id, para_responsavel: 'pessoa-b',
    desde: relogio.hoje };
  const leitura = usuario('pessoa-b', 'leitura');
  assert.ok(!(await gravar(leitura, trocar)).ok);
  assert.ok((await gravar(editor, trocar)).ok);
  const atual = local.sqlite.prepare('SELECT responsavel_usuario_id, area_id FROM etapa_cronograma WHERE id = ?').get(r2.tarefa_id);
  assert.equal(atual?.responsavel_usuario_id, null);
  assert.equal(atual?.area_id, null);
  assert.equal(local.sqlite.prepare('SELECT de_usuario_id FROM troca_responsavel WHERE tarefa_id = ? AND tipo = ?')
    .get(r2.tarefa_id, 'troca')?.de_usuario_id, 'pessoa-b');
  const datas = (revisao: number, fim_real: string | null, motivo?: string) => ({
    acao: 'editar_tarefa', revisao, tarefa_id: r2.tarefa_id, campos: { inicio_real: relogio.hoje, fim_real }, motivo,
  });
  const velha = await gravar(editor, datas(5, relogio.hoje));
  assert.ok(!velha.ok && velha.status === 409);
  const futura = await gravar(editor, datas(6, '2026-12-11'));
  assert.ok(!futura.ok && futura.status === 400);
  assert.ok((await gravar(editor, datas(6, relogio.hoje))).ok);
  const reabrirEditor = await gravar(editor, datas(7, null, 'Correção'));
  assert.ok(!reabrirEditor.ok && reabrirEditor.status === 403);
  const semMotivo = await gravar(gestor, datas(7, null));
  assert.ok(!semMotivo.ok && semMotivo.status === 400);
  assert.ok((await gravar(gestor, datas(7, null, 'Correção'))).ok);
  assert.deepEqual(local.sqlite.prepare('SELECT tipo FROM tarefa_evento WHERE tarefa_id = ? ORDER BY rowid').all(r2.tarefa_id)
    .map((x) => x.tipo), ['iniciada', 'concluida', 'reaberta']);

  const e = await equipe(gestor);
  const tarefaA = { fim_real: null, responsavel_usuario_id: 'pessoa-a', area_id: b };
  const tarefaB = { fim_real: null, responsavel_usuario_id: 'pessoa-b', area_id: a };
  assert.equal(escopoPessoas(gestor, e, false).permite(tarefaA), true);
  assert.equal(escopoPessoas(gestor, e, false).permite(tarefaB), false);
  assert.equal(escopoPessoas(gestor, e, false).permite({ ...tarefaA, fim_real: relogio.hoje }), false);
  assert.equal(await atuar({ acao: 'chefia', area: b, usuario: gestor.id }), 200);
  assert.equal(escopoPessoas(gestor, await equipe(gestor), false).permite(tarefaB), true);
  central.sqlite.prepare("UPDATE usuario SET perfil = 'editor' WHERE id = ?").run(gestor.id);
  assert.equal(escopoPessoas(gestor, await equipe(gestor), false).permite(tarefaA), false);
  assert.deepEqual((await lerConferencia(await equipe(gestor))).tarefas, []);
  const cronograma = (await repo.obterCronograma!(c.id))!.cronograma;
  const csv = paraCsvRecursos(cronograma, { envolvidos: [], recursos: [] }, escopoPessoas(leitura, await equipe(leitura), false).permite);
  assert.match(csv, /Total/);
});

test('L1 aplica origem, autorização, formato, limite e tamanho nessa ordem', async () => {
  const u = usuario('admin-teste', 'admin');
  const limite = criarLimitadorMemoria();
  const criar = (origem = 'https://exemplo.invalid', tipo = 'application/x-www-form-urlencoded', tamanho = '10') =>
    new Request('https://exemplo.invalid/plataforma/areas/', {
      method: 'POST', headers: { origin: origem, 'content-type': tipo, 'content-length': tamanho }, body: 'acao=criar',
    });
  const ler = (r: Request, pode = true) => lerFormularioEquipe(r, u, async () => pode, limite);
  assert.equal((await ler(criar('https://outro.invalid')) as { status: number }).status, 403);
  assert.equal((await ler(criar(undefined, 'application/json'), false) as { status: number }).status, 403);
  assert.equal((await ler(criar(undefined, 'application/json')) as { status: number }).status, 415);
  assert.equal((await ler(criar(undefined, undefined, '20000')) as { status: number }).status, 413);
  for (let i = 0; i < 29; i++) assert.ok('campos' in await ler(criar()));
  assert.equal((await ler(criar(undefined, undefined, '20000')) as { status: number }).status, 429);
});

/** Duas áreas (A chefiada por "ges"), pessoa "pa" na área A e uma obra com cronograma. */
async function cenario(t: { after(f: () => void): void }) {
  const local = bancoTeste();
  const central = bancoTeste('central');
  t.after(() => { local.sqlite.close(); central.sqlite.close(); });
  local.sqlite.prepare("INSERT INTO prefeitura (id, nome, uf) VALUES (?, 'Teste', 'GO')").run(prefeitura);
  for (const [id, perfil] of [['adm', 'admin'], ['ges', 'gestor'], ['edi', 'editor'], ['pa', 'leitura']] as const) {
    central.sqlite.prepare('INSERT INTO usuario (id,email,nome,perfil,prefeitura_id,ativo) VALUES (?,?,?,?,?,1)')
      .run(id, id + '@exemplo.invalid', id, perfil, prefeitura);
  }
  const env = { DB_CENTRAL: central.db, ['DB_PREFEITURA_' + prefeitura]: local.db };
  const eq = async (u: Usuario) => (await lerEquipe(env, u))!;
  const adm = usuario('adm', 'admin'), ges = usuario('ges', 'gestor'), edi = usuario('edi', 'editor');
  const area = async (dados: Record<string, string>) => gravarArea(await eq(adm), form(dados));
  for (const nome of ['A', 'B']) assert.equal(await area({ acao: 'criar', nome }), 200);
  const areas = (await eq(adm)).areas;
  const [a, b] = ['A', 'B'].map((n) => areas.find((x) => x.nome === n)!.id);
  assert.equal(await area({ acao: 'membro', area: a, usuario: 'pa' }), 200);
  assert.equal(await area({ acao: 'chefia', area: a, usuario: 'ges' }), 200);
  const repo = comInvalidacao(repositorioD1ParaTestes(local.db, prefeitura), prefeitura);
  const pr = await repo.criarProjeto({ nome: 'Obra', orgao: 'Unidade' }, adm.email);
  assert.ok(pr.ok);
  const c = await repo.criarCronograma!({ projeto_id: pr.projeto.id, titulo: 'Obra' }, { autor: adm.email, agora: relogio.agora });
  assert.ok(c.ok);
  const revisao = () => Number(local.sqlite.prepare('SELECT revisao FROM cronograma WHERE id = ?').get(c.id)!.revisao);
  const gravar = (u: Usuario, dados: object) => gravarCronograma({ usuario: u, repositorio: repo, central: central.db }, c.id, { revisao: revisao(), ...dados }, relogio);
  const incluir = async (nome: string, responsavel: string, unidade: string) => {
    const r = await gravar(edi, { acao: 'incluir_tarefa', tarefa: { nome, fase: 'F', responsavel, unidade } });
    assert.ok(r.ok && r.tarefa_id);
    return r.tarefa_id;
  };
  const tarefa = (id: string) => local.sqlite.prepare('SELECT responsavel_usuario_id, area_id, ligacao_id, inicio_real FROM etapa_cronograma WHERE id = ?').get(id)!;
  const eventos = (id: string) => local.sqlite.prepare('SELECT tipo FROM tarefa_evento WHERE tarefa_id = ? ORDER BY rowid').all(id).map((x) => x.tipo);
  /** Liga (por nome) ou desfaz (por id da ligação), assinando o que o ator enxerga. */
  const conferir = async (u: Usuario, dados: Record<string, string>) => {
    const visao = await lerConferencia(await eq(u));
    const alvo = dados.ligacao ? visao.tarefas.filter((x) => x.ligacao_id === dados.ligacao)
      : visao.tarefas.filter((x) => !x.responsavel_usuario_id && (dados.tipo === 'pessoa' || !x.area_id && !x.ligacao_id));
    return gravarConferencia(await eq(u), form({ acao: dados.ligacao ? 'desfazer' : 'ligar', ...dados, revisoes: await assinatura(alvo) }));
  };
  const ligacao = (tipo: string) => String(local.sqlite.prepare('SELECT id FROM ligacao_nome WHERE tipo = ? AND desfeito_em IS NULL').get(tipo)!.id);
  return { local, central, env, eq, area, adm, ges, edi, a, b, c, repo, gravar, incluir, tarefa, eventos, conferir, ligacao };
}

test('desfazer ligação de pessoa devolve a área da ligação de área vigente; só a de área zera', async (t) => {
  const s = await cenario(t);
  const id = await s.incluir('T1', 'Fulano', 'Setor X');
  assert.equal(await s.conferir(s.adm, { tipo: 'area', chave: 'setor x', alvo: s.a }), 200);
  const daArea = s.ligacao('area');
  assert.equal(await s.conferir(s.ges, { tipo: 'pessoa', chave: 'fulano', alvo: 'pa' }), 200);
  assert.equal(await s.conferir(s.ges, { ligacao: s.ligacao('pessoa') }), 200);
  assert.deepEqual({ ...s.tarefa(id) }, { responsavel_usuario_id: null, area_id: s.a, ligacao_id: daArea, inicio_real: null });
  assert.equal((await lerConferencia(await s.eq(s.ges))).tarefas.length, 1);
  assert.equal(await s.conferir(s.adm, { ligacao: daArea }), 200);
  assert.equal(s.tarefa(id).area_id, null);
  assert.equal(s.tarefa(id).ligacao_id, null);
  // Sem ligação de área vigente, a área atual permanece.
  assert.equal(await s.conferir(s.adm, { tipo: 'pessoa', chave: 'fulano', alvo: 'pa' }), 200);
  assert.equal(await s.conferir(s.adm, { ligacao: s.ligacao('pessoa') }), 200);
  assert.equal(s.tarefa(id).area_id, s.a);
  assert.equal(s.tarefa(id).ligacao_id, null);
});

test('corrigir o início real não gera evento; apagar exige gestor ou admin com motivo', async (t) => {
  const s = await cenario(t);
  const id = await s.incluir('T1', 'Fulano', 'Setor X');
  const editar = (u: Usuario, inicio_real: string | null, motivo?: string) =>
    s.gravar(u, { acao: 'editar_tarefa', tarefa_id: id, campos: { inicio_real }, motivo });
  for (const dia of ['2026-12-01', '2026-12-02', '2026-12-03']) assert.ok((await editar(s.edi, dia)).ok);
  assert.deepEqual(s.eventos(id), ['iniciada']);
  const editor = await editar(s.edi, null, 'Erro');
  assert.ok(!editor.ok && editor.status === 403);
  const semMotivo = await editar(s.ges, null);
  assert.ok(!semMotivo.ok && semMotivo.status === 400);
  assert.ok((await editar(s.ges, null, 'Lançado por engano')).ok);
  assert.equal(s.tarefa(id).inicio_real, null);
  assert.equal(s.local.sqlite.prepare("SELECT motivo FROM evento_projeto WHERE tipo = 'tarefa_alterada' ORDER BY rowid DESC").get()?.motivo, 'Lançado por engano');
  assert.ok((await editar(s.edi, '2026-12-04')).ok);
  assert.deepEqual(s.eventos(id), ['iniciada', 'iniciada']);
});

test('CSV por pessoa: limite estourado não registra evento', async (t) => {
  const s = await cenario(t);
  const limite = criarLimitadorMemoria({ limite: 2 });
  const equipe = await s.eq(s.ges);
  const pedir = () => registrarCsv(equipe, {}, limite, s.ges.email);
  assert.deepEqual([await pedir(), await pedir(), await pedir()], [true, true, false]);
  assert.equal(s.local.sqlite.prepare("SELECT count(*) AS n FROM evento_sistema WHERE tipo = 'csv_pessoas_gerado'").get()?.n, 2);
});

test('ligar e desfazer em partes de no máximo 100 tarefas', async (t) => {
  const s = await cenario(t);
  const total = MAX_TAREFAS_POR_OPERACAO * 2 + 5;
  for (let i = 0; i < total; i++) await s.incluir('T' + i, 'Fulano', 'Setor X');
  const contar = () => Number(s.local.sqlite.prepare('SELECT count(*) AS n FROM etapa_cronograma WHERE ligacao_id IS NOT NULL').get()!.n);
  for (const esperado of [100, 200, total]) {
    assert.equal(await s.conferir(s.adm, { tipo: 'pessoa', chave: 'fulano', alvo: 'pa' }), 200);
    assert.equal(contar(), esperado);
  }
  const id = s.ligacao('pessoa');
  for (const esperado of [total - 100, total - 200, 0]) {
    assert.equal(await s.conferir(s.ges, { ligacao: id }), 200);
    assert.equal(contar(), esperado);
    assert.equal(!!s.local.sqlite.prepare('SELECT desfeito_em FROM ligacao_nome WHERE id = ?').get(id)?.desfeito_em, esperado === 0);
  }
});

test('CSV de recursos: sem ver_painel_pessoas saem todas as linhas, só com o Responsável em branco', async (t) => {
  const s = await cenario(t);
  await s.incluir('Primeira', 'Pessoa Secreta', 'Setor Secreto');
  await s.incluir('Segunda', 'Outra Secreta', 'Setor Secreto');
  const id = (await s.repo.obterCronograma!(s.c.id))!.cronograma.fases[0].etapas[0].id!;
  assert.ok((await s.gravar(s.edi, { acao: 'incluir_envolvido', tarefa_id: id, envolvido: { nome: 'Envolvido Teste' } })).ok);
  const cronograma: Cronograma = (await s.repo.obterCronograma!(s.c.id))!.cronograma;
  const itens = await s.repo.listarItensCronograma!(s.c.id);
  const leitura = usuario('pa', 'leitura');
  const csv = paraCsvRecursos(cronograma, itens, escopoPessoas(leitura, await s.eq(leitura), false).permite);
  const completo = paraCsvRecursos(cronograma, itens);
  assert.equal(csv.split('\r\n').length, completo.split('\r\n').length);
  assert.match(csv, /"Primeira";"";"Envolvido"/);
  assert.doesNotMatch(csv, /Secret/);
});

test('encerrar vínculo que falha no lote responde 409', async (t) => {
  const s = await cenario(t);
  const vinculo = String(s.local.sqlite.prepare("SELECT id FROM membro_area WHERE usuario_id = 'pa'").get()!.id);
  const equipe = await s.eq(s.adm);
  // Simula o CHECK (ate >= desde) recusando o encerramento.
  const db = { ...equipe.db, batch: async () => { throw new Error('CHECK constraint failed: julianday(ate) >= julianday(desde)'); } };
  assert.equal(await gravarArea({ ...equipe, db }, form({ acao: 'encerrar_membro', vinculo })), 409);
});
