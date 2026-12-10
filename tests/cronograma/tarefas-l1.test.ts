import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gravarArea } from '../../src/lib/cronograma/areas.ts';
import { assinatura, gravarConferencia, lerConferencia } from '../../src/lib/cronograma/conferencia.ts';
import { gravarCronograma } from '../../src/lib/cronograma/edicao.ts';
import { lerFormularioEquipe } from '../../src/lib/cronograma/equipe-http.ts';
import { escopoPessoas, lerEquipe } from '../../src/lib/cronograma/equipe.ts';
import { paraCsvRecursos } from '../../src/lib/cronograma/recursos-csv.ts';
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
  assert.equal((await lerConferencia(await equipe(gestor))).tarefas.length, 0);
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
  assert.doesNotMatch(csv, /pessoa-b|script/);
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
