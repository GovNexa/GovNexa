import { idEquipe, lerEquipe, type Equipe } from '../cronograma/equipe.ts';
import { lerFormularioEquipe } from '../cronograma/equipe-http.ts';
import { chaveNome } from '../cronograma/responsaveis.ts';
import { criarRepositorioDocumentos } from '../documentos/repositorio.ts';
import { ID_DOCUMENTO, ID_PROJETO } from '../documentos/regras.ts';
import type { StatementD1 } from '../repositorio/d1.ts';
import type { Limitador } from '../seguranca/limite.ts';
import { pode, usuarioPode, type Acao, type Usuario } from '../usuarios/index.ts';
import { conformidade, lerItensTexto, LIMITES, LIMITE_CORPO, MAX_ITENS, situacaoAtual, textoValido, validarResposta,
  type Evidencia, type Item, type Resposta } from './regras.ts';
import { ARQUIVADO, INDISPONIVEL, mensagemDoBanco, MODELOS_MUDARAM, MOTIVO_OBRIGATORIO,
  NAO_ENCONTRADO, PECA_OBRIGATORIA, SEM_PERMISSAO } from './textos.ts';

interface Modelo {
  id: string;
  nome: string;
  chave_nome: string;
  versao: number;
  tipo_codigo: string | null;
  descricao: string | null;
  ativo: number;
}

interface Checklist {
  id: string;
  projeto_id: string;
  projeto_nome: string;
  nome: string;
  versao: number;
  modelo_id: string;
  chave_nome: string;
  tipo_codigo: string | null;
  criado_por_usuario_id: string;
  criado_em: string;
  arquivado_em: string | null;
  motivo_arquivo: string | null;
}

type Falha = { status: number; erro: string };
export type Resultado = { status: 200 } | Falha;
const ok = { status: 200 } as const;
const falha = (status: number, erro: string) => ({ status, erro });
const naoEncontrado = () => falha(404, NAO_ENCONTRADO);
const semPermissao = () => falha(403, SEM_PERMISSAO);

export const cabecalhosChecklist = { 'Cache-Control': 'private, no-store' };
export const respostaChecklist = (status: number, texto: string) =>
  new Response(texto, { status, headers: cabecalhosChecklist });
export const redirecionarChecklist = (url: string) =>
  new Response(null, { status: 303, headers: { ...cabecalhosChecklist, Location: url } });

export async function equipeParaLeitura(
  env: unknown, usuario: Usuario | null | undefined, comBanco: boolean, acao: Acao = 'ver',
): Promise<{ modo: 'leitura'; equipe: Equipe | null } | Falha> {
  if (!usuarioPode(usuario, 'ver')) return semPermissao();
  if (!comBanco) return usuarioPode(usuario, acao) ? { modo: 'leitura', equipe: null } : semPermissao();
  const equipe = await lerEquipe(env, usuario);
  return equipe && pode(equipe.ator.perfil, acao) ? { modo: 'leitura', equipe } : semPermissao();
}

export async function pedidoChecklist(
  request: Request, env: unknown, usuario: Usuario | null | undefined, comBanco: boolean,
  acao: Acao, limitador: Limitador, maximo = LIMITE_CORPO,
): Promise<{ modo: 'post'; equipe: Equipe; campos: URLSearchParams; email: string } | Falha> {
  if (!usuario?.ativo) return semPermissao();
  const contexto: { equipe: Equipe | null; exemploAutorizado: boolean } = { equipe: null, exemploAutorizado: false };
  const pedido = await lerFormularioEquipe(request, usuario, async () => {
    if (!comBanco) {
      contexto.exemploAutorizado = usuarioPode(usuario, acao);
      return false;
    }
    contexto.equipe = await lerEquipe(env, usuario);
    return contexto.equipe !== null && pode(contexto.equipe.ator.perfil, acao);
  }, limitador, maximo);
  if (contexto.exemploAutorizado) return falha(503, INDISPONIVEL);
  if ('erro' in pedido) return pedido;
  return contexto.equipe ? { modo: 'post', equipe: contexto.equipe, campos: pedido.campos, email: usuario.email } : semPermissao();
}

function consulta(e: Equipe, sql: string, ...valores: unknown[]) {
  return e.db.prepare(sql).bind(e.prefeitura, ...valores);
}

