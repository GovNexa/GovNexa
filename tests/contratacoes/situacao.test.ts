import test from 'node:test';
import assert from 'node:assert/strict';
import { bancoTeste } from '../helpers/d1.ts';
import { agruparLigadas, textoClasses } from '../../src/lib/contratacoes/situacao.ts';
import { montarPainel } from '../../src/lib/contratacoes/painel.ts';
import { criarRepositorioContratacoes, type Contratacao, type MarcoPendente } from '../../src/lib/contratacoes/repositorio.ts';
import {
  CORES_PILULAS, CORES_SELOS, destacar, montarSituacao, paraEntrada, paraMarco, reaisPainel, tipoMarco,
  type Classe, type Situacao,
} from '../../src/lib/contratacoes/situacao.ts';

const HOJE = '2026-12-29';

function contratacao(n: number, campos: Partial<Contratacao> = {}): Contratacao {
  return {
    id: 'C-EX' + n, projeto_id: null, nome: 'Obra Exemplo ' + n, objeto: null, orgao: 'SECAP',
    etapa: 'finalizacao', etapa_desde: HOJE, modalidade: null, processo_sei: null, grupo: null,
    valor_estimado: null, valor_proposta: null, valor_contratado: null, valor_pago: null,
    empresa: null, colocacao: null, marco: null, data_marco: null, data_abertura: null, data_publicacao_prevista: null,
    publicacao_prevista_texto: null, onde_esta: null, situacao: null, aguardando: 'nao', aguardando_quem: null, observacao: null,
    revisao: 1, origem: 'tela', criada_por: 'teste', criada_em: HOJE, atualizada_por: null, atualizada_em: HOJE,
    ...campos,
  };
}

function marco(c: Contratacao, data: string, descricao: string): MarcoPendente {
  return {
    id: 'M-' + c.id, contratacao_id: c.id, nome: c.nome, data, descricao,
    concluido: false, concluido_em: null, concluido_por: null,
  };
}

function montar(lista: Contratacao[], marcos: MarcoPendente[] = [], verValores = true, atualizadoEm: string | null = null) {
  return montarSituacao(lista.map(paraEntrada), marcos.map(paraMarco), { hoje: HOJE, atualizadoEm, verValores });
}

const classe = (s: Situacao, chave: Classe) => s.classes.find((c) => c.classe === chave)!;

test('agrupa 31 lotes de classes diferentes e ordena os números dos lotes', () => {
  const lotes = Array.from({ length: 31 }, (_, i) => paraEntrada(contratacao(i + 1, {
    nome: `Lote ${i + 1}`, grupo: 'Creches Exemplo', etapa: 'julgamento',
    situacao: i < 3 ? 'Fracassada' : null, projeto_id: 'P-906',
  }), ['P-906', 'P-907'])).reverse();
  const avulsa = paraEntrada(contratacao(32, { grupo: null }));
  const [grupo, sozinha] = agruparLigadas([...lotes, avulsa]);
  assert.ok('itens' in grupo);
  assert.equal(grupo.itens.length, 31);
  assert.equal(textoClasses(grupo), '31 lotes: 28 em julgamento, 3 fracassados');
  assert.equal(grupo.itens[1].nome, 'Lote 2');
  assert.equal(grupo.itens[9].nome, 'Lote 10');
  assert.deepEqual(grupo.itens[0].projetos, ['P-906', 'P-907']);
  assert.equal(sozinha, avulsa);
});

test('1. doze contratações somam o valor da Gestão e 100% da barra', () => {
  const etapas = ['concluida', 'julgamento', 'publicada', 'ajustes', 'preparacao', 'finalizacao'] as const;
  const lista = Array.from({ length: 12 }, (_, i) => contratacao(i, {
    etapa: etapas[i % etapas.length], valor_estimado: 150_000 + i, valor_contratado: 120_000, valor_proposta: 140_000,
    situacao: i === 1 ? 'Fracassada' : null,
  }));
  const gestao = montarPainel(lista, [], { orgao: null, etapa: null, aguardando: null, de: null, ate: null }, HOJE);
  const s = montar(lista);
  assert.deepEqual(s.classes.map((c) => c.classe), [...etapas, 'fracassada']);
  assert.equal(s.classes.reduce((soma, c) => soma + c.qtd, 0), 12);
  assert.deepEqual(s.total, gestao.total);
  assert.equal(s.classes.reduce((soma, c) => soma + c.pctBarra, 0), 100);
});

