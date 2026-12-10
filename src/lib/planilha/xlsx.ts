// Gerador próprio e pequeno de planilha .xlsx (ZIP sem compressão + XML), usado nas mesmas exportações do CSV.
// Funções puras, usadas no servidor e no navegador. Texto sempre como inlineStr (nunca fórmula); número como número.

/** Número com texto próprio no CSV (vírgula decimal). `numero` usa ponto; `dinheiro` mostra duas casas na planilha. */
export interface Decimal { numero: string; csv: string; dinheiro?: boolean }
export type Celula = string | number | Decimal | null | undefined;
/** A primeira linha é o cabeçalho. A mesma tabela alimenta o CSV e o XLSX. */
export type Tabela = Celula[][];

export const TIPO_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const nomeXlsx = (nomeCsv: string): string => nomeCsv.replace(/\.csv$/, '') + '.xlsx';

const ESTILO = { normal: 0, cabecalho: 1, dinheiro: 2, textoComSinal: 3 } as const;
const LIMITE_CELULA = 32767;
// Fora do XML 1.0: caracteres de controle (menos tabulação e quebras de linha), substitutos soltos, U+FFFE e U+FFFF.
const INVALIDOS = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;

export function escaparXml(v: string): string {
  return v.replace(INVALIDOS, '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll('\r', '&#13;');
}

function textoDaCelula(v: string): string {
  let s = v.replace(INVALIDOS, '').slice(0, LIMITE_CELULA).replace(INVALIDOS, ''); // o corte pode partir um emoji ao meio
  // O Excel lê "_xHHHH_" como caractere codificado; o sublinhado é codificado para o texto aparecer como foi escrito.
  s = s.replace(/_(?=x[0-9A-Fa-f]{4}_)/g, '_x005F_');
  return escaparXml(s);
}

export function coluna(i: number): string {
  let n = i + 1;
  let s = '';
  while (n > 0) {
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function xmlCelula(v: Celula, ref: string, cabecalho: boolean): string {
  if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"><v>${v}</v></c>`;
  if (v !== null && typeof v === 'object') {
    if (/^-?\d+(\.\d+)?$/.test(v.numero)) return `<c r="${ref}"${v.dinheiro ? ` s="${ESTILO.dinheiro}"` : ''}><v>${v.numero}</v></c>`;
    v = v.csv;
  }
  const s = String(v ?? '');
  if (s === '') return '';
  // quotePrefix: continua texto mesmo que a pessoa edite a célula no Excel.
  const estilo = cabecalho ? ESTILO.cabecalho : /^\s*[=+\-@＝＋－＠]|^[\t\r\n]/.test(s) ? ESTILO.textoComSinal : ESTILO.normal;
  return `<c r="${ref}"${estilo ? ` s="${estilo}"` : ''} t="inlineStr"><is><t xml:space="preserve">${textoDaCelula(s)}</t></is></c>`;
}

const larguraDe = (v: Celula): number => (v !== null && typeof v === 'object' ? v.csv.length : String(v ?? '').length);

function xmlAba(tabela: Tabela): string {
  const colunas = tabela.reduce((m, l) => Math.max(m, l.length), 1);
  const larguras = Array.from({ length: colunas }, (_, i) => Math.min(60, Math.max(10, tabela.reduce((m, l) => Math.max(m, larguraDe(l[i])), 0) + 2)));
  const linhas = tabela.map((l, n) => `<row r="${n + 1}">${l.map((v, i) => xmlCelula(v, coluna(i) + (n + 1), n === 0)).join('')}</row>`).join('');
  return `${XML}<worksheet xmlns="${NS}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    + `<cols>${larguras.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${linhas}</sheetData></worksheet>`;
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_PACOTE = 'http://schemas.openxmlformats.org/package/2006/relationships';
const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

const TIPOS = `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${MIME}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${MIME}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${MIME}.styles+xml"/></Types>`;
const RELS = `${XML}<Relationships xmlns="${NS_PACOTE}"><Relationship Id="rId1" Type="${NS_REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
const RELS_LIVRO = `${XML}<Relationships xmlns="${NS_PACOTE}"><Relationship Id="rId1" Type="${NS_REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${NS_REL}/styles" Target="styles.xml"/></Relationships>`;
const ESTILOS = `${XML}<styleSheet xmlns="${NS}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" quotePrefix="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

const TABELA_CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
export function crc32(dados: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of dados) c = TABELA_CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** ZIP sem compressão (método 0), com data fixa para o mesmo conteúdo gerar o mesmo arquivo. */
function zip(arquivos: [string, string][]): Uint8Array<ArrayBuffer> {
  const codificar = new TextEncoder();
  const itens = arquivos.map(([nome, conteudo]) => {
    const n = codificar.encode(nome);
    const d = codificar.encode(conteudo);
    return { n, d, crc: crc32(d) };
  });
  const tamanho = itens.reduce((s, i) => s + 30 + 46 + 2 * i.n.length + i.d.length, 22);
  const saida = new Uint8Array(tamanho);
  const v = new DataView(saida.buffer);
  let p = 0;
  const u16 = (x: number) => { v.setUint16(p, x, true); p += 2; };
  const u32 = (x: number) => { v.setUint32(p, x, true); p += 4; };
  const bytes = (b: Uint8Array) => { saida.set(b, p); p += b.length; };
  // Campos comuns aos dois cabeçalhos: versão, marcas (UTF-8), método, hora, data (01/01/1980), CRC e tamanhos.
  const comum = (i: (typeof itens)[number]) => {
    u16(20); u16(0x0800); u16(0); u16(0); u16(0x0021); u32(i.crc); u32(i.d.length); u32(i.d.length); u16(i.n.length); u16(0);
  };
  const posicoes = itens.map((i) => {
    const posicao = p;
    u32(0x04034b50); comum(i); bytes(i.n); bytes(i.d);
    return posicao;
  });
  const inicio = p;
  itens.forEach((i, k) => {
    u32(0x02014b50); u16(20); comum(i); u16(0); u16(0); u16(0); u32(0); u32(posicoes[k]); bytes(i.n);
  });
  const fim = p;
  u32(0x06054b50); u16(0); u16(0); u16(itens.length); u16(itens.length); u32(fim - inicio); u32(inicio); u16(0);
  return saida;
}

export function gerarXlsx(tabela: Tabela, aba = 'Dados'): Uint8Array<ArrayBuffer> {
  const nomeAba = aba.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31).trim() || 'Dados';
  const livro = `${XML}<workbook xmlns="${NS}" xmlns:r="${NS_REL}"><sheets><sheet name="${escaparXml(nomeAba)}" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  return zip([
    ['[Content_Types].xml', TIPOS],
    ['_rels/.rels', RELS],
    ['xl/workbook.xml', livro],
    ['xl/_rels/workbook.xml.rels', RELS_LIVRO],
    ['xl/styles.xml', ESTILOS],
    ['xl/worksheets/sheet1.xml', xmlAba(tabela)],
  ]);
}
