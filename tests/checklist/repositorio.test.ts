import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { bancoTeste } from '../helpers/d1.ts';
import { lerEquipe, type Equipe } from '../../src/lib/cronograma/equipe.ts';
import { criarLimitadorMemoria } from '../../src/lib/seguranca/limite.ts';
import { obterUsuarioAtivoPorEmail } from '../../src/lib/usuarios/index.ts';
import { arquivar, checklistsDoProjeto, equipeParaLeitura, gravarModelo, iniciar, lerChecklist, lerModelos,
  pedidoChecklist, responder } from '../../src/lib/checklist/repositorio.ts';
import { ARQUIVADO, INDISPONIVEL, ITEM_MUDOU, MODELOS_MUDARAM, NAO_ENCONTRADO } from '../../src/lib/checklist/textos.ts';
import type { BancoD1 } from '../../src/lib/repositorio/d1.ts';

const P = 5208707;
const EMAIL = 'executor@exemplo.invalid';
const MODELO = 'sug-etp-v1';
const formulario = (campos: Record<string, string>) => new URLSearchParams(campos);

async function contexto(t: TestContext) {
  const local = bancoTeste();
  const central = bancoTeste('central');
  t.after(() => { local.sqlite.close(); central.sqlite.close(); });
  local.sqlite.exec(`INSERT INTO prefeitura (id,nome,uf) VALUES (${P},'Prefeitura fictícia','GO'),(2,'Outra prefeitura fictícia','GO');
    INSERT INTO projeto (prefeitura_id,id,nome) VALUES (${P},'P-900','Projeto fictício'),(${P},'P-901','Outro projeto'),(2,'P-900','Outro município');`);
  central.sqlite.prepare("INSERT INTO usuario (id,email,nome,perfil,prefeitura_id) VALUES ('teste',?,'Equipe fictícia','gestor',?)").run(EMAIL, P);
  const usuario = await obterUsuarioAtivoPorEmail(central.db, EMAIL);
  assert.ok(usuario);
  const env = { DB_CENTRAL: central.db, [`DB_PREFEITURA_${P}`]: local.db };
  const equipe = await lerEquipe(env, usuario);
  assert.ok(equipe);
  const comPerfil = (perfil: Equipe['ator']['perfil']): Equipe => ({ ...equipe, ator: { ...equipe.ator, perfil } });
  const doc = (prefeitura: number, projeto: string) => {
    const id = crypto.randomUUID();
    local.sqlite.prepare(`INSERT INTO documento (prefeitura_id,id,projeto_id,nome_original,chave_r2,tipo_mime,tamanho_bytes,sha256,enviado_por)
      VALUES (?,?,?,'arquivo fictício.pdf',?,'application/pdf',12,?,?)`).run(prefeitura, id, projeto, id, '0'.repeat(64), EMAIL);
    return id;
  };
  return { ...local, central, usuario, env, equipe, comPerfil, doc };
}

