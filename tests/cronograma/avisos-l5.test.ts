import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { avisarMacroetapa, avisarTarefaNova, gerarResumo, lerAvisos, montarMensagem, tetoPrefeituraAtingido, MAX_AVISOS_PREFEITURA_DIA, MAX_DESTINATARIOS_MUDANCA, MAX_IMEDIATOS_PESSOA_DIA } from '../../src/lib/cronograma/avisos.ts';
import { gravarCronograma } from '../../src/lib/cronograma/edicao.ts';
import { lerFormularioEquipe } from '../../src/lib/cronograma/equipe-http.ts';
import { lerEquipe } from '../../src/lib/cronograma/equipe.ts';
import { repositorioD1ParaTestes } from '../../src/lib/repositorio/index.ts';
import { criarLimitadorMemoria } from '../../src/lib/seguranca/limite.ts';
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
const adminFora = usuario('admin-fora', 'admin', fora);
const gestor = usuario('gestor-teste', 'gestor');

async function montar(t: TestContext) {
  const { db, sqlite } = bancoTeste();
  const central = bancoTeste('central');
  t.after(() => { sqlite.close(); central.sqlite.close(); });
  const env = { DB_CENTRAL: central.db, [`DB_PREFEITURA_${pref}`]: db, [`DB_PREFEITURA_${fora}`]: db };
  central.sqlite.prepare('INSERT INTO prefeitura (id,codigo_ibge,nome,uf,binding_d1) VALUES (?,?,?,?,?)')
    .run(fora, fora, 'Teste externo', 'RO', 'DB_PREFEITURA_' + fora);
  for (const id of [pref, fora]) sqlite.prepare("INSERT INTO prefeitura (id,nome,uf) VALUES (?, 'Teste', 'GO')").run(id);
  for (const u of [admin, ana, bia, externo, adminFora, gestor]) {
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
  const equipe = async (u: Usuario = admin) => (await lerEquipe(env, u))!;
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
  const resumo = (await lerAvisos(await f.equipe(), origem, agora)).find((a) => a.tipo === 'resumo')!;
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
  const resumo = (await lerAvisos(await f.equipe(), origem, agora)).filter((a) => a.tipo === 'resumo');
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
  const estados = async () => (await lerAvisos(await f.equipe(), origem, agora)).map((a) => [a.pessoa, a.estado, !!a.mensagem]).sort();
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
  inserir('velho', 92);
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

test('L5: avisos de outro dia aparecem sem conteúdo e não mudam', async (t) => {
  const f = await montar(t);
  await f.incluir(ana);
  f.central.sqlite.prepare('UPDATE usuario SET ativo = 0 WHERE id = ?').run(ana.id);
  const [antigo] = await lerAvisos(await f.equipe(), origem, '2026-12-11T12:00:00.000Z');
  assert.deepEqual([antigo.antigo, antigo.mensagem, antigo.tipo, antigo.estado], [true, null, 'nova', 'simulado']);
  assert.equal(f.avisos()[0].estado, 'simulado');
});

test('L5: teto diário da prefeitura corta, avisa só a contagem e aparece na tela', async (t) => {
  const f = await montar(t);
  const inserir = f.sqlite.prepare("INSERT INTO aviso_email (prefeitura_id,id,usuario_id,tipo,chave_unica,estado,criado_em,processado_em) VALUES (?,?,'x','resumo',?,'simulado',?,?)");
  for (let i = 0; i < MAX_AVISOS_PREFEITURA_DIA - 1; i++) inserir.run(pref, 'r' + i, `${hoje}:resumo:x${i}`, agora, agora);
  assert.equal(await tetoPrefeituraAtingido(await f.equipe(), agora), false);
  const registro = t.mock.method(console, 'warn', () => {});
  await f.incluir(ana, { fim_previsto: hoje });
  assert.equal(registro.mock.callCount(), 0);
  await f.incluir(ana, { fim_previsto: hoje });
  await avisarMacroetapa(f.env, pref, f.a.projeto, agora);
  assert.equal(await gerarResumo(await f.equipe(), agora), 0);
  assert.equal(f.avisos().length, MAX_AVISOS_PREFEITURA_DIA);
  assert.equal(await tetoPrefeituraAtingido(await f.equipe(), agora), true);
  const mensagens = registro.mock.calls.map((c) => String(c.arguments[0]));
  assert.equal(mensagens.length, 3);
  for (const m of mensagens) {
    assert.match(m, /^\[avisos\] 1 aviso\(s\) não registrado\(s\)/);
    assert.doesNotMatch(m, /ana-teste|Tarefa|Obra/);
  }
});

test('L5: uma mudança de etapa avisa no máximo 50 pessoas', async (t) => {
  const f = await montar(t);
  const inserir = f.central.sqlite.prepare("INSERT INTO usuario (id,email,nome,perfil,prefeitura_id,ativo) VALUES (?,?,?,'editor',?,1)");
  for (let i = 0; i < MAX_DESTINATARIOS_MUDANCA + 2; i++) {
    const u = usuario(`pessoa-${String(i).padStart(2, '0')}`, 'editor');
    inserir.run(u.id, u.email, u.nome, pref);
    await f.incluir(u);
  }
  const registro = t.mock.method(console, 'warn', () => {});
  await avisarMacroetapa(f.env, pref, f.a.projeto, agora);
  assert.equal(f.avisos().filter((a) => a.tipo === 'macroetapa').length, MAX_DESTINATARIOS_MUDANCA);
  assert.equal(registro.mock.callCount(), 1);
  assert.match(String(registro.mock.calls[0].arguments[0]), /^\[avisos\] 2 aviso\(s\)/);
});

test('L5: outra prefeitura não lê, não gera nem altera os avisos', async (t) => {
  const f = await montar(t);
  const id = await f.incluir(ana, { fim_previsto: hoje });
  const antes = f.avisos();
  const deFora = await f.equipe(adminFora);
  assert.deepEqual(await lerAvisos(deFora, origem, agora), []);
  assert.equal(await gerarResumo(deFora, agora), 0);
  await avisarMacroetapa(f.env, fora, f.a.projeto, agora);
  await avisarTarefaNova(f.db, fora, ana.id, id, agora);
  assert.deepEqual(f.avisos(), antes);
});

test('L5: gestor e editor não leem nem geram; origem alheia 403 e 31ª ação 429', async (t) => {
  const f = await montar(t);
  await f.incluir(ana, { fim_previsto: hoje });
  for (const u of [gestor, ana, bia]) {
    const equipe = await f.equipe(u);
    assert.deepEqual(await lerAvisos(equipe, origem, agora), []);
    assert.equal(await gerarResumo(equipe, agora), 0);
  }
  assert.equal(f.avisos().length, 1);
  // A mesma leitura do formulário que a tela usa.
  const limitador = criarLimitadorMemoria({ agora: () => 0 });
  const pedir = (de: string, u: Usuario = admin) => lerFormularioEquipe(new Request(origem + '/plataforma/avisos/', {
    method: 'POST', body: 'acao=resumo',
    headers: { origin: de, 'content-type': 'application/x-www-form-urlencoded', 'content-length': '11' },
  }), u, async () => pode(u.perfil, 'gerenciar_usuarios'), limitador);
  const status = async (r: ReturnType<typeof pedir>) => { const x = await r; return 'status' in x ? x.status : 200; };
  assert.equal(await status(pedir('https://outro.exemplo.invalid')), 403);
  for (const u of [gestor, ana]) assert.equal(await status(pedir(origem, u)), 403);
  for (let i = 0; i < 30; i++) assert.equal(await status(pedir(origem)), 200);
  assert.equal(await status(pedir(origem)), 429);
});

test('L5: o assunto perde as marcas de direção de texto', () => {
  const marcas = String.fromCodePoint(0x200e, 0x200f, 0x202a, 0x202e, 0x2066, 0x2069);
  const m = montarMensagem({ tipo: 'nova', origem, itens: [{ tarefa: `Vis${marcas}toria`, obra: 'Obra', prazo: null }] });
  assert.equal(m.assunto, 'Nova tarefa: Vistoria');
});
