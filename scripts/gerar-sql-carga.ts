// Gera SQL de carga local para PostgreSQL (padrão) ou D1/SQLite (--dialeto sqlite);
// o arquivo gerado contém dados da prefeitura e NÃO vai para o repositório.
//   node scripts/gerar-sql-carga.ts --dados <pasta> --saida <arquivo.sql> [--nome "Goiânia"] [--uf GO] [--dialeto postgres|sqlite] [--sem-historico]
// A pasta pode ter carteira.json (e cronogramas.json, historico.json) direto nela ou em carteira/, cronogramas/ e historico/.
// Histórico: registros de projeto presentes na carteira vão para evento_projeto; os demais (carga da planilha, projetos
// retirados) vão para evento_sistema. Os dois são imutáveis: ON CONFLICT (id) DO NOTHING (rodar de novo não duplica).
// Escape: texto entre aspas simples DUPLICANDO as aspas simples (padrão SQL; com standard_conforming_strings=on,
// que é o padrão do PostgreSQL, a barra invertida é literal). Caractere NUL é recusado. jsonb = literal escapado + ::jsonb;
// arrays = ARRAY[...]::text[]. Tudo em uma transação, idempotente (ON CONFLICT ... DO UPDATE).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { texto } from '../src/lib/carteira/cadastro.ts';
import { COLUNAS_EDITAVEIS, ID_CONTRATACAO, ID_MARCO, ID_PROJETO_LIGADO, MAX_MARCOS, dataIsoValida, hojeBrasilia, normalizarCampos } from '../src/lib/contratacoes/regras.ts';
import type { Carteira } from '../src/lib/carteira/tipos.ts';
import type { Cronogramas } from '../src/lib/cronograma/tipos.ts';
import type { RegistroLog } from '../src/lib/log/tipos.ts';

function arg(nome: string): string | undefined {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const dialeto = arg('dialeto') ?? 'postgres';
if (!['postgres', 'sqlite'].includes(dialeto)) throw new Error('Dialeto inválido.');
const sqlite = dialeto === 'sqlite';
const dados = arg('dados');
const saida = arg('saida');
if (!dados || !saida) {
  console.error('Uso: node scripts/gerar-sql-carga.ts --dados <pasta> --saida <arquivo.sql> [--nome N] [--uf UF]');
  process.exit(1);
}

const achar = (arquivo: string): string | null => {
  const sub = arquivo.replace('.json', '');
  return [join(dados, arquivo), join(dados, sub, arquivo)].find((c) => existsSync(c)) ?? null;
};
const caminhoCarteira = achar('carteira.json');
if (!caminhoCarteira) {
  console.error('carteira.json não encontrada.');
  process.exit(1);
}
const caminhoCrono = achar('cronogramas.json');
const semHistorico = process.argv.includes('--sem-historico'); // rotina de importação: não regrava o histórico da planilha
const caminhoHist = semHistorico ? null : achar('historico.json');

const carteira = JSON.parse(readFileSync(caminhoCarteira, 'utf8')) as Carteira;
const cronogramas = caminhoCrono ? (JSON.parse(readFileSync(caminhoCrono, 'utf8')) as Cronogramas) : null;
const historico = caminhoHist ? (JSON.parse(readFileSync(caminhoHist, 'utf8')) as { registros: RegistroLog[] }).registros : [];
const ibge = carteira.prefeitura_id;
if (!Number.isInteger(ibge)) throw new Error('prefeitura_id inválido.');

function txt(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  const s = String(v);
  if (s.includes('\0')) throw new Error('Texto com caractere NUL não pode ser carregado.');
  return `'${s.replaceAll("'", "''")}'`;
}
function num(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`Número inválido: ${String(v)}`);
  return String(v);
}
const bool = (v: unknown): string => (v === null || v === undefined ? 'NULL' : v ? 'true' : 'false');
const json = (v: unknown): string => (v === null || v === undefined ? 'NULL' : `${txt(JSON.stringify(v))}${sqlite ? '' : '::jsonb'}`);
const arr = (v: string[] | null | undefined): string => sqlite ? txt(JSON.stringify(v ?? [])) : `ARRAY[${(v ?? []).map(txt).join(', ')}]::text[]`;