test('2. M1 tira a fracassada do julgamento, da economia e das esperas', () => {
  const s = montar([
    contratacao(1, { etapa: 'julgamento', situacao: 'Fracassada: sem propostas válidas', valor_estimado: 100, valor_proposta: 80, aguardando: 'pgm' }),
    contratacao(2, { etapa: 'julgamento', situacao: 'Lote fracassado', valor_estimado: 200, valor_proposta: 150, aguardando: 'pgm' }),
    contratacao(3, { etapa: 'julgamento', situacao: 'Fracassada: falta garantia', aguardando: 'outras_areas', aguardando_quem: 'Empresa' }),
    contratacao(4, { situacao: 'Aguardando fiança', aguardando: 'outras_areas', aguardando_quem: 'Empresa Exemplo', grupo: 'Grupo Exemplo' }),
    contratacao(5, { situacao: 'Aguardando garantia', aguardando: 'outras_areas', aguardando_quem: 'Empresa Exemplo', grupo: 'Grupo Exemplo' }),
    contratacao(6, { situacao: 'Aguardando análise', aguardando: 'outras_areas', aguardando_quem: 'Empresa' }),
  ]);
  assert.equal(classe(s, 'fracassada').qtd, 2);
  assert.equal(classe(s, 'julgamento').qtd, 1);
  assert.equal(s.economiaPrevista.valor, 50);
  assert.deepEqual(s.garantia.map((g) => g.itens.map((c) => c.id)), [['C-EX4', 'C-EX5']]);
  assert.deepEqual(s.pgmOutras.map((g) => g.itens[0].id), ['C-EX2', 'C-EX6']);
});

test('3. M2 publica apenas linhas iniciadas com bullet e espaço', () => {
  const c = contratacao(1, { observacao: 'Linha interna\r\n• Medição fictícia\r\n • Linha recuada\n•Sem espaço\n• Outro detalhe' });
  const entrada = paraEntrada(c);
  assert.deepEqual(entrada.detalhes, ['Medição fictícia', 'Outro detalhe']);
  assert.doesNotMatch(JSON.stringify(montar([c])), /Linha interna|Linha recuada|Sem espaço|observacao/);
});

test('4. M3 mostra o valor na mãe e M4 não duplica o total', () => {
  const s = montar([
    contratacao(1, { nome: 'Lote 1', grupo: 'Grupo Exemplo', valor_estimado: 40_000, observacao: 'Valor do grupo' }),
    contratacao(2, { nome: 'Lote 2', grupo: 'Grupo Exemplo', valor_estimado: null }),
    contratacao(3, { nome: 'Outra contratação', valor_estimado: 40_000, observacao: 'Mesmo objeto de: Grupo Exemplo' }),
  ]);
  const [grupo, repetida] = classe(s, 'finalizacao').linhas;
  assert.equal(s.total.valor, 40_000);
  assert.equal(grupo.valor, 40_000);
  assert.equal(grupo.cobertura, null);
  assert.deepEqual(grupo.filhas.map((l) => reaisPainel(l.valor)), ['—']);
  assert.deepEqual(grupo.filhas[0].itens.map((c) => c.valor_estimado), [null, null]);
  assert.equal(repetida.nome, 'Outra contratação (mesmo objeto)');
  assert.equal(repetida.valor, null);
});

test('M3 concentra o pagamento dos lotes na linha-mãe e respeita a permissão', () => {
  const grupo = 'Grupo de pagamentos Exemplo';
  const lista = [
    contratacao(1, { nome: 'Lote 1', etapa: 'concluida', grupo, observacao: 'Valor do grupo', valor_pago: 25_000 }),
    contratacao(2, { nome: 'Lote 2', etapa: 'concluida', grupo, valor_pago: 10_000 }),
    contratacao(3, { nome: 'Lote 3', etapa: 'concluida', grupo }),
  ];
  const [mae] = classe(montar(lista), 'concluida').linhas;
  assert.equal(mae.valor_pago, 35_000);
  assert.ok(mae.filhas.flatMap((l) => l.itens).every((c) => c.valor_pago === null));
  assert.equal(classe(montar(lista, [], false), 'concluida').linhas[0].valor_pago, null);
  assert.equal(classe(montar(lista.map((c) => ({ ...c, valor_pago: null }))), 'concluida').linhas[0].valor_pago, null);
  assert.equal(classe(montar(lista.map((c) => ({ ...c, valor_pago: 0 }))), 'concluida').linhas[0].valor_pago, 0);
});