async function gravar(e: Equipe, lote: StatementD1[], semMudanca: Resultado): Promise<Resultado> {
  try {
    const [r] = await e.db.batch(lote);
    if (!r?.success || r.meta?.changes === undefined) return mensagemDoBanco(null);
    return r.meta.changes === 1 ? ok : semMudanca;
  } catch (erro) {
    return mensagemDoBanco(erro);
  }
}

export async function lerModelos(e: Equipe, comItens = true) {
  const modelos = (await consulta(e, `SELECT id, nome, chave_nome, versao, tipo_codigo, descricao, ativo
    FROM checklist_modelo WHERE prefeitura_id = ? ORDER BY chave_nome, versao DESC`).all()).results as Modelo[];
  const porModelo = new Map<string, Item[]>();
  if (comItens) {
    const r = await consulta(e, `SELECT i.modelo_id, i.ordem, i.texto, i.base_legal, i.orientacao
      FROM checklist_item_modelo i JOIN checklist_modelo m
      ON m.prefeitura_id = i.prefeitura_id AND m.id = i.modelo_id
      WHERE i.prefeitura_id = ? AND m.ativo = 1 ORDER BY i.modelo_id, i.ordem`).all();
    for (const { modelo_id, ...item } of r.results as (Item & { modelo_id: string })[]) {
      const itens = porModelo.get(modelo_id) ?? [];
      itens.push(item);
      porModelo.set(modelo_id, itens);
    }
  }
  return modelos.map((m) => ({ ...m, itens: porModelo.get(m.id) ?? [] }));
}

export async function gravarModelo(e: Equipe, campos: URLSearchParams): Promise<Resultado> {
  if (!pode(e.ator.perfil, 'gerir_checklists')) return semPermissao();
  const acao = campos.get('acao');
  const id = campos.get('modelo') ?? '';
  if (acao !== 'salvar' && acao !== 'ativar' && acao !== 'desativar') return falha(400, 'Ação inválida.');
  if ((id || acao !== 'salvar') && !idEquipe(id)) return naoEncontrado();
  const atual = id ? await consulta(e, `SELECT id, chave_nome, versao, tipo_codigo, ativo
    FROM checklist_modelo WHERE prefeitura_id = ? AND id = ?`, id).first<Modelo>() : null;
  if (id && !atual) return naoEncontrado();
  const mudou = falha(409, MODELOS_MUDARAM);
  if (acao !== 'salvar') {
    return gravar(e, [e.db.prepare('UPDATE checklist_modelo SET ativo = ? WHERE prefeitura_id = ? AND id = ?')
      .bind(acao === 'ativar' ? 1 : 0, e.prefeitura, id)], mudou);
  }

  const nomeBruto = campos.get('nome') ?? '';
  const nome = nomeBruto.trim();
  const chave = chaveNome(nome);
  if (!nome || !textoValido(nomeBruto, LIMITES.nome) || !textoValido(chave, LIMITES.nome)) {
    return falha(400, 'Informe um nome de até 80 caracteres.');
  }
  if (atual && atual.chave_nome !== chave) return falha(400, 'Para usar outro nome, crie um novo modelo.');
  if (!atual && await consulta(e, 'SELECT 1 FROM checklist_modelo WHERE prefeitura_id = ? AND chave_nome = ? LIMIT 1', chave).first()) {
    return falha(400, 'Já existe um modelo com este nome. Edite-o ou reative a versão mais recente.');
  }
  const descricao = campos.get('descricao') ?? '';
  if (!textoValido(descricao, LIMITES.descricao)) return falha(400, 'Informe uma descrição de até 300 caracteres.');
  const itens = lerItensTexto(campos.get('itens') ?? '');
  if (!itens.ok) return falha(400, itens.erro);
  const tipo = campos.get('tipo_codigo') || null;
  const tipoNovo = tipo && tipo !== atual?.tipo_codigo ? tipo : null;
  const tipoAtivo = 'SELECT codigo FROM tipo_documento WHERE prefeitura_id = ? AND codigo = ? AND ativo = 1';
  const tipoInvalido = falha(400, 'Escolha um tipo de documento ativo.');
  if (tipoNovo && !await consulta(e, tipoAtivo, tipoNovo).first()) return tipoInvalido;
  const novo = crypto.randomUUID();
  const existeNova = 'EXISTS (SELECT 1 FROM checklist_modelo WHERE prefeitura_id = ? AND id = ?)';
  const condicoes = [];
  const parametros = [];
  if (atual) {
    condicoes.push('EXISTS (SELECT 1 FROM checklist_modelo WHERE prefeitura_id = ? AND id = ? AND ativo = 1)');
    parametros.push(e.prefeitura, atual.id);
  }
  if (tipoNovo) {
    condicoes.push(`EXISTS (${tipoAtivo})`);
    parametros.push(e.prefeitura, tipoNovo);
  }
  const guardaInsercao = condicoes.length ? `WHERE ${condicoes.join(' AND ')}` : '';
  const guardaNova = condicoes.length ? [e.prefeitura, novo] : [];
  const lote = [
    e.db.prepare(`INSERT INTO checklist_modelo
      (prefeitura_id, id, nome, chave_nome, versao, anterior_id, tipo_codigo, descricao, ativo, criado_por_usuario_id, criado_em)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ? ${guardaInsercao}`).bind(
      e.prefeitura, novo, nome, chave, (atual?.versao ?? 0) + 1, atual?.id ?? null, tipo, descricao.trim() || null,
      e.ator.id, new Date().toISOString(), ...parametros),
    e.db.prepare(`INSERT INTO checklist_item_modelo (prefeitura_id, modelo_id, ordem, texto, base_legal, orientacao)
      SELECT ?, ?, key + 1, json_extract(value, '$.texto'), json_extract(value, '$.base_legal'), json_extract(value, '$.orientacao')
      FROM json_each(?) ${guardaNova.length ? `WHERE ${existeNova}` : ''}`).bind(e.prefeitura, novo, JSON.stringify(itens.itens), ...guardaNova),
  ];
  if (atual) {
    lote.push(consulta(e, `UPDATE checklist_modelo SET ativo = 0 WHERE prefeitura_id = ? AND id = ? AND ativo = 1
      AND ${existeNova}`, atual.id, ...guardaNova));
  }
  lote.push(consulta(e, `UPDATE checklist_modelo SET ativo = 1 WHERE prefeitura_id = ? AND id = ?
    ${guardaNova.length ? `AND ${existeNova}` : ''}`, novo, ...guardaNova));
  return gravar(e, lote, atual ? mudou : tipoNovo ? tipoInvalido : mudou);
}

