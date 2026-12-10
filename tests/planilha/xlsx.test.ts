// Exportação em Excel: estrutura do ZIP, CRC, leitura por biblioteca independente (exceljs), fórmulas, caracteres e permissão.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32 as crcDoNode } from 'node:zlib';
import ExcelJS from 'exceljs';
import { coluna, gerarXlsx, nomeXlsx, TIPO_XLSX, type Tabela } from '../../src/lib/planilha/xlsx.ts';
import { respostaExportacao } from '../../src/lib/planilha/resposta.ts';
import { paraCsvTabela } from '../../src/lib/log/visoes.ts';
import { GET as inconsistenciasXlsx } from '../../src/pages/plataforma/gestao-inconsistencias/xlsx.ts';
import { GET as inconsistenciasCsv } from '../../src/pages/plataforma/gestao-inconsistencias/csv.ts';
import type { Perfil, Usuario } from '../../src/lib/usuarios/index.ts';

process.env.GOVNEXA_EXEMPLO = '1';

/** Lê o ZIP pelo diretório central e confere cabeçalhos, tamanhos e CRC de cada arquivo. */
function abrirZip(b: Uint8Array): Map<string, string> {
  const d = Buffer.from(b);
  const fim = d.length - 22;
  assert.equal(d.readUInt32LE(fim), 0x06054b50, 'fim do diretório central');
  const total = d.readUInt16LE(fim + 10);
  let p = d.readUInt32LE(fim + 16);
  assert.equal(p + d.readUInt32LE(fim + 12), fim);
  const arquivos = new Map<string, string>();
  for (let i = 0; i < total; i++) {
    assert.equal(d.readUInt32LE(p), 0x02014b50);
    assert.equal(d.readUInt16LE(p + 10), 0, 'sem compressão');
    const crc = d.readUInt32LE(p + 16), tamanho = d.readUInt32LE(p + 20), n = d.readUInt16LE(p + 28), local = d.readUInt32LE(p + 42);
    const nome = d.toString('utf8', p + 46, p + 46 + n);
    assert.equal(d.readUInt32LE(local), 0x04034b50);
    assert.equal(d.readUInt32LE(local + 14), crc);
    assert.equal(d.readUInt32LE(local + 18), tamanho);
    const inicio = local + 30 + d.readUInt16LE(local + 26) + d.readUInt16LE(local + 28);
    const dados = d.subarray(inicio, inicio + tamanho);
    assert.equal(crcDoNode(dados), crc, `CRC de ${nome}`);
    arquivos.set(nome, dados.toString('utf8'));
    p += 46 + n;
  }
  return arquivos;
}

async function planilha(b: Uint8Array): Promise<ExcelJS.Worksheet> {
  const livro = new ExcelJS.Workbook();
  await livro.xlsx.load(Buffer.from(b) as unknown as ExcelJS.Buffer);
  return livro.worksheets[0];
}