test('o total da faixa distingue ausência de valor de um valor informado igual a zero', () => {
  assert.deepEqual(montar([contratacao(1)]).total, { qtd: 1, valor: null });
  assert.deepEqual(montar([contratacao(1, { valor_estimado: 0 })]).total, { qtd: 1, valor: 0 });
});

test('5. agrupa cinco lotes na classe e informa a cobertura dos valores', () => {
  const grupo = 'Praça Exemplo';
  const s = montar([
    contratacao(1, { grupo, nome: 'Praça Exemplo Lote 001', empresa: 'Empresa A', valor_estimado: 100 }),
    contratacao(2, { grupo, nome: 'Praça Exemplo Lote 2', empresa: 'Empresa B', valor_estimado: 0 }),
    contratacao(3, { grupo, nome: 'Praça Exemplo Lote 3', empresa: 'Empresa A' }),
    contratacao(4, { grupo, nome: 'Praça Exemplo Lote 4', empresa: 'Empresa C', valor_estimado: 300 }),
    contratacao(5, { grupo, nome: 'Calçada Exemplo', empresa: 'Empresa C' }),
    contratacao(6, { grupo, etapa: 'ajustes' }),
    contratacao(7, { grupo: 'Grupo único' }),
  ]);
  const bloco = classe(s, 'finalizacao');
  const [mae, unica] = bloco.linhas;
  assert.equal(bloco.qtd, 6);
  assert.equal(bloco.semValor, 3);
  assert.equal(mae.qtd, 5);
  assert.equal(mae.valor, 400);
  assert.equal(mae.cobertura, '3 de 5 lotes com valor');
  assert.deepEqual(mae.filhas.map((l) => l.nome), ['Lotes 1 e 3', 'Praça Exemplo Lote 2', 'Praça Exemplo Lote 4 e Calçada Exemplo']);
  assert.equal(mae.filhas[1].valor, 0);
  assert.equal(unica.nome, 'Obra Exemplo 7');
  assert.deepEqual(unica.filhas, []);
  assert.deepEqual(classe(s, 'ajustes').linhas[0].filhas, []);
});

test('6. economia soma negativos e destaca só as duas maiores positivas', () => {
  const s = montar([
    contratacao(1, { etapa: 'concluida', valor_estimado: 100, valor_contratado: 120 }),
    contratacao(2, { etapa: 'concluida', valor_estimado: 200, valor_contratado: 100 }),
    contratacao(3, { etapa: 'concluida', valor_estimado: 400, valor_contratado: 100 }),
    contratacao(4, { etapa: 'concluida', valor_estimado: 150, valor_contratado: 100 }),
    contratacao(5, { etapa: 'julgamento', valor_estimado: 500 }),
  ]);
  assert.deepEqual(s.economiaPrevista, { valor: null, maiores: [] });
  assert.equal(s.economiaFinalizadas.valor, 430);
  assert.deepEqual(s.economiaFinalizadas.maiores.map(({ nome, valor }) => [nome, valor]), [
    ['Obra Exemplo 3', 300], ['Obra Exemplo 2', 100],
  ]);
});