/** `preservar`: colunas gravadas só na inclusão; numa reimportação NÃO são sobrescritas (o sistema, não a planilha, é quem as preenche). */
function upsert(tabela: string, pk: string[], cols: Record<string, string>, preservar: string[] = []): string {
  const nomes = Object.keys(cols);
  const atualiza = nomes.filter((c) => !pk.includes(c) && !preservar.includes(c)).map((c) => `${c} = EXCLUDED.${c}`);
  if (sqlite && tabela === 'projeto') atualiza.push('revisao = projeto.revisao + 1');
  // E20: a carga também sobe a revisão do cronograma (só vale para o não editado na tela); uma gravação baseada em leitura anterior recebe 409.
  if (sqlite && tabela === 'cronograma') atualiza.push('revisao = cronograma.revisao + 1');
  // Projeto cadastrado pela tela (origem.aba = CADASTRO) nunca é sobrescrito pela planilha, mesmo que ela traga o mesmo código.
  const protegeCadastro = sqlite && tabela === 'projeto' ? " WHERE json_extract(projeto.origem, '$.aba') IS NOT 'CADASTRO'"
    // E13: cronograma editado na tela fica congelado para a planilha (cabeçalho e tarefas); só a tela o altera.
    : sqlite && tabela === 'cronograma' ? ' WHERE cronograma.editado_na_tela = 0' : '';
  return (
    `INSERT INTO ${tabela} (${nomes.join(', ')}) VALUES (${nomes.map((c) => cols[c]).join(', ')})\n` +
    `  ON CONFLICT (${pk.join(', ')}) DO UPDATE SET ${atualiza.join(', ')}${protegeCadastro};`
  );
}

const linhas: string[] = ['-- Gerado por scripts/gerar-sql-carga.ts (uso local; não versionar).', ...(sqlite ? [] : ['BEGIN;', `SET app.prefeitura_id = '${ibge}';`])];
linhas.push(upsert('prefeitura', ['id'], { id: num(ibge), nome: txt(arg('nome') ?? `Município ${ibge}`), uf: txt(arg('uf') ?? 'GO') }));

for (const p of carteira.projetos) {
  linhas.push(
    upsert('projeto', ['prefeitura_id', 'id'], {
      prefeitura_id: num(ibge), id: txt(p.id), codigo_legado: num(p.codigo_legado), nome: txt(p.nome), orgao: txt(p.orgao),
      responsavel: txt(p.responsavel), tipo: txt(p.tipo), detalhamento: txt(p.detalhamento), sei: arr(p.sei),
      observacao: txt(p.observacao), macroetapa: txt(p.macroetapa), status_projeto: txt(p.status_projeto), regiao: txt(p.regiao),
      bairro: txt(p.bairro), corredor: txt(p.corredor), origem_valor: txt(p.origem_valor), tem_projeto: bool(p.tem_projeto),
      prioridade: txt(p.prioridade), tipo_contratacao: txt(p.tipo_contratacao), orgao_contratacao: txt(p.orgao_contratacao),
      solicitacoes_financeiras: txt(p.solicitacoes_financeiras), valores: json(p.valores), recurso: json(p.recurso),
      datas: json(p.datas), por_ano: json(p.por_ano), atualizacao: json(p.atualizacao), operacional: json(p.operacional),
      pendencias: arr(p.pendencias), origem: json(p.origem),
      ...(sqlite ? { compromisso: txt(p.compromisso), localizacao: json(p.localizacao) } : {}),
    }, sqlite ? ['compromisso', 'localizacao'] : []),
  );
  if (sqlite && (p.area != null || p.prioritario != null)) {
    // A planilha só preenche. Célula vazia ou coluna ausente mantém o que está no banco. Projeto CADASTRO nunca muda.
    const area = txt(p.area);
    const prioritario = p.prioritario == null ? 'NULL' : p.prioritario ? '1' : '0';
    linhas.push(`UPDATE projeto SET area = CASE WHEN EXISTS (
      SELECT 1 FROM catalogo WHERE prefeitura_id = ${ibge} AND tipo = 'area' AND codigo = ${area} AND ativo = 1
    ) THEN ${area} ELSE area END, prioritario = coalesce(${prioritario}, prioritario), revisao = revisao + 1
    WHERE prefeitura_id = ${ibge} AND id = ${txt(p.id)} AND json_extract(origem, '$.aba') IS NOT 'CADASTRO';`);
  }
}

