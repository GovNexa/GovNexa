// Gera docs/whatsapp/banco-perguntas.md a partir de docs/whatsapp/banco-perguntas.json (a fonte única).
// Uso: node scripts/banco-perguntas-md.mjs  (o teste tests/whatsapp/banco-perguntas.test.ts confere que o .md está em dia)
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const CAMINHO_JSON = fileURLToPath(new URL('../docs/whatsapp/banco-perguntas.json', import.meta.url));
export const CAMINHO_MD = fileURLToPath(new URL('../docs/whatsapp/banco-perguntas.md', import.meta.url));

const SELO = { disponivel: 'Disponível', parcial: 'Parcial', futuro: 'Futuro', recusa: 'Recusa' };

export function lerBanco() {
  return JSON.parse(readFileSync(CAMINHO_JSON, 'utf8'));
}

/** Markdown do banco: resumo, regras e uma seção por tema. */
export function gerarMarkdown(banco) {
  const l = [];
  l.push('# Banco de perguntas e respostas do WhatsApp', '');
  l.push(`> Arquivo gerado por \`scripts/banco-perguntas-md.mjs\` a partir de \`banco-perguntas.json\` (versão ${banco.versao}). Edite o JSON e rode o script; não edite este arquivo à mão.`, '');
  l.push(banco.descricao, '');

  const contagem = Object.fromEntries(Object.keys(banco.situacoes).map((s) => [s, banco.itens.filter((i) => i.situacao === s).length]));
  l.push('## Resumo', '');
  l.push('| Situação | Quantas | O que quer dizer |', '|---|:-:|---|');
  for (const [s, texto] of Object.entries(banco.situacoes)) l.push(`| ${SELO[s]} | ${contagem[s]} | ${texto} |`);
  l.push(`| **Total** | **${banco.itens.length}** | |`, '');

  l.push('## Regras que valem para todas as respostas', '');
  banco.regras.forEach((r, i) => l.push(`${i + 1}. ${r}`));
  l.push('');

  l.push('## Permissões usadas', '');
  l.push('| Permissão | Quem |', '|---|---|');
  for (const [p, texto] of Object.entries(banco.permissoes)) l.push(`| \`${p}\` | ${texto} |`);
  l.push('');

  for (const tema of banco.temas) {
    const itens = banco.itens.filter((i) => i.tema === tema.id);
    l.push(`## ${tema.id}. ${tema.nome}`, '');
    for (const i of itens) {
      l.push(`### ${i.id} · ${i.intencao.replaceAll('_', ' ')} · ${SELO[i.situacao]}`, '');
      l.push(`**Como perguntam:** ${i.perguntas.map((p) => `"${p}"`).join(' · ')}`, '');
      l.push('**Resposta:**', '');
      l.push('```text', i.resposta, '```', '');
      l.push(`**De onde vem:** ${i.fonte}  `);
      l.push(`**Quem pode ver:** ${i.permissao.map((p) => `\`${p}\``).join(', ')}`);
      if (i.observacao) l.push('', `**Cuidado:** ${i.observacao}`);
      l.push('');
    }
  }
  return `${l.join('\n').trimEnd()}\n`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(CAMINHO_MD, gerarMarkdown(lerBanco()));
  console.log(`Gerado ${CAMINHO_MD}`);
}