const CABECALHO = `SELECT c.id, c.projeto_id, c.modelo_id, c.chave_nome, c.criado_em, c.criado_por_usuario_id,
    c.arquivado_em, c.motivo_arquivo, m.nome, m.versao, m.tipo_codigo, p.nome AS projeto_nome`;
const ORIGEM = `FROM checklist c
  JOIN checklist_modelo m ON m.prefeitura_id = c.prefeitura_id AND m.id = c.modelo_id
  JOIN projeto p ON p.prefeitura_id = c.prefeitura_id AND p.id = c.projeto_id`;

export async function checklistsDoProjeto(e: Equipe, projeto: string, somenteAtivos = false) {
  if (!ID_PROJETO.test(projeto)) return [];
  type Linha = Checklist & Evidencia & { ordem: number | null; seq: number | null; documento_ativo: string | null };
  const r = await consulta(e, `${CABECALHO}, i.ordem, r.seq, r.situacao, r.documento_id, r.sei_processo,
      r.sei_pagina, d.id AS documento_ativo
    ${ORIGEM}
    LEFT JOIN checklist_item_modelo i ON i.prefeitura_id = c.prefeitura_id AND i.modelo_id = c.modelo_id
    LEFT JOIN checklist_resposta r ON r.prefeitura_id = c.prefeitura_id AND r.checklist_id = c.id AND r.item_ordem = i.ordem
      AND r.seq = (SELECT max(x.seq) FROM checklist_resposta x
        WHERE x.prefeitura_id = c.prefeitura_id AND x.checklist_id = c.id AND x.item_ordem = i.ordem)
    LEFT JOIN documento d ON d.prefeitura_id = c.prefeitura_id AND d.projeto_id = c.projeto_id
      AND d.id = r.documento_id AND d.removido_em IS NULL
    WHERE c.prefeitura_id = ? AND c.projeto_id = ? ${somenteAtivos ? 'AND c.arquivado_em IS NULL' : ''}
    ORDER BY c.arquivado_em IS NOT NULL, m.chave_nome, c.criado_em DESC, i.ordem`, projeto).all();
  type Grupo = { checklist: Checklist; itens: Pick<Item, 'ordem'>[];
    atuais: Map<number, Evidencia>; ativos: Set<string> };
  const grupos = new Map<string, Grupo>();
  for (const linha of r.results as Linha[]) {
    const { ordem, seq, documento_ativo, situacao, documento_id, sei_processo, sei_pagina, ...checklist } = linha;
    const grupo: Grupo = grupos.get(checklist.id) ?? { checklist, itens: [], atuais: new Map(), ativos: new Set() };
    if (ordem !== null) {
      grupo.itens.push({ ordem });
      if (seq !== null) grupo.atuais.set(ordem, { situacao, documento_id, sei_processo, sei_pagina });
    }
    if (documento_ativo) grupo.ativos.add(documento_ativo);
    grupos.set(checklist.id, grupo);
  }
  return [...grupos.values()].map(({ checklist, itens, atuais, ativos }) => ({
    ...checklist, resumo: conformidade(itens, atuais, ativos),
  }));
}

