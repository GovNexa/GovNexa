// Resposta de download das exportações (CSV e XLSX saem da mesma tabela).
import { paraCsvTabela } from '../log/visoes.ts';
import { gerarXlsx, nomeXlsx, TIPO_XLSX, type Tabela } from './xlsx.ts';

export type Formato = 'csv' | 'xlsx';

export function respostaExportacao(formato: Formato, tabela: Tabela, nomeCsv: string, aba: string, cabecalhos: Record<string, string>): Response {
  const csv = formato === 'csv';
  // No CSV, a marca inicial (BOM) faz o Excel abrir o arquivo em UTF-8; o código-fonte continua sem BOM.
  return new Response(csv ? `\uFEFF${paraCsvTabela(tabela)}` : gerarXlsx(tabela, aba), {
    headers: {
      ...cabecalhos,
      ...(csv ? {} : { 'X-Content-Type-Options': 'nosniff' }),
      'Content-Type': csv ? 'text/csv; charset=utf-8' : TIPO_XLSX,
      'Content-Disposition': `attachment; filename="${csv ? nomeCsv : nomeXlsx(nomeCsv)}"`,
    },
  });
}