for (const c of cronogramas?.cronogramas ?? []) {
  linhas.push(
    upsert('cronograma', ['prefeitura_id', 'id'], {
      prefeitura_id: num(ibge), id: txt(c.id), aba: txt(c.aba), titulo: txt(c.titulo), endereco: txt(c.endereco), sei: arr(c.sei),
      projeto_id: txt(c.projeto_id), casamento: txt(c.casamento), pendencias: arr(c.pendencias),
    }),
  );
  if (sqlite) {
    // Etapas que saíram da planilha deixam de existir no banco, EXCETO em cronograma editado na tela (E13: a tela vence a planilha).
    const ids = c.fases.flatMap((f) => f.etapas.map((e) => txt(`${c.id}#${e.ordem}`)));
    linhas.push(
      `DELETE FROM etapa_cronograma WHERE prefeitura_id = ${num(ibge)} AND cronograma_id = ${txt(c.id)}` +
        (ids.length ? ` AND id NOT IN (${ids.join(', ')})` : '') + // cronograma sem nenhuma etapa: apaga todas as antigas
        ` AND NOT EXISTS (SELECT 1 FROM cronograma WHERE prefeitura_id = ${num(ibge)} AND id = ${txt(c.id)} AND editado_na_tela = 1);`,
    );
  }
  for (const fase of c.fases) {
    for (const e of fase.etapas) {
      if (sqlite) {
        // A tarefa da carga tem código estável cronograma#ordem; cronograma editado na tela não recebe nada da planilha.
        const cols: Record<string, string> = {
          prefeitura_id: num(ibge), id: txt(`${c.id}#${e.ordem}`), cronograma_id: txt(c.id), ordem: num(e.ordem), fase: txt(e.fase ?? fase.nome), nome: txt(e.nome),
          unidade: txt(e.unidade), responsavel: txt(e.responsavel), situacao_planilha: txt(e.situacao_planilha),
          duracao_prevista: num(e.duracao_prevista), inicio_previsto: txt(e.inicio_previsto), fim_previsto: txt(e.fim_previsto),
          inicio_real: txt(e.inicio_real), fim_real: txt(e.fim_real), status: txt(e.status), ciclo: num(e.ciclo),
          pendencias: arr(e.pendencias), origem: json(e.origem),
        };
        const nomes = Object.keys(cols);
        linhas.push(
          `INSERT INTO etapa_cronograma (${nomes.join(', ')}) SELECT ${nomes.map((n) => cols[n]).join(', ')}
` +
            `  WHERE NOT EXISTS (SELECT 1 FROM cronograma WHERE prefeitura_id = ${num(ibge)} AND id = ${txt(c.id)} AND editado_na_tela = 1)
` +
            `  ON CONFLICT (prefeitura_id, id) DO UPDATE SET ${nomes.filter((n) => !['prefeitura_id', 'id', 'cronograma_id'].includes(n)).map((n) => `${n} = excluded.${n}`).join(', ')};`,
        );
        continue;
      }
      linhas.push(
        upsert('etapa_cronograma', ['prefeitura_id', 'cronograma_id', 'ordem'], {
          prefeitura_id: num(ibge), cronograma_id: txt(c.id), ordem: num(e.ordem), fase: txt(e.fase ?? fase.nome), nome: txt(e.nome),
          unidade: txt(e.unidade), responsavel: txt(e.responsavel), situacao_planilha: txt(e.situacao_planilha),
          duracao_prevista: num(e.duracao_prevista), inicio_previsto: txt(e.inicio_previsto), fim_previsto: txt(e.fim_previsto),
          inicio_real: txt(e.inicio_real), fim_real: txt(e.fim_real), status: txt(e.status), ciclo: num(e.ciclo),
          pendencias: arr(e.pendencias), origem: json(e.origem),
        }),
      );
    }
  }
}
const idsProjetos = new Set(carteira.projetos.map((p) => p.id));
let nEventoProjeto = 0;
let nEventoSistema = 0;
for (const h of historico) {
  if (idsProjetos.has(h.projeto_id)) {
    nEventoProjeto++;
    linhas.push(
      `INSERT INTO evento_projeto (id, prefeitura_id, projeto_id, tipo, origem, autor, em, de, para, campos, motivo, forcado, descricao) VALUES (` +
        [txt(h.id), num(ibge), txt(h.projeto_id), txt(h.tipo), txt(h.origem), txt(h.autor), txt(new Date(h.em).toISOString()), txt(h.de), txt(h.para), json(h.campos), txt(h.motivo), bool(h.forcado ?? false), txt(h.descricao)].join(', ') +
        `)
  ON CONFLICT (id) DO NOTHING;`,
    );
  } else {
    nEventoSistema++;
    const detalhes: Record<string, unknown> = {};
    if (h.projeto_id !== '*') detalhes.projeto_id = h.projeto_id;
    for (const k of ['de', 'para', 'campos', 'motivo'] as const) if (h[k] != null) detalhes[k] = h[k];
    if (h.forcado) detalhes.forcado = true;
    linhas.push(
      `INSERT INTO evento_sistema (id, prefeitura_id, tipo, origem, autor, em, descricao, detalhes) VALUES (` +
        [txt(h.id), num(ibge), txt(h.tipo), txt(h.origem), txt(h.autor), txt(new Date(h.em).toISOString()), txt(h.descricao), Object.keys(detalhes).length ? json(detalhes) : 'NULL'].join(', ') +
        `)
  ON CONFLICT (id) DO NOTHING;`,
    );
  }
}
// Contratações (E12): só no D1. A TELA VENCE: nunca DO UPDATE (carga repetida não sobrescreve o que foi editado na tela).
// Tudo é validado ANTES de gerar qualquer SQL (um erro = throw com o id, e nenhum arquivo é escrito).
const caminhoContratacoes = achar('contratacoes.json');
let nContratacoes = 0;
if (caminhoContratacoes && !sqlite) {
  console.warn('contratacoes.json ignorado: só o D1 (--dialeto sqlite) tem as tabelas de contratação.');
} else if (caminhoContratacoes) {
  const arquivo = JSON.parse(readFileSync(caminhoContratacoes, 'utf8')) as { prefeitura_id: number; contratacoes: Array<Record<string, unknown> & { marcos?: Array<Record<string, unknown>> }> };
  if (arquivo.prefeitura_id !== ibge) throw new Error('contratacoes.json: prefeitura diferente da carteira');
  const hoje = hojeBrasilia();
  const agoraIso = new Date().toISOString();
  const sqls: string[] = [];
  for (const c of arquivo.contratacoes) {
    const id = String(c.id);
    if (!ID_CONTRATACAO.test(id)) throw new Error(`Contratação ${id}: código inválido.`);
    const bruto: Record<string, unknown> = { etapa: c.etapa, etapa_desde: c.etapa_desde };
    for (const col of COLUNAS_EDITAVEIS) bruto[col] = c[col] ?? null;
    const n = normalizarCampos(bruto, 'criar');
    if (!n.ok) throw new Error(`Contratação ${id}: ${n.erros.join(' ')}`);
    const desde = n.campos.etapa_desde ?? hoje;
    if (desde > hoje) throw new Error(`Contratação ${id}: Data da etapa: não pode ser futura.`);
    const projeto = n.campos.projeto_id;
    if (typeof projeto === 'string' && !idsProjetos.has(projeto)) throw new Error(`Contratação ${id}: projeto ${projeto} fora da carteira.`);
    const ligados = c.projetos_ligados === undefined ? [] : c.projetos_ligados;
    if (!Array.isArray(ligados) || ligados.length > 100) throw new Error(`Contratação ${id}: projetos_ligados deve ser uma lista com até 100 projetos.`);
    if (new Set(ligados).size !== ligados.length) throw new Error(`Contratação ${id}: projetos_ligados contém projetos repetidos.`);
    for (const codigo of ligados) {
      if (typeof codigo !== 'string' || !ID_PROJETO_LIGADO.test(codigo)) throw new Error(`Contratação ${id}: código inválido em projetos_ligados.`);
      if (!idsProjetos.has(codigo)) throw new Error(`Contratação ${id}: projeto ${codigo} fora da carteira.`);
    }
    if ((c.marcos ?? []).length > MAX_MARCOS) throw new Error(`Contratação ${id}: mais de ${MAX_MARCOS} marcos.`);
    const marcos = (c.marcos ?? []).map((m) => {
      const mid = String(m.id);
      if (!ID_MARCO.test(mid)) throw new Error(`Contratação ${id}, marco ${mid}: código inválido.`);
      if (!dataIsoValida(m.data)) throw new Error(`Contratação ${id}, marco ${mid}: data inválida.`);
      const desc = typeof m.descricao === 'string' ? texto(m.descricao, 201) : null;
      if (!desc || Array.from(desc).length > 200) throw new Error(`Contratação ${id}, marco ${mid}: descrição de 1 a 200 caracteres.`);
      if (typeof m.concluido !== 'boolean') throw new Error(`Contratação ${id}, marco ${mid}: concluido deve ser verdadeiro ou falso.`);
      if (m.concluido && (typeof m.concluido_em !== 'string' || typeof m.concluido_por !== 'string')) throw new Error(`Contratação ${id}, marco ${mid}: concluído sem data e autor.`);
      if (m.concluido && !(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(String(m.concluido_em)) && !Number.isNaN(Date.parse(String(m.concluido_em))))) throw new Error(`Contratação ${id}, marco ${mid}: concluido_em fora do formato ISO com Z.`);
      return { mid, data: m.data, desc, concluido: m.concluido, em: m.concluido ? m.concluido_em : null, por: m.concluido ? m.concluido_por : null };
    });
    const valor = (col: string): string => {
      const v = (n.campos as Record<string, unknown>)[col] ?? null;
      return typeof v === 'number' ? num(v) : txt(v);
    };
    sqls.push(
      `INSERT INTO contratacao (prefeitura_id, id, ${COLUNAS_EDITAVEIS.join(', ')}, etapa, etapa_desde, origem, criada_por) VALUES (` +
        [num(ibge), txt(id), ...COLUNAS_EDITAVEIS.map((col) => (col === 'aguardando' ? txt(n.campos.aguardando ?? 'nao') : valor(col))), txt(n.campos.etapa), txt(desde), "'carga'", "'carga'"].join(', ') +
        `)\n  ON CONFLICT (prefeitura_id, id) DO NOTHING;`,
      `INSERT INTO evento_contratacao (id, prefeitura_id, contratacao_id, tipo, autor, em, para, descricao) SELECT ${txt(`carga-${ibge}-${id}`)}, ${num(ibge)}, ${txt(id)}, 'carga', 'carga', ${txt(agoraIso)}, ${txt(n.campos.etapa)}, 'Contratação carregada da planilha' WHERE changes() = 1\n  ON CONFLICT (id) DO NOTHING;`,
    );
    const ativa = `EXISTS (SELECT 1 FROM contratacao WHERE prefeitura_id = ${num(ibge)} AND id = ${txt(id)} AND removida_em IS NULL)`;
    for (const codigo of ligados) {
      sqls.push(
        `INSERT INTO contratacao_projeto (prefeitura_id, contratacao_id, projeto_id, criado_por) SELECT ${num(ibge)}, ${txt(id)}, ${txt(codigo)}, 'carga'` +
        ` WHERE NOT EXISTS (SELECT 1 FROM contratacao_projeto WHERE prefeitura_id = ${num(ibge)} AND contratacao_id = ${txt(id)} AND projeto_id = ${txt(codigo)}) AND ${ativa};`,
      );
    }
    if (ligados.length) {
      sqls.push(
        `INSERT INTO evento_contratacao (id, prefeitura_id, contratacao_id, tipo, autor, em, descricao) SELECT 'vinculos-' || ${num(ibge)} || '-' || ${txt(id)}, ${num(ibge)}, ${txt(id)}, 'editada', 'carga', ${txt(agoraIso)}, ${txt(`Ligada a ${ligados.length} projetos da carteira`)} WHERE ${ativa}\n  ON CONFLICT (id) DO NOTHING;`,
      );
    }
    for (const m of marcos) {
      sqls.push(
        `INSERT INTO contratacao_marco (prefeitura_id, id, contratacao_id, data, descricao, concluido, concluido_em, concluido_por, criado_por) SELECT ` +
          [num(ibge), txt(m.mid), txt(id), txt(m.data), txt(m.desc), m.concluido ? '1' : '0', txt(m.em), txt(m.por), "'carga'"].join(', ') +
          ` WHERE EXISTS (SELECT 1 FROM contratacao WHERE prefeitura_id = ${num(ibge)} AND id = ${txt(id)} AND removida_em IS NULL)\n  ON CONFLICT (prefeitura_id, id) DO NOTHING;`,
      );
    }
    nContratacoes++;
  }
  linhas.push(...sqls);
}
linhas.push(...(sqlite ? [] : ['COMMIT;']), '');
writeFileSync(saida, linhas.join('\n'), 'utf8');
console.log(`SQL gerado em ${saida}: ${carteira.projetos.length} projetos, ${cronogramas?.cronogramas.length ?? 0} cronogramas, ${nEventoProjeto} eventos de projeto, ${nEventoSistema} eventos de sistema, ${nContratacoes} contratações.`);