function cabecalho(e: Equipe, id: string) {
  return consulta(e, `${CABECALHO} ${ORIGEM} WHERE c.prefeitura_id = ? AND c.id = ?`, id).first<Checklist>();
}

export async function lerChecklist(e: Equipe, id: string) {
  if (!ID_DOCUMENTO.test(id)) return null;
  const checklist = await cabecalho(e, id);
  if (!checklist) return null;
  const [itens, respostas, documentos] = await Promise.all([
    consulta(e, `SELECT ordem, texto, base_legal, orientacao FROM checklist_item_modelo
      WHERE prefeitura_id = ? AND modelo_id = ? ORDER BY ordem`, checklist.modelo_id).all(),
    consulta(e, `SELECT id, item_ordem, seq, situacao, documento_id, sei_processo, sei_volume, sei_pagina,
      observacao, respondido_por_usuario_id, em FROM checklist_resposta
      WHERE prefeitura_id = ? AND checklist_id = ? ORDER BY item_ordem, seq DESC`, id).all(),
    criarRepositorioDocumentos(e.db, e.prefeitura).listar(checklist.projeto_id),
  ]);
  const itensModelo = itens.results as Item[];
  const historico = respostas.results as Resposta[];
  const atuais = situacaoAtual(historico);
  const documentosPorId = new Map(documentos.map((d) => [d.id, d]));
  const resumo = conformidade(itensModelo, atuais, new Set(documentosPorId.keys()));
  // Ordenação estável dentro de cada tipo: mantém os mais recentes primeiro.
  if (checklist.tipo_codigo) {
    documentos.sort((a, b) => Number(b.tipo_codigo === checklist.tipo_codigo) - Number(a.tipo_codigo === checklist.tipo_codigo));
  }
  return { ...checklist, itens: itensModelo, historico, atuais, documentos, documentosPorId, resumo };
}

function evento(e: Equipe, tipo: 'checklist_iniciado' | 'checklist_arquivado', projeto: string,
  email: string, em: string, motivo: string | null, modelo: Pick<Modelo, 'nome' | 'versao'>) {
  return e.db.prepare(`INSERT INTO evento_projeto (id, prefeitura_id, projeto_id, tipo, origem, autor, em, motivo, descricao)
    SELECT ?, ?, ?, ?, 'cadastro', ?, ?, ?, ? WHERE changes() = 1`)
    .bind(crypto.randomUUID(), e.prefeitura, projeto, tipo, email, em, motivo, `Checklist ${modelo.nome} v${modelo.versao}`);
}