test('XLSX: partes obrigatórias, CRC conferido e XML sem fórmula', () => {
  const arquivos = abrirZip(gerarXlsx([['A'], ['texto']], 'Aba'));
  assert.deepEqual([...arquivos.keys()], ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml']);
  for (const xml of arquivos.values()) assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"'));
  assert.ok(!arquivos.get('xl/worksheets/sheet1.xml')!.includes('<f>'));
});

test('XLSX: sinal de fórmula fica como texto, sem alterar o valor', async () => {
  const perigosos = ['=1+1', '+SOMA(A1)', '-2', '@cmd', ' =HYPERLINK("https://externo.example")', '\t=1', '\r=1', '＝1'];
  const aba = await planilha(gerarXlsx([['Valor'], ...perigosos.map((p) => [p])]));
  perigosos.forEach((p, i) => {
    const c = aba.getCell(`A${i + 2}`);
    assert.equal(c.type, ExcelJS.ValueType.String, JSON.stringify(p));
    assert.equal(c.formula, undefined);
    // O leitor normaliza a quebra de linha do XML; o retorno é preservado por &#13;.
    assert.equal(c.value, p);
  });
  assert.match(abrirZip(gerarXlsx([['v'], ['=1']])).get('xl/styles.xml')!, /quotePrefix="1"/);
});

test('XLSX: caracteres especiais, controles inválidos, número e dinheiro', async () => {
  const tabela: Tabela = [
    ['Texto', 'Número', 'Valor', 'Vazio'],
    ['Ação <b> & "aspas" \'x\' ]]> _x0041_ 😀\nlinha', 42, { numero: '1234.50', csv: '1234,50', dinheiro: true }, null],
    ['a\u0000b\u0008c\u000Bd\uD800e￿f', 0, '', ''],
  ];
  const aba = await planilha(gerarXlsx(tabela, 'Aba: [teste]/?*\\ com nome grande demais para o Excel'));
  assert.ok(aba.name.length <= 31 && !/[\\/?*[\]:]/.test(aba.name));
  // O exceljs não decodifica _x005F_ (o Excel decodifica); confere o XML e o restante do texto.
  assert.equal(aba.getCell('A2').value, 'Ação <b> & "aspas" \'x\' ]]> _x005F_x0041_ 😀\nlinha');
  assert.equal(aba.getCell('B2').value, 42);
  assert.equal(aba.getCell('C2').value, 1234.5);
  assert.equal(aba.getCell('C2').numFmt, '#,##0.00');
  assert.equal(aba.getCell('D2').value, null);
  assert.equal(aba.getCell('A3').value, 'abcdef');
  assert.equal(aba.getCell('B3').value, 0);
  assert.equal(aba.getRow(1).getCell(1).font?.bold, true);
  assert.equal(coluna(0) + coluna(25) + coluna(26) + coluna(701) + coluna(702), 'AZAAZZAAA');
});

test('resposta: mesma tabela nos dois formatos, anexo com nome seguro e tipo correto', async () => {
  const tabela: Tabela = [['A', 'B'], ['x', { numero: '2.5', csv: '2,5' }]];
  const r = respostaExportacao('xlsx', tabela, 'x-2026-01-01.csv', 'x', { 'Cache-Control': 'private, no-store' });
  assert.equal(r.headers.get('Content-Type'), TIPO_XLSX);
  assert.equal(r.headers.get('Content-Disposition'), 'attachment; filename="x-2026-01-01.xlsx"');
  assert.equal(r.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(r.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal((await planilha(new Uint8Array(await r.arrayBuffer()))).getCell('B2').value, 2.5);
  assert.equal(paraCsvTabela(tabela), '"A";"B"\r\n"x";"2,5"\r\n');
  assert.equal(nomeXlsx('a.csv'), 'a.xlsx');
});

const usuario = (perfil: Perfil, ativo = true): Usuario => ({ id: `u-${perfil}`, email: `${perfil}@exemplo.invalid`, nome: perfil, cargo: null, perfil, prefeitura_id: 5208707, ativo, criado_em: '', atualizado_em: '' });
const chamar = (rota: unknown, u: Usuario | null) => (rota as (c: unknown) => Promise<Response>)({ locals: { usuario: u }, url: new URL('http://127.0.0.1/plataforma/gestao-inconsistencias/xlsx/') });

test('Excel de inconsistências: 403 ao perfil leitura, sem sessão e a conta inativa', async () => {
  for (const u of [usuario('leitura'), null, usuario('admin', false)]) {
    const r = await chamar(inconsistenciasXlsx, u);
    assert.equal(r.status, 403);
    assert.equal(await r.text(), 'Sem permissão.');
    assert.equal(r.headers.get('Content-Disposition'), null);
  }
});

test('Excel de inconsistências: mesmas linhas do CSV', async () => {
  const x = await chamar(inconsistenciasXlsx, usuario('editor'));
  const c = await chamar(inconsistenciasCsv, usuario('editor'));
  assert.equal(x.status, 200);
  assert.match(x.headers.get('Content-Disposition') ?? '', /^attachment; filename="inconsistencias-govnexa-\d{4}-\d{2}-\d{2}\.xlsx"$/);
  const aba = await planilha(new Uint8Array(await x.arrayBuffer()));
  const linhasCsv = (await c.text()).replace(/^﻿/, '').split('\r\n').filter(Boolean);
  assert.equal(aba.rowCount, linhasCsv.length);
  assert.equal(aba.getCell('A1').value, 'Órgão');
});