test('7. a janela de publicações inclui hoje e o fim de janeiro', () => {
  const lista = [
    contratacao(1, { etapa: 'ajustes', data_publicacao_prevista: HOJE, valor_estimado: 100 }),
    contratacao(2, { etapa: 'preparacao', data_publicacao_prevista: '2027-01-31' }),
    contratacao(3, { data_publicacao_prevista: '2027-02-01', valor_estimado: 900 }),
    contratacao(4, { data_publicacao_prevista: '2026-12-28', valor_estimado: 100 }),
    contratacao(5, { etapa: 'publicada', data_publicacao_prevista: HOJE }),
    contratacao(6, { publicacao_prevista_texto: 'Após análise' }),
    contratacao(7),
  ];
  const s = montar(lista, [marco(lista[0], '2026-12-28', 'Reenvio à PGM'), marco(lista[0], HOJE, 'Retorno da PGM')]);
  assert.deepEqual(s.publicacoes, { ate: '2027-01-31', qtd: 2, valor: 100, semValor: 1, vencidas: 1 });
  assert.equal(classe(s, 'ajustes').linhas[0].itens[0].previsao, 'PGM 28/12/2026 · retorno 29/12/2026 · publicação 29/12/2026');
  assert.equal(classe(s, 'finalizacao').linhas[2].itens[0].previsao, 'Após análise');
  assert.equal(classe(s, 'finalizacao').linhas[3].itens[0].previsao, '—');
});

test('8. os marcos deduplicam por contratação, data e tipo e limitam a vinte datas', () => {
  const a = contratacao(1, { nome: 'Praça Exemplo H', data_publicacao_prevista: HOJE });
  const b = contratacao(2, { nome: 'Corredor Exemplo K', etapa: 'ajustes', data_publicacao_prevista: HOJE });
  const c = contratacao(3, { etapa: 'publicada', data_abertura: HOJE });
  const d = contratacao(4, { etapa: 'publicada', data_abertura: '2026-12-27' });
  const extras = Array.from({ length: 22 }, (_, i) => marco(a, '2027-01-' + String(i + 1).padStart(2, '0'), 'Assinatura'));
  const s = montar([a, b, c, d], [
    marco(a, HOJE, 'Publicação do edital'), marco(a, '2026-12-28', 'Reenvio à PGM'), ...extras,
  ]);
  assert.equal(s.marcos.length, 20);
  assert.equal(s.maisDatas, 4);
  const [atrasado, dia] = s.marcos;
  assert.equal(atrasado.dataBr, '28/12/2026');
  assert.equal(atrasado.atrasado, true);
  assert.equal(atrasado.tipos[0].tipo, 'envio_pgm');
  assert.equal(dia.atrasado, false);
  assert.deepEqual(dia.tipos.map((m) => m.tipo), ['publicacao', 'abertura']);
  assert.equal(dia.tipos[0].texto, 'Publicação · Praça Exemplo H e Corredor Exemplo K');
  assert.deepEqual(dia.tipos[0].itens.map((m) => m.contratacaoId), [a.id, b.id]);
  assert.equal(dia.tipos[0].itens[0].descricao, 'Publicação do edital');
  assert.deepEqual(['Abertura', 'Retorno da PGM', 'Ordem de serviço', 'Assinatura', 'Homologação', 'Vistoria'].map(tipoMarco),
    ['abertura', 'retorno_pgm', 'ordem_servico', 'contrato', 'homologacao', 'outro']);
  assert.equal(tipoMarco('Assinatura do contrato da obra pública'), 'contrato');
  assert.equal(tipoMarco('Enviar os documentos'), 'outro');
});

test('9. selos com texto e destaque que preserva a situação original', () => {
  const locais = ['Empresa', 'PGM', 'SECAP', 'SEINFRA', 'SMS/PGM', '', 'Empresa'];
  const s = montar(locais.map((onde_esta, i) => contratacao(i, { onde_esta, situacao: i === 6 ? 'Garantia ok · Em execução' : null })));
  const itens = classe(s, 'finalizacao').linhas.map((l) => l.itens[0]);
  assert.deepEqual(itens.map((i) => i.selo), [
    { texto: 'Empresa', cor: 'âmbar' }, { texto: 'PGM', cor: 'laranja' }, { texto: 'SECAP', cor: 'verde-água' },
    { texto: 'SEINFRA', cor: 'lilás' }, { texto: 'SMS/PGM', cor: 'lilás' }, null, { texto: 'Garantia ok', cor: 'verde' },
  ]);
  assert.equal(itens[6].situacao, 'Em execução');
  const texto = '<b>Paralisado</b> · Fracassada, revogadas e anulados; EMPENHO CANCELADO.';
  const partes = destacar(texto);
  assert.equal(partes.map((p) => p.texto).join(''), texto);
  assert.deepEqual(partes.filter((p) => p.alerta).map((p) => p.texto), [
    'Paralisado', 'Fracassada', 'revogadas', 'anulados', 'EMPENHO CANCELADO',
  ]);
  assert.equal(paraEntrada(contratacao(20, { situacao: texto })).paralisada, true);
});