test('checklist: concorrência, referência, isolamento, arquivamento e eventos no mesmo lote', async (t) => {
  const { equipe, comPerfil, sqlite, doc } = await contexto(t);
  const editor = comPerfil('editor');
  assert.equal((await iniciar(editor, 'P-900', MODELO, EMAIL)).status, 200);
  const [c] = await checklistsDoProjeto(equipe, 'P-900');
  assert.ok(c);
  assert.equal((await iniciar(editor, 'P-900', MODELO, EMAIL)).status, 409);
  const documento = doc(P, 'P-900');
  const r = formulario({ situacao: 'atende', documento_id: documento });
  const resultados = await Promise.all([responder(editor, c.id, 1, 0, r), responder(editor, c.id, 1, 0, r)]);
  assert.deepEqual(resultados.sort((a, b) => a.status - b.status), [{ status: 200 }, { status: 409, erro: ITEM_MUDOU }]);
  assert.equal((await lerChecklist(equipe, c.id))?.resumo.atende, 1);
  for (const d of [doc(P, 'P-901'), doc(2, 'P-900'), 'inválido']) {
    assert.deepEqual(await responder(editor, c.id, 1, 1, formulario({ situacao: 'atende', documento_id: d })),
      { status: 404, erro: NAO_ENCONTRADO });
  }
  const outra = { ...equipe, prefeitura: 2 };
  assert.equal(await lerChecklist(outra, c.id), null);
  assert.deepEqual(await checklistsDoProjeto(outra, 'P-900'), []);
  for (const erro of [await arquivar(equipe, c.id, 'Troca', 'P-901', EMAIL), await arquivar(outra, c.id, 'Troca', 'P-900', EMAIL),
    await responder(outra, c.id, 1, 1, r), await responder(editor, c.id, 100, 0, r)]) {
    assert.deepEqual(erro, { status: 404, erro: NAO_ENCONTRADO });
  }
  sqlite.prepare("UPDATE documento SET removido_em = '2026-12-10T12:00:00Z', removido_por = ? WHERE prefeitura_id = ? AND id = ?")
    .run(EMAIL, P, documento);
  assert.deepEqual((await lerChecklist(equipe, c.id))?.resumo.docRemovido, [1]);
  assert.deepEqual((await checklistsDoProjeto(equipe, 'P-900'))[0]?.resumo.docRemovido, [1]);
  assert.deepEqual(await responder(editor, c.id, 1, 1, r),
    { status: 409, erro: 'O documento escolhido foi removido ou não é deste projeto. Escolha outro.' });
  assert.equal((await responder(comPerfil('leitura'), c.id, 1, 1, r)).status, 403);
  assert.equal((await arquivar(editor, c.id, 'Troca', 'P-900', EMAIL)).status, 403);
  assert.equal((await arquivar(equipe, c.id, 'Troca', 'P-900', EMAIL)).status, 200);
  assert.deepEqual(await responder(editor, c.id, 1, 1, formulario({ situacao: 'pendente' })), { status: 409, erro: ARQUIVADO });
  assert.deepEqual(await arquivar(equipe, c.id, 'Outra', 'P-900', EMAIL), { status: 409, erro: ARQUIVADO });
  const eventos = sqlite.prepare('SELECT tipo, autor, descricao, motivo, origem FROM evento_projeto ORDER BY rowid').all();
  assert.deepEqual(eventos.map((e) => ({ ...e })), [
    { tipo: 'checklist_iniciado', autor: EMAIL, descricao: 'Checklist ETP v1', motivo: null, origem: 'cadastro' },
    { tipo: 'checklist_arquivado', autor: EMAIL, descricao: 'Checklist ETP v1', motivo: 'Troca', origem: 'cadastro' },
  ]);
});

test('modelos: gestor versiona, corrida desfaz o lote, somente versão mais nova pode reativar', async (t) => {
  const { equipe, comPerfil } = await contexto(t);
  const campos = formulario({ acao: 'salvar', modelo: MODELO, nome: 'etp', tipo_codigo: 'etp', itens: 'Verificação fictícia; lei; guia' });
  assert.equal((await gravarModelo(comPerfil('editor'), campos)).status, 403);
  const r = await Promise.all([gravarModelo(equipe, campos), gravarModelo(equipe, campos)]);
  assert.deepEqual(r.sort((a, b) => a.status - b.status), [{ status: 200 }, { status: 409, erro: MODELOS_MUDARAM }]);
  const modelos = (await lerModelos(equipe)).filter((m) => m.chave_nome === 'etp');
  assert.deepEqual(modelos.map((m) => [m.versao, m.ativo]), [[2, 1], [1, 0]]);
  assert.equal(modelos[0]?.itens[0]?.orientacao, 'guia');
  assert.deepEqual(await gravarModelo(equipe, formulario({ acao: 'ativar', modelo: MODELO })),
    { status: 409, erro: 'Há uma versão mais nova deste modelo. Reative a mais recente.' });

  const maisNovo = modelos[0]!.id;
  const concorrente: BancoD1 = {
    ...equipe.db,
    async batch(lote) {
      await gravarModelo(equipe, formulario({ acao: 'desativar', modelo: maisNovo }));
      return equipe.db.batch(lote);
    },
  };
  campos.set('modelo', maisNovo);
  assert.deepEqual(await gravarModelo({ ...equipe, db: concorrente }, campos), { status: 409, erro: MODELOS_MUDARAM });
  assert.deepEqual((await lerModelos(equipe)).filter((m) => m.chave_nome === 'etp').map((m) => [m.versao, m.ativo]), [[2, 0], [1, 0]]);
  assert.equal((await gravarModelo(equipe, formulario({ acao: 'ativar', modelo: maisNovo }))).status, 200);
  assert.equal((await gravarModelo(equipe, formulario({ acao: 'salvar', nome: 'Peça fictícia', itens: 'Conferir' }))).status, 200);
  assert.equal((await gravarModelo(equipe, formulario({ acao: 'salvar', nome: 'Outra peça', tipo_codigo: 'mapa_riscos', itens: 'Conferir' }))).status, 400);
  assert.equal((await gravarModelo(equipe, formulario({ acao: 'salvar', modelo: 'sug-mapa-riscos-v1',
    nome: 'Mapa de riscos', tipo_codigo: 'mapa_riscos', itens: 'Conferir' }))).status, 200);
});

