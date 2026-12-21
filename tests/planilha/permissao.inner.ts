// Executado em processo filho (ver permissao.test.ts). Dados fictícios: o Excel nunca mostra o que o CSV esconde.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import ExcelJS from 'exceljs';
import { env } from '../login/stub-cloudflare-workers.mjs';
import { bancoTeste } from '../helpers/d1.ts';
import { gravarCronograma } from '../../src/lib/cronograma/edicao.ts';
import { repositorioD1ParaTestes } from '../../src/lib/repositorio/index.ts';
import type { Perfil, Usuario } from '../../src/lib/usuarios/tipos.ts';

const pref = 5208707;
const agora = '2026-12-10T12:00:00.000Z';
const usuario = (id: string, perfil: Perfil, nome: string): Usuario => ({
  id, perfil, nome, prefeitura_id: pref, ativo: true, email: `${id}@exemplo.invalid`, cargo: null, criado_em: '', atualizado_em: '',
});
const admin = usuario('adm', 'admin', 'Administrador Teste');
const gestor = usuario('ges', 'gestor', 'Gestor Teste');
const editor = usuario('edi', 'editor', 'Pessoa Editora');
const leitura = usuario('lei', 'leitura', 'Pessoa Leitora');
const alheia = usuario('alh', 'editor', 'Pessoa Alheia');

async function montar(t: TestContext) {
  const { db, sqlite } = bancoTeste();
  const central = bancoTeste('central');
  t.after(() => { sqlite.close(); central.sqlite.close(); });
  let permitir = true;
  Object.assign(env, { DB_CENTRAL: central.db, [`DB_PREFEITURA_${pref}`]: db, LIMITE_API: { async limit() { return { success: permitir }; } } });
  sqlite.prepare("INSERT INTO prefeitura (id,nome,uf) VALUES (?, 'Teste', 'GO')").run(pref);
  for (const u of [admin, gestor, editor, leitura, alheia]) {
    central.sqlite.prepare('INSERT INTO usuario (id,email,nome,perfil,prefeitura_id,ativo) VALUES (?,?,?,?,?,1)')
      .run(u.id, u.email, u.nome, u.perfil, pref);
  }
  sqlite.prepare("INSERT INTO area_equipe (prefeitura_id,id,nome) VALUES (?,'a','Área A'), (?,'b','Área B')").run(pref, pref);
  for (const [u, area] of [[leitura, 'a'], [editor, 'b'], [alheia, 'b']] as const) {
    sqlite.prepare('INSERT INTO membro_area(prefeitura_id,id,usuario_id,area_id,desde,definido_por) VALUES (?,?,?,?,?,?)')
      .run(pref, u.id, u.id, area, agora, admin.id);
  }
  sqlite.prepare("INSERT INTO chefia_area (prefeitura_id,id,usuario_id,area_id,desde,definido_por) VALUES (?,'c',?,'a',?,?)")
    .run(pref, gestor.id, agora, admin.id);
  const repo = { ...repositorioD1ParaTestes(db, pref), prefeituraId: pref };
  const p = await repo.criarProjeto({ nome: 'Obra fictícia', orgao: 'Unidade teste' }, admin.email);
  assert.ok(p.ok);
  const c = await repo.criarCronograma!({ projeto_id: p.projeto.id, titulo: 'Teste' }, { autor: admin.email, agora });
  assert.ok(c.ok);
  let revisao = 0;
  const gravar = async (corpo: object) => {
    const r = await gravarCronograma({ usuario: admin, repositorio: repo, central: central.db }, c.id, { revisao, ...corpo },
      { agora, hoje: '2026-12-10' });
    assert.ok(r.ok, JSON.stringify(r));
    revisao = r.revisao;
    return r;
  };
  for (const [u, nome] of [[leitura, 'Tarefa da leitora'], [editor, 'Tarefa da editora'], [alheia, '=HYPERLINK("x")']] as const) {
    const r = await gravar({ acao: 'incluir_tarefa', para_usuario_id: u.id, tarefa: { nome, fase: 'Fase teste', fim_previsto: '2026-12-09' } });
    await gravar({ acao: 'incluir_recurso', tarefa_id: (r as { tarefa_id?: string }).tarefa_id, recurso: { tipo: 'financeiro', descricao: 'Recurso fictício', valor_estimado: '120,50' } });
  }
  sqlite.prepare("UPDATE etapa_cronograma SET inicio_real = '2026-12-01', duracao_prevista = 3").run();
  return { sqlite, repo, cronograma: c.id, limitar: () => { permitir = false; } };
}

type Rota = (c: unknown) => Promise<Response>;
const rota = async (caminho: string) => (await import(caminho)).GET as Rota;

/** Lê o CSV gerado por celula(): tudo entre aspas, ';' e CRLF. */
function linhasCsv(texto: string): string[][] {
  const linhas: string[][] = [[]];
  for (const m of texto.replace(/^﻿/, '').matchAll(/"((?:[^"]|"")*)"(;|\r\n)/g)) {
    linhas.at(-1)!.push(m[1].replaceAll('""', '"'));
    if (m[2] === '\r\n') linhas.push([]);
  }
  linhas.pop();
  return linhas;
}

