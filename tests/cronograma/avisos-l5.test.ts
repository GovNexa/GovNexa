import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { avisarMacroetapa, avisarTarefaNova, gerarResumo, lerAvisos, montarMensagem, MAX_IMEDIATOS_PESSOA_DIA } from '../../src/lib/cronograma/avisos.ts';
import { gravarCronograma } from '../../src/lib/cronograma/edicao.ts';
import { lerEquipe } from '../../src/lib/cronograma/equipe.ts';
import { repositorioD1ParaTestes } from '../../src/lib/repositorio/index.ts';
import { pode } from '../../src/lib/usuarios/index.ts';
import type { Usuario } from '../../src/lib/usuarios/tipos.ts';
import { bancoTeste } from '../helpers/d1.ts';

const pref = 5208707;
const fora = 1100015;
const agora = '2026-12-10T12:00:00.000Z';
const hoje = '2026-12-10';
const origem = 'https://publico.exemplo.invalid';
const usuario = (id: string, perfil: Usuario['perfil'], prefeitura_id = pref): Usuario => ({
  id, perfil, prefeitura_id, ativo: true, email: id + '@exemplo.invalid', nome: id, cargo: null, criado_em: '', atualizado_em: '',
});
const admin = usuario('admin-teste', 'admin');
const ana = usuario('ana-teste', 'editor');
const bia = usuario('bia-teste', 'leitura');
const externo = usuario('externo-teste', 'editor', fora);

async function montar(t: TestContext) {
  const { db, sqlite } = bancoTeste();
  const central = bancoTeste('central');
  t.after(() => { sqlite.close(); central.sqlite.close(); });
  const env = { DB_CENTRAL: central.db, [`DB_PREFEITURA_${pref}`]: db };
  central.sqlite.prepare('INSERT INTO prefeitura (id,codigo_ibge,nome,uf,binding_d1) VALUES (?,?,?,?,?)')
    .run(fora, fora, 'Teste externo', 'RO', 'DB_PREFEITURA_' + fora);
  sqlite.prepare("INSERT INTO prefeitura (id,nome,uf) VALUES (?, 'Teste', 'GO')").run(pref);
  for (const u of [admin, ana, bia, externo]) {
    central.sqlite.prepare('INSERT INTO usuario (id,email,nome,perfil,prefeitura_id,ativo) VALUES (?,?,?,?,?,1)')
      .run(u.id, u.email, u.nome, u.perfil, u.prefeitura_id);
  }
  const repo = { ...repositorioD1ParaTestes(db, pref), prefeituraId: pref };
  const obra = async (nome: string) => {
    const p = await repo.criarProjeto({ nome, orgao: 'Unidade teste' }, admin.email);
    assert.ok(p.ok);
    const c = await repo.criarCronograma!({ projeto_id: p.projeto.id, titulo: 'Teste' }, { autor: admin.email, agora });
    assert.ok(c.ok);
    return { projeto: p.projeto.id, cronograma: c.id };
  };
  const a = await obra('Obra fictícia A');
  const revisao = (c: string) => Number(sqlite.prepare('SELECT revisao FROM cronograma WHERE id = ?').get(c)?.revisao);
  const gravar = (o: { cronograma: string }, corpo: Record<string, unknown>) => gravarCronograma(
    { usuario: admin, repositorio: repo, central: central.db }, o.cronograma, { revisao: revisao(o.cronograma), ...corpo }, { agora, hoje });
  const incluir = async (para: Usuario, extra: Record<string, unknown> = {}, o = a) => {
    const r = await gravar(o, { acao: 'incluir_tarefa', para_usuario_id: para.id, tarefa: { nome: 'Tarefa fictícia', fase: 'Fase', ...extra } });
    assert.ok(r.ok && r.tarefa_id, JSON.stringify(r));
    return r.tarefa_id;
  };
  const avisos = () => sqlite.prepare('SELECT usuario_id, tipo, tarefa_id, projeto_id, estado, chave_unica FROM aviso_email ORDER BY chave_unica').all() as Record<string, string>[];
  const equipe = async () => (await lerEquipe(env, admin))!;
  return { db, sqlite, central, env, repo, a, obra, gravar, incluir, avisos, equipe };
}