export async function iniciar(e: Equipe, projeto: string, modeloId: string, email: string): Promise<Resultado> {
  if (!pode(e.ator.perfil, 'editar_projeto')) return semPermissao();
  if (!ID_PROJETO.test(projeto) || (modeloId && !idEquipe(modeloId))) return naoEncontrado();
  if (!modeloId) return falha(400, PECA_OBRIGATORIA);
  const [obra, modelo] = await Promise.all([
    consulta(e, 'SELECT id FROM projeto WHERE prefeitura_id = ? AND id = ?', projeto).first(),
    consulta(e, 'SELECT nome, versao, chave_nome FROM checklist_modelo WHERE prefeitura_id = ? AND id = ?', modeloId).first<Modelo>(),
  ]);
  if (!obra || !modelo) return naoEncontrado();
  const em = new Date().toISOString();
  return gravar(e, [
    e.db.prepare(`INSERT INTO checklist (prefeitura_id, id, projeto_id, modelo_id, chave_nome, criado_por_usuario_id, criado_em)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(e.prefeitura, crypto.randomUUID(), projeto, modeloId, modelo.chave_nome, e.ator.id, em),
    evento(e, 'checklist_iniciado', projeto, email, em, null, modelo),
  ], falha(409, MODELOS_MUDARAM));
}

export async function arquivar(e: Equipe, id: string, motivo: string, projeto: string, email: string): Promise<Resultado> {
  if (!pode(e.ator.perfil, 'aprovar_etapa')) return semPermissao();
  if (!ID_DOCUMENTO.test(id) || !ID_PROJETO.test(projeto)) return naoEncontrado();
  const c = await cabecalho(e, id);
  if (!c || c.projeto_id !== projeto) return naoEncontrado();
  if (!motivo.trim()) return falha(400, MOTIVO_OBRIGATORIO);
  if (!textoValido(motivo, LIMITES.motivo)) return falha(400, 'Informe um motivo de até 300 caracteres.');
  const em = new Date().toISOString();
  return gravar(e, [
    e.db.prepare(`UPDATE checklist SET arquivado_em = ?, arquivado_por_usuario_id = ?, motivo_arquivo = ?
      WHERE prefeitura_id = ? AND projeto_id = ? AND id = ? AND arquivado_em IS NULL`)
      .bind(em, e.ator.id, motivo.trim(), e.prefeitura, projeto, id),
    evento(e, 'checklist_arquivado', projeto, email, em, motivo.trim(), c),
  ], falha(409, ARQUIVADO));
}

export async function responder(e: Equipe, id: string, item: number, seqBase: number, campos: URLSearchParams): Promise<Resultado> {
  if (!pode(e.ator.perfil, 'editar_projeto')) return semPermissao();
  if (!ID_DOCUMENTO.test(id) || !Number.isInteger(item) || item < 1 || item > MAX_ITENS) return naoEncontrado();
  const c = await cabecalho(e, id);
  if (!c) return naoEncontrado();
  const existeItem = await consulta(e, `SELECT ordem FROM checklist_item_modelo
    WHERE prefeitura_id = ? AND modelo_id = ? AND ordem = ?`, c.modelo_id, item).first();
  if (!existeItem) return naoEncontrado();
  const documento = campos.get('documento_id');
  if (documento) {
    if (!ID_DOCUMENTO.test(documento)) return naoEncontrado();
    const pertence = await consulta(e, 'SELECT id FROM documento WHERE prefeitura_id = ? AND projeto_id = ? AND id = ?',
      c.projeto_id, documento).first();
    if (!pertence) return naoEncontrado();
  }
  const validada = validarResposta(campos);
  if (!validada.ok) return falha(validada.status, validada.erro);
  const r = validada.resposta;
  if (c.arquivado_em) return falha(409, ARQUIVADO);
  if (!Number.isSafeInteger(seqBase) || seqBase < 0 || seqBase >= Number.MAX_SAFE_INTEGER) {
    return falha(400, 'A versão da resposta é inválida. Recarregue a página.');
  }
  const semMudanca = mensagemDoBanco(new Error('Outra pessoa alterou este item'));
  return gravar(e, [e.db.prepare(`INSERT INTO checklist_resposta
    (prefeitura_id, id, checklist_id, item_ordem, seq, situacao, documento_id, sei_processo, sei_volume, sei_pagina,
      observacao, respondido_por_usuario_id, em)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(e.prefeitura, crypto.randomUUID(), id, item,
    seqBase + 1, r.situacao, r.documento_id, r.sei_processo, r.sei_volume, r.sei_pagina, r.observacao,
    e.ator.id, new Date().toISOString())], semMudanca);
}

export async function nomesAutores(e: Equipe, ids: readonly string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const r = await e.central.prepare(`SELECT id, nome FROM usuario WHERE prefeitura_id = ?
    AND id IN (SELECT value FROM json_each(?))`).bind(e.prefeitura, JSON.stringify([...new Set(ids)])).all();
  return new Map(r.results.map((u) => [u.id, u.nome]));
}

export function referenciaDaResposta(checklist: NonNullable<Awaited<ReturnType<typeof lerChecklist>>>, r: Resposta | undefined) {
  if (!r) return '—';
  const partes: string[] = [];
  if (r.documento_id) partes.push(checklist.documentosPorId.get(r.documento_id)?.nome_original ?? 'Documento removido');
  if (r.sei_processo) {
    const sei = [`SEI ${r.sei_processo}`];
    if (r.sei_volume) sei.push(`volume ${r.sei_volume}`);
    if (r.sei_pagina) sei.push(`página ${r.sei_pagina}`);
    partes.push(sei.join(', '));
  }
  return partes.join(' · ') || '—';
}