test('10. sem permissão, valores monetários não chegam ao JSON', () => {
  const lista = [
    contratacao(1, { grupo: 'Grupo Exemplo', etapa: 'concluida', valor_estimado: 958_131, valor_contratado: 700_000, valor_pago: 350_000, aguardando: 'pgm' }),
    contratacao(2, { grupo: 'Grupo Exemplo', etapa: 'concluida', valor_estimado: 359_123, valor_proposta: 250_000, valor_contratado: 300_000 }),
    contratacao(3, { data_publicacao_prevista: HOJE, valor_estimado: 999_997 }),
    contratacao(4, { etapa: 'julgamento', valor_estimado: 123_456, valor_proposta: 98_765 }),
  ];
  const json = JSON.stringify(montar(lista, [], false));
  for (const [, v] of json.matchAll(/"valor(?:_estimado|_proposta|_contratado|_pago)?"\s*:\s*([^,}]+)/g)) assert.equal(v, 'null');
  assert.doesNotMatch(json, /958131|700000|350000|359123|250000|300000|999997|123456|98765|R\$/);
  assert.equal(classe(JSON.parse(json), 'concluida').linhas[0].filhas[0].itens[0].pctPago, 50);
  assert.deepEqual(JSON.parse(json).economiaFinalizadas, { valor: null, maiores: [] });
});

test('11. última alteração por prefeitura no SQLite, formato monetário e contraste', async () => {
  const { db, sqlite } = bancoTeste('prefeitura');
  try {
    const a = criarRepositorioContratacoes(db, 1);
    const b = criarRepositorioContratacoes(db, 2);
    sqlite.exec("INSERT INTO prefeitura (id, nome, uf) VALUES (1, 'Município Exemplo A', 'GO'), (2, 'Município Exemplo B', 'GO')");
    const criar = sqlite.prepare("INSERT INTO contratacao (prefeitura_id, id, nome, etapa, etapa_desde, criada_por) VALUES (?, 'C-EX1', 'Obra Exemplo', 'finalizacao', '2026-01-01', 'teste')");
    const evento = sqlite.prepare("INSERT INTO evento_contratacao (id, prefeitura_id, contratacao_id, tipo, autor, em) VALUES (?, ?, 'C-EX1', 'criada', 'teste', ?)");
    criar.run(1);
    criar.run(2);
    evento.run('E-3', 2, '2026-12-30T12:00:00.000Z');
    assert.equal(await a.ultimaAlteracao(), null);
    assert.equal(montar([], [], true, await a.ultimaAlteracao()).atualizadoEm, 'sem atualização registrada');
    evento.run('E-2', 1, '2026-12-20T00:30:00.000Z');
    evento.run('E-1', 1, '2026-12-01T12:00:00.000Z');
    assert.equal(await a.ultimaAlteracao(), '2026-12-20T00:30:00.000Z');
    assert.equal(await b.ultimaAlteracao(), '2026-12-30T12:00:00.000Z');
    assert.equal(montar([], [], true, await a.ultimaAlteracao()).atualizadoEm, '19/12/2026');
  } finally {
    sqlite.close();
  }

  assert.deepEqual([56_000_000, 1_650_000_000, 125_000_000_000, null].map(reaisPainel),
    ['R$ 560 mil', 'R$ 16,5 Mi', 'R$ 1,25 bi', '—']);

  const luminancia = (hex: string): number => {
    const componentes = hex.slice(1).match(/../g)!.map((c) => parseInt(c, 16) / 255);
    const [r, g, b] = componentes.map((c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (const [texto, fundo] of [...Object.values(CORES_PILULAS), ...Object.values(CORES_SELOS)]) {
    const [a, b] = [luminancia(texto), luminancia(fundo)].sort((x, y) => x - y);
    assert.ok((b + 0.05) / (a + 0.05) >= 4.5, texto + ' sobre ' + fundo);
  }
});