test('modelo novo: nome existente retorna 400 e colisão em corrida retorna 409', async (t) => {
  const { equipe } = await contexto(t);
  const novo = (nome: string) => formulario({ acao: 'salvar', nome, itens: 'Conferir' });
  const duplicado = { status: 400, erro: 'Já existe um modelo com este nome. Edite-o ou reative a versão mais recente.' };
  assert.deepEqual(await gravarModelo(equipe, novo(' ETP ')), duplicado);
  assert.equal((await gravarModelo(equipe, formulario({ acao: 'desativar', modelo: MODELO }))).status, 200);
  assert.deepEqual(await gravarModelo(equipe, novo(' ETP ')), duplicado);

  const resultados = await Promise.all([gravarModelo(equipe, novo('Peça fictícia')), gravarModelo(equipe, novo('Peça fictícia'))]);
  assert.deepEqual(resultados.sort((a, b) => a.status - b.status), [{ status: 200 }, { status: 409, erro: MODELOS_MUDARAM }]);
});

test('POST: origem, perfil central vigente, formato, tamanho e limite antes da ação', async (t) => {
  const { central, usuario, env } = await contexto(t);
  const origem = 'https://exemplo.invalid';
  const req = (body = 'acao=responder', headers: Record<string, string> = {}) => new Request(origem + '/plataforma/checklist/', {
    method: 'POST', body, headers: { origin: origem, 'content-type': 'application/x-www-form-urlencoded',
      'content-length': String(new TextEncoder().encode(body).length), ...headers },
  });
  const limite = criarLimitadorMemoria();
  assert.deepEqual(await pedidoChecklist(req(), {}, usuario, false, 'editar_projeto', limite),
    { status: 503, erro: INDISPONIVEL });
  const postar = (r: Request, acao: 'editar_projeto' | 'aprovar_etapa' | 'gerir_checklists' = 'editar_projeto') =>
    pedidoChecklist(r, env, usuario, true, acao, limite);
  central.sqlite.exec("UPDATE usuario SET perfil='leitura' WHERE id='teste'");
  assert.equal((await postar(req()) as { status: number }).status, 403);
  assert.ok('equipe' in await equipeParaLeitura(env, usuario, true));
  assert.equal((await equipeParaLeitura(env, usuario, true, 'gerir_checklists') as { status: number }).status, 403);
  central.sqlite.exec("UPDATE usuario SET perfil='editor' WHERE id='teste'");
  assert.ok('campos' in await postar(req()));
  assert.equal((await postar(req(), 'aprovar_etapa') as { status: number }).status, 403);
  assert.equal((await postar(req(), 'gerir_checklists') as { status: number }).status, 403);
  assert.equal((await postar(req('', { origin: 'https://outra.invalid' })) as { status: number }).status, 403);
  assert.equal((await postar(req('', { 'content-type': 'application/json' })) as { status: number }).status, 415);
  assert.equal((await postar(req('x'.repeat(65_537))) as { status: number }).status, 413);
  central.sqlite.exec("UPDATE usuario SET perfil='gestor' WHERE id='teste'");
  const novaJanela = criarLimitadorMemoria({ agora: () => 0 });
  for (let i = 0; i < 30; i++) {
    assert.ok('campos' in await pedidoChecklist(req(), env, usuario, true, 'gerir_checklists', novaJanela));
  }
  assert.equal((await pedidoChecklist(req(), env, usuario, true, 'gerir_checklists', novaJanela) as { status: number }).status, 429);
  central.sqlite.exec("UPDATE usuario SET ativo=0 WHERE id='teste'");
  assert.equal((await equipeParaLeitura(env, usuario, true) as { status: number }).status, 403);
});

test('lote de modelos: mensagem específica precede concorrência e erro inesperado é 500', async (t) => {
  const { equipe } = await contexto(t);
  const campos = formulario({ acao: 'salvar', nome: 'Peça fictícia', itens: 'Conferir' });
  for (const [mensagem, esperado] of [
    ['Limite de 2000 modelos de checklist', { status: 409, erro: 'A prefeitura chegou ao limite de 2000 versões de modelos de checklist.' }],
    ['UNIQUE constraint failed: checklist_modelo.prefeitura_id, checklist_modelo.chave_nome', { status: 409, erro: MODELOS_MUDARAM }],
    ['Detalhe interno do banco', { status: 500, erro: 'Não foi possível gravar. Tente de novo.' }],
  ] as const) {
    const db: BancoD1 = { ...equipe.db, async batch() { throw new Error(mensagem); } };
    assert.deepEqual(await gravarModelo({ ...equipe, db }, campos), esperado);
  }
});