/** Célula a célula: o Excel tem exatamente o que o CSV tem, nem mais nem menos. */
async function iguais(csv: Response, xlsx: Response, rotulo: string): Promise<string> {
  assert.equal(csv.status, 200, rotulo);
  assert.equal(xlsx.status, 200, rotulo);
  const linhas = linhasCsv(await csv.text());
  const bytes = Buffer.from(await xlsx.arrayBuffer());
  const livro = new ExcelJS.Workbook();
  await livro.xlsx.load(bytes as unknown as ExcelJS.Buffer);
  assert.equal(livro.worksheets.length, 1);
  const aba = livro.worksheets[0];
  assert.equal(aba.rowCount, linhas.length, rotulo);
  linhas.forEach((linha, i) => {
    for (let j = 0; j < Math.max(linha.length, aba.columnCount); j++) {
      const v = aba.getRow(i + 1).getCell(j + 1).value;
      const c = linha[j] ?? '';
      if (typeof v === 'number') assert.equal(v, Number(c.replace(',', '.')), `${rotulo} L${i + 1}C${j + 1}`);
      else assert.equal(v ?? '', /^'\s*[=+\-@]/.test(c) ? c.slice(1) : c, `${rotulo} L${i + 1}C${j + 1}`);
    }
  });
  // ZIP sem compressão: o texto bruto do arquivo também pode ser conferido.
  return bytes.toString('utf8');
}

const FILTROS = ['', 'pessoa=id:edi', 'pessoa=id:alh&metrica=abertas', 'metrica=urgente', 'alerta=1', 'area=b', 'propria=1', 'pessoa=Pessoa%20Alheia'];

test('Responsáveis: Excel igual ao CSV em todos os perfis e filtros, sem nomes alheios para os restritos', async (t) => {
  const f = await montar(t);
  const csv = await rota('../../src/pages/plataforma/gestao-responsaveis/csv.ts');
  const xlsx = await rota('../../src/pages/plataforma/gestao-responsaveis/xlsx.ts');
  const pedir = (r: Rota, u: Usuario | null, q: string) =>
    r({ locals: { usuario: u, repositorio: f.repo }, url: new URL(`http://127.0.0.1/plataforma/gestao-responsaveis/xlsx/?${q}`) });
  for (const u of [admin, gestor, editor, leitura]) {
    for (const q of FILTROS) {
      const bruto = await iguais(await pedir(csv, u, q), await pedir(xlsx, u, q), `${u.perfil} ?${q}`);
      if (u === leitura) assert.doesNotMatch(bruto, /Pessoa Editora|Pessoa Alheia/, q);
      if (u === editor) assert.doesNotMatch(bruto, /Pessoa Leitora|Pessoa Alheia/, q);
      if (u === gestor) assert.doesNotMatch(bruto, /Pessoa Editora|Pessoa Alheia/, q);
    }
  }
  // O teste enxerga os nomes quando o perfil pode vê-los.
  assert.match(await (await pedir(xlsx, admin, '')).text(), /Pessoa Alheia/);

  const antes = () => Number(f.sqlite.prepare("SELECT count(*) AS n FROM evento_sistema WHERE tipo = 'csv_pessoas_gerado'").get()!.n);
  const n = antes();
  assert.equal((await pedir(xlsx, leitura, '')).status, 200);
  assert.equal(antes(), n + 1);
  assert.match(String(f.sqlite.prepare("SELECT descricao FROM evento_sistema WHERE descricao LIKE 'Excel %' LIMIT 1").get()!.descricao), /^Excel por pessoa gerado por /);
  assert.equal((await pedir(xlsx, null, '')).status, 403);
  assert.equal((await pedir(xlsx, { ...leitura, ativo: false }, '')).status, 403);
  f.limitar();
  assert.equal((await pedir(csv, leitura, '')).status, 429);
  assert.equal((await pedir(xlsx, leitura, '')).status, 429);
  assert.equal(antes(), n + 1);
});

test('Envolvidos e recursos: Excel igual ao CSV, com o Responsável em branco para quem não pode ver', async (t) => {
  const f = await montar(t);
  const csv = await rota('../../src/pages/plataforma/cronograma/recursos-csv/[id].ts');
  const xlsx = await rota('../../src/pages/plataforma/cronograma/recursos-xlsx/[id].ts');
  const pedir = (r: Rota, u: Usuario | null) => r({ locals: { usuario: u, repositorio: f.repo }, params: { id: f.cronograma } });
  for (const u of [admin, gestor, editor, leitura]) {
    const bruto = await iguais(await pedir(csv, u), await pedir(xlsx, u), u.perfil);
    if (u === leitura || u === editor) assert.doesNotMatch(bruto, /Pessoa (Editora|Leitora|Alheia)/, u.perfil);
    if (u === gestor) assert.doesNotMatch(bruto, /Pessoa (Editora|Alheia)/);
  }
  assert.match(await (await pedir(xlsx, admin)).text(), /Pessoa Alheia/);
  assert.equal((await pedir(xlsx, null)).status, 403);
  f.limitar();
  assert.equal((await pedir(xlsx, admin)).status, 429);
  assert.equal((await pedir(xlsx, leitura)).status, 200); // sem dado por pessoa, não grava nem conta (igual ao CSV)
});