test('L5: tarefa nova e troca geram um aviso simulado por pessoa, alvo e dia', async (t) => {
  const f = await montar(t);
  assert.ok(pode('admin', 'gerenciar_usuarios'));
  for (const p of ['gestor', 'editor', 'leitura'] as const) assert.equal(pode(p, 'gerenciar_usuarios'), false);
  const id = await f.incluir(ana);
  assert.deepEqual(f.avisos().map((a) => [a.usuario_id, a.tipo, a.tarefa_id, a.estado]), [[ana.id, 'nova', id, 'simulado']]);
  const troca = (para: Usuario | null) => f.gravar(f.a, { acao: 'trocar_responsavel', tarefa_id: id, para_usuario_id: para?.id, para_responsavel: para ? '' : 'Nome em texto', desde: hoje });
  for (const para of [bia, ana, bia]) assert.ok((await troca(para)).ok);
  assert.ok((await troca(null)).ok);
  assert.deepEqual(f.avisos().map((a) => a.usuario_id).sort(), [ana.id, bia.id]);
  // Concluída ou de outra pessoa: o comando não grava nada.
  await f.incluir(ana, { inicio_real: hoje, fim_real: hoje });
  await avisarTarefaNova(f.db, pref, ana.id, id, agora);
  assert.equal(f.avisos().length, 2);
});

test('L5: falha ao registrar o aviso não derruba a gravação da tarefa', async (t) => {
  const f = await montar(t);
  f.sqlite.exec("CREATE TRIGGER teste_falha BEFORE INSERT ON aviso_email BEGIN SELECT RAISE(ABORT, 'falha de teste'); END");
  const id = await f.incluir(ana);
  assert.equal(f.sqlite.prepare('SELECT responsavel_usuario_id AS r FROM etapa_cronograma WHERE id = ?').get(id)?.r, ana.id);
  await avisarMacroetapa(f.env, pref, f.a.projeto, agora);
  await avisarMacroetapa({ DB_CENTRAL: f.central.db, [`DB_PREFEITURA_${pref}`]: {} }, pref, f.a.projeto, agora);
  assert.equal(f.avisos().length, 0);
});

test('L5: mudança de etapa avisa só quem tem tarefa aberta e está ativo naquela obra', async (t) => {
  const f = await montar(t);
  const b = await f.obra('Obra fictícia B');
  await f.incluir(ana);
  await f.incluir(ana);
  await f.incluir(bia, {}, b);
  await f.incluir(bia, { inicio_real: hoje, fim_real: hoje });
  const mudancas = () => f.avisos().filter((a) => a.tipo === 'macroetapa');
  await avisarMacroetapa(f.env, pref, f.a.projeto, agora);
  await avisarMacroetapa(f.env, pref, f.a.projeto, agora);
  assert.deepEqual(mudancas().map((a) => [a.usuario_id, a.projeto_id]), [[ana.id, f.a.projeto]]);
  f.central.sqlite.prepare('UPDATE usuario SET ativo = 0 WHERE id = ?').run(bia.id);
  await avisarMacroetapa(f.env, pref, b.projeto, agora);
  assert.equal(mudancas().length, 1);
});

test('L5: teto de avisos imediatos leva o excesso para o resumo do dia', async (t) => {
  const f = await montar(t);
  for (let i = 0; i < MAX_IMEDIATOS_PESSOA_DIA + 2; i++) await f.incluir(ana, { nome: `Tarefa fictícia ${i}`, fim_previsto: '2027-06-01' });
  const porTipo = (tipo: string) => f.avisos().filter((a) => a.tipo === tipo).length;
  assert.equal(porTipo('nova'), MAX_IMEDIATOS_PESSOA_DIA);
  assert.equal(porTipo('resumo'), 1);
  const resumo = (await lerAvisos(await f.equipe(), origem)).find((a) => a.tipo === 'resumo')!;
  assert.equal(resumo.estado, 'simulado');
  assert.equal(resumo.mensagem!.linhas.length, 2);
  assert.ok(resumo.mensagem!.linhas.every((l) => l.startsWith('Nova: ')));
});

test('L5: resumo de hoje sai uma vez, só com atrasadas e prazo em até 3 dias', async (t) => {
  const f = await montar(t);
  await f.incluir(ana, { nome: 'Atrasada fictícia', fim_previsto: '2026-12-01' });
  await f.incluir(ana, { nome: 'Próxima fictícia', fim_previsto: '2026-12-13' });
  await f.incluir(ana, { nome: 'Distante fictícia', fim_previsto: '2026-12-14' });
  await f.incluir(bia, { nome: 'Sem prazo fictícia' });
  assert.equal(await gerarResumo(await f.equipe(), agora), 1);
  assert.equal(await gerarResumo(await f.equipe(), agora), 0);
  // O resumo é do dia em que foi gerado: o relógio injetado vale também na leitura.
  const resumo = (await lerAvisos(await f.equipe(), origem)).filter((a) => a.tipo === 'resumo');
  assert.equal(resumo.length, 1);
  const linhas = resumo[0].mensagem!.linhas;
  assert.deepEqual(linhas.map((l) => l.split(' | ')[0]), ['Atrasada: Atrasada fictícia', 'Prazo próximo: Próxima fictícia']);
  assert.match(linhas[0], /Obra: Obra fictícia A \| Prazo: 01\/12\/2026$/);
  assert.equal(resumo[0].mensagem!.link, origem + '/plataforma/minhas-tarefas/');
});

test('L5: aviso de usuário desativado, movido ou de tarefa reatribuída vira descartado', async (t) => {
  const f = await montar(t);
  const reatribuida = await f.incluir(ana);
  await f.incluir(ana);
  await f.incluir(bia);
  assert.ok((await f.gravar(f.a, { acao: 'trocar_responsavel', tarefa_id: reatribuida, para_responsavel: 'Texto', desde: hoje })).ok);
  f.central.sqlite.prepare('UPDATE usuario SET ativo = 0 WHERE id = ?').run(bia.id);
  const estados = async () => (await lerAvisos(await f.equipe(), origem)).map((a) => [a.pessoa, a.estado, !!a.mensagem]).sort();
  assert.deepEqual(await estados(), [['Usuário inativo', 'descartado', false], [ana.id, 'descartado', false], [ana.id, 'simulado', true]]);
  f.central.sqlite.prepare('UPDATE usuario SET prefeitura_id = ? WHERE id = ?').run(fora, ana.id);
  assert.ok((await estados()).every(([, estado]) => estado === 'descartado'));
  assert.ok(f.avisos().every((a) => a.estado === 'descartado'));
});

test('L5: expurgo apaga só o que passou de 90 dias', async (t) => {
  const f = await montar(t);
  const inserir = (id: string, dias: number) => {
    const em = new Date(Date.now() - dias * 86_400_000).toISOString();
    f.sqlite.prepare("INSERT INTO aviso_email (prefeitura_id,id,usuario_id,tipo,chave_unica,estado,criado_em,processado_em) VALUES (?,?,?,'resumo',?,'simulado',?,?)")
      .run(pref, id, ana.id, id, em, em);
  };
  inserir('velho', 91);
  inserir('recente', 89);
  await lerAvisos(await f.equipe(), origem);
  assert.deepEqual(f.sqlite.prepare('SELECT id FROM aviso_email').all().map((r) => r.id), ['recente']);
});

test('L5: texto de tarefa e obra é escapado no corpo e não quebra o assunto', () => {
  const m = montarMensagem({ tipo: 'nova', origem, itens: [{ tarefa: '<script>x</script>\r\nBcc: a@exemplo.invalid', obra: 'Obra "A" & <b>', prazo: '2026-12-20' }] });
  assert.doesNotMatch(m.assunto, /[\r\n]/);
  assert.doesNotMatch(m.html, /<script|<b>/);
  assert.match(m.html, /&lt;script&gt;/);
  assert.match(m.html, /&quot;A&quot; &amp; &lt;b&gt;/);
  assert.equal(montarMensagem({ tipo: 'resumo', origem: undefined, itens: [] }).link, '/plataforma/minhas-tarefas/');
});
