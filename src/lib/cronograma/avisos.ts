// Entrega 5, fase A (L5): avisos SIMULADOS. Nada aqui envia e-mail: grava em `aviso_email` com estado 'simulado'
// e monta o texto que seria enviado. O envio real (fase B) depende de autorização do dono.
// O D1 recebido é sempre o da prefeitura; `prefeitura` vem da sessão, nunca do pedido.
import { dataBr, hojeEmBrasilia } from '../datas.ts';
import type { BancoD1, StatementD1 } from '../repositorio/d1.ts';
import type { Equipe } from './equipe.ts';

/** Avisos imediatos (tarefa nova e mudança de etapa) por pessoa por dia; o excesso entra no resumo. */
export const MAX_IMEDIATOS_PESSOA_DIA = 10;
export const MAX_AVISOS_PREFEITURA_DIA = 500;
export const MAX_DESTINATARIOS_MUDANCA = 50;
export const DIAS_PRAZO_RESUMO = 3;
export const DIAS_GUARDA = 90;
export const MAX_AVISOS_NA_TELA = 200;
const MAX_LINHAS_MENSAGEM = 50;
export const LINK_AVISO = '/plataforma/minhas-tarefas/';

export type TipoAviso = 'nova' | 'prazo' | 'atrasada' | 'macroetapa' | 'resumo';

const somarDias = (dia: string, n: number): string => {
  const d = new Date(`${dia}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
// O dia vem na frente da chave: é por ele que os tetos diários contam.
const chave = (dia: string, tipo: TipoAviso, usuario: string, alvo = '') => `${dia}:${tipo}:${usuario}${alvo ? ':' + alvo : ''}`;

const NA_PREFEITURA_HOJE = `(SELECT count(*) FROM aviso_email WHERE prefeitura_id = ? AND criado_em >= ? AND substr(chave_unica,1,10) = ?) < ${MAX_AVISOS_PREFEITURA_DIA}`;
const IMEDIATOS_DA_PESSOA = `(SELECT count(*) FROM aviso_email WHERE prefeitura_id = ? AND criado_em >= ? AND usuario_id = ? AND tipo IN ('nova','macroetapa') AND substr(chave_unica,1,10) = ?)`;
const TAREFA_ABERTA = `FROM etapa_cronograma t JOIN cronograma c ON c.prefeitura_id = t.prefeitura_id AND c.id = t.cronograma_id
  WHERE t.prefeitura_id = ? AND t.responsavel_usuario_id = ? AND t.removida_em IS NULL AND t.fim_real IS NULL
    AND c.editado_na_tela = 1 AND c.projeto_id IS NOT NULL`;
const COLUNAS = 'prefeitura_id, id, usuario_id, tipo, tarefa_id, projeto_id, chave_unica, estado, criado_em, processado_em';

interface Alvo { prefeitura: number; usuario: string; agora: string }

/** Apaga o que passou do prazo de guarda (o gatilho do banco só aceita linhas com mais de 90 dias). */
export async function expurgarAvisos(db: BancoD1, prefeitura: number): Promise<void> {
  await db.batch([db.prepare(`DELETE FROM aviso_email WHERE prefeitura_id = ? AND julianday(criado_em) < julianday('now', '-${DIAS_GUARDA} days')`).bind(prefeitura)]);
}

/** Grava o aviso imediato; se a pessoa já bateu o teto do dia, garante o resumo do dia no lugar dele. */
function loteImediato(db: BancoD1, a: Alvo, tipo: 'nova' | 'macroetapa', tarefa: string | null, projeto: string | null): StatementD1[] {
  const { prefeitura, usuario, agora } = a;
  const dia = hojeEmBrasilia(new Date(agora));
  const unica = chave(dia, tipo, usuario, tarefa ?? projeto ?? '');
  // A condição do alvo (tarefa ainda aberta e da pessoa) é conferida no próprio comando.
  const filtro = tipo === 'nova' ? 'AND t.id = ?' : 'AND c.projeto_id = ?';
  const alvo = (tipo === 'nova' ? tarefa : projeto)!;
  const existe = `EXISTS (SELECT 1 ${TAREFA_ABERTA} ${filtro})`;
  const doDia = [prefeitura, dia, dia] as const;
  const daPessoa = [prefeitura, dia, usuario, dia] as const;
  const daTarefa = [prefeitura, usuario, alvo] as const;
  return [
    db.prepare(`INSERT INTO aviso_email (${COLUNAS}) SELECT ?, ?, ?, ?, ?, ?, ?, 'simulado', ?, ?
      WHERE ${existe} AND ${IMEDIATOS_DA_PESSOA} < ${MAX_IMEDIATOS_PESSOA_DIA} AND ${NA_PREFEITURA_HOJE}`)
      .bind(prefeitura, crypto.randomUUID(), usuario, tipo, tarefa, projeto, unica, agora, agora, ...daTarefa, ...daPessoa, ...doDia),
    db.prepare(`INSERT INTO aviso_email (${COLUNAS}) SELECT ?, ?, ?, 'resumo', NULL, NULL, ?, 'simulado', ?, ?
      WHERE ${existe} AND ${IMEDIATOS_DA_PESSOA} >= ${MAX_IMEDIATOS_PESSOA_DIA}
        AND NOT EXISTS (SELECT 1 FROM aviso_email WHERE prefeitura_id = ? AND chave_unica = ?) AND ${NA_PREFEITURA_HOJE}`)
      .bind(prefeitura, crypto.randomUUID(), usuario, chave(dia, 'resumo', usuario), agora, agora, ...daTarefa, ...daPessoa, prefeitura, unica, ...doDia),
  ];
}

/** Gatilho: tarefa nova ou troca para a pessoa. Quem chama já conferiu no central que ela está ativa. Nunca lança. */
export async function avisarTarefaNova(db: BancoD1, prefeitura: number, usuario: string, tarefa: string, agora: string): Promise<void> {
  try {
    const linha = await db.prepare(`SELECT c.projeto_id ${TAREFA_ABERTA} AND t.id = ?`).bind(prefeitura, usuario, tarefa).first<{ projeto_id: string }>();
    if (!linha) return;
    await db.batch(loteImediato(db, { prefeitura, usuario, agora }, 'nova', tarefa, linha.projeto_id));
    await expurgarAvisos(db, prefeitura);
  } catch {
    console.warn('[avisos] falha ao registrar aviso de tarefa nova');
  }
}

/** Gatilho: a obra mudou de macroetapa. Avisa quem tem tarefa aberta nela. Nunca lança. */
export async function avisarMacroetapa(env: unknown, prefeitura: number, projeto: string, agora = new Date().toISOString()): Promise<void> {
  try {
    const e = env as Record<string, BancoD1 | undefined> | undefined;
    const central = e?.DB_CENTRAL;
    const db = e?.[`DB_PREFEITURA_${prefeitura}`];
    if (!central || !db) return;
    const [donos, ativos] = await Promise.all([
      db.prepare(`SELECT DISTINCT t.responsavel_usuario_id AS id FROM etapa_cronograma t
        JOIN cronograma c ON c.prefeitura_id = t.prefeitura_id AND c.id = t.cronograma_id
        WHERE t.prefeitura_id = ? AND c.projeto_id = ? AND c.editado_na_tela = 1 AND t.responsavel_usuario_id IS NOT NULL
          AND t.removida_em IS NULL AND t.fim_real IS NULL ORDER BY t.responsavel_usuario_id`).bind(prefeitura, projeto).all(),
      central.prepare('SELECT id FROM usuario WHERE prefeitura_id = ? AND ativo = 1').bind(prefeitura).all(),
    ]);
    const validos = new Set(ativos.results.map((u) => String(u.id)));
    const destinatarios = donos.results.map((r) => String(r.id)).filter((id) => validos.has(id)).slice(0, MAX_DESTINATARIOS_MUDANCA);
    if (!destinatarios.length) return;
    await db.batch(destinatarios.flatMap((usuario) => loteImediato(db, { prefeitura, usuario, agora }, 'macroetapa', null, projeto)));
    await expurgarAvisos(db, prefeitura);
  } catch {
    console.warn('[avisos] falha ao registrar aviso de mudança de etapa');
  }
}

/** Botão "gerar resumo de hoje": uma linha por pessoa ativa com tarefa atrasada ou com prazo em até 3 dias. */
export async function gerarResumo(e: Equipe, agora = new Date().toISOString()): Promise<number> {
  const { db, prefeitura } = e;
  const dia = hojeEmBrasilia(new Date(agora));
  await expurgarAvisos(db, prefeitura);
  const { results } = await db.prepare(`SELECT DISTINCT t.responsavel_usuario_id AS id FROM etapa_cronograma t
    JOIN cronograma c ON c.prefeitura_id = t.prefeitura_id AND c.id = t.cronograma_id
    WHERE t.prefeitura_id = ? AND t.responsavel_usuario_id IS NOT NULL AND t.removida_em IS NULL AND t.fim_real IS NULL
      AND c.editado_na_tela = 1 AND c.projeto_id IS NOT NULL AND t.fim_previsto <= ?
    ORDER BY t.responsavel_usuario_id`).bind(prefeitura, somarDias(dia, DIAS_PRAZO_RESUMO)).all();
  const pessoas = results.map((r) => String(r.id)).filter((id) => e.pessoas.has(id));
  let criados = 0;
  for (let i = 0; i < pessoas.length; i += 50) {
    const lote = pessoas.slice(i, i + 50).map((usuario) => db.prepare(`INSERT INTO aviso_email (${COLUNAS})
      SELECT ?, ?, ?, 'resumo', NULL, NULL, ?, 'simulado', ?, ? WHERE ${NA_PREFEITURA_HOJE}`)
      .bind(prefeitura, crypto.randomUUID(), usuario, chave(dia, 'resumo', usuario), agora, agora, prefeitura, dia, dia));
    // Repetido no mesmo dia: o gatilho do banco ignora a linha (changes = 0).
    for (const r of await db.batch(lote)) criados += r.meta?.changes ?? 0;
  }
  return criados;
}

export interface ItemMensagem { tarefa: string; obra: string; prazo: string | null; situacao?: string }

const escapar = (t: string) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const umaLinha = (t: string) => t.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();

function linkAbsoluto(origem: unknown): string {
  try {
    const u = new URL(String(origem));
    if (u.protocol === 'https:' || u.protocol === 'http:') return new URL(LINK_AVISO, u.origin).href;
  } catch { /* sem origem configurada: fica o caminho */ }
  return LINK_AVISO;
}

/** O que seria enviado: só nome da tarefa, obra e prazo. `origem` é a ORIGEM_PUBLICA, nunca o Host do pedido. */
export function montarMensagem(m: { tipo: TipoAviso; itens: ItemMensagem[]; origem: unknown }) {
  const primeiro = m.itens[0];
  const assunto = umaLinha(m.tipo === 'macroetapa' ? `A obra ${primeiro?.obra ?? ''} mudou de etapa`
    : m.tipo === 'resumo' ? 'Resumo das suas tarefas'
      : `Nova tarefa: ${primeiro?.tarefa ?? ''}`).slice(0, 200);
  const linhas = m.itens.slice(0, MAX_LINHAS_MENSAGEM).map((i) =>
    umaLinha(`${i.situacao ? i.situacao + ': ' : ''}${i.tarefa} | Obra: ${i.obra} | Prazo: ${i.prazo ? dataBr(i.prazo) : 'sem prazo'}`));
  if (m.itens.length > MAX_LINHAS_MENSAGEM) linhas.push(`E mais ${m.itens.length - MAX_LINHAS_MENSAGEM}.`);
  const link = linkAbsoluto(m.origem);
  const texto = [...linhas, `Ver em Minhas tarefas: ${link}`].join('\n');
  const html = `<ul>${linhas.map((l) => `<li>${escapar(l)}</li>`).join('')}</ul><p><a href="${escapar(link)}">Ver em Minhas tarefas</a></p>`;
  return { assunto, linhas, link, texto, html };
}

export interface AvisoVisto {
  id: string; tipo: TipoAviso; estado: string; criado_em: string; pessoa: string;
  mensagem: ReturnType<typeof montarMensagem> | null;
}
interface LinhaAviso { id: string; usuario_id: string; tipo: TipoAviso; tarefa_id: string | null; projeto_id: string | null; estado: string; criado_em: string }
interface Aberta { id: string; nome: string; fim_previsto: string | null; usuario: string; projeto_id: string; obra: string }

/**
 * Lista os avisos e faz a conferência "da hora do envio": usuário ativo e da prefeitura, tarefa aberta e ainda dele.
 * O que não passa vira 'descartado'. `e.pessoas` só tem usuários ativos desta prefeitura.
 */
export async function lerAvisos(e: Equipe, origem: unknown): Promise<AvisoVisto[]> {
  const { db, prefeitura } = e;
  await expurgarAvisos(db, prefeitura);
  const { results } = await db.prepare(`SELECT id, usuario_id, tipo, tarefa_id, projeto_id, estado, criado_em FROM aviso_email
    WHERE prefeitura_id = ? ORDER BY criado_em DESC, id LIMIT ${MAX_AVISOS_NA_TELA}`).bind(prefeitura).all();
  const avisos = results as LinhaAviso[];
  if (!avisos.length) return [];
  const diaDe = (a: LinhaAviso) => hojeEmBrasilia(new Date(a.criado_em));
  const desde = avisos.reduce((menor, a) => (a.criado_em < menor ? a.criado_em : menor), avisos[0].criado_em).slice(0, 10);
  const [abertas, trocas, mudancas, imediatos] = await Promise.all([
    db.prepare(`SELECT t.id, t.nome, t.fim_previsto, t.responsavel_usuario_id AS usuario, p.id AS projeto_id, p.nome AS obra
      FROM etapa_cronograma t JOIN cronograma c ON c.prefeitura_id = t.prefeitura_id AND c.id = t.cronograma_id
      JOIN projeto p ON p.prefeitura_id = c.prefeitura_id AND p.id = c.projeto_id
      WHERE t.prefeitura_id = ? AND t.responsavel_usuario_id IS NOT NULL AND t.removida_em IS NULL AND t.fim_real IS NULL
        AND c.editado_na_tela = 1 ORDER BY t.fim_previsto, t.id`).bind(prefeitura).all(),
    db.prepare('SELECT tarefa_id, para_usuario_id, registrado_em AS em FROM troca_responsavel WHERE prefeitura_id = ? AND para_usuario_id IS NOT NULL AND registrado_em >= ?')
      .bind(prefeitura, desde).all(),
    db.prepare("SELECT projeto_id, em FROM evento_projeto WHERE prefeitura_id = ? AND tipo = 'mover_macroetapa' AND em >= ?")
      .bind(prefeitura, desde).all(),
    db.prepare("SELECT usuario_id, tipo, tarefa_id, projeto_id, criado_em FROM aviso_email WHERE prefeitura_id = ? AND tipo IN ('nova','macroetapa') AND criado_em >= ?")
      .bind(prefeitura, desde).all(),
  ]);
  const tarefas = abertas.results as Aberta[];
  const comAviso = new Set(imediatos.results.map((a) =>
    `${hojeEmBrasilia(new Date(String(a.criado_em)))}:${a.tipo}:${a.usuario_id}:${a.tipo === 'nova' ? a.tarefa_id : a.projeto_id}`));
  const trocadas = new Set(trocas.results.map((t) => `${hojeEmBrasilia(new Date(String(t.em)))}:${t.para_usuario_id}:${t.tarefa_id}`));
  const movidos = new Set(mudancas.results.map((m) => `${hojeEmBrasilia(new Date(String(m.em)))}:${m.projeto_id}`));
  const item = (t: Aberta, situacao?: string): ItemMensagem => ({ tarefa: t.nome, obra: t.obra, prazo: t.fim_previsto, ...(situacao ? { situacao } : {}) });

  function itensDe(a: LinhaAviso): ItemMensagem[] {
    const minhas = tarefas.filter((t) => t.usuario === a.usuario_id);
    if (a.tipo === 'macroetapa') return minhas.filter((t) => t.projeto_id === a.projeto_id).map((t) => item(t));
    if (a.tipo !== 'resumo') return minhas.filter((t) => t.id === a.tarefa_id).map((t) => item(t));
    const dia = diaDe(a);
    const limite = somarDias(dia, DIAS_PRAZO_RESUMO);
    return minhas.flatMap((t) => {
      if (t.fim_previsto && t.fim_previsto <= limite) return [item(t, t.fim_previsto < dia ? 'Atrasada' : 'Prazo próximo')];
      // Excesso do teto de avisos imediatos: entra aqui.
      if (trocadas.has(`${dia}:${a.usuario_id}:${t.id}`) && !comAviso.has(`${dia}:nova:${a.usuario_id}:${t.id}`)) return [item(t, 'Nova')];
      if (movidos.has(`${dia}:${t.projeto_id}`) && !comAviso.has(`${dia}:macroetapa:${a.usuario_id}:${t.projeto_id}`)) return [item(t, 'Obra mudou de etapa')];
      return [];
    });
  }

  const descartar: StatementD1[] = [];
  const vistos = avisos.map((a): AvisoVisto => {
    const pessoa = e.pessoas.get(a.usuario_id);
    let estado = a.estado;
    const itens = pessoa && estado === 'simulado' ? itensDe(a) : [];
    if (estado === 'simulado' && !itens.length) {
      estado = 'descartado';
      descartar.push(db.prepare("UPDATE aviso_email SET estado = 'descartado' WHERE prefeitura_id = ? AND id = ? AND estado = 'simulado'").bind(prefeitura, a.id));
    }
    return {
      id: a.id, tipo: a.tipo, estado, criado_em: a.criado_em, pessoa: pessoa?.nome ?? 'Usuário inativo',
      mensagem: estado === 'simulado' ? montarMensagem({ tipo: a.tipo, itens, origem }) : null,
    };
  });
  for (let i = 0; i < descartar.length; i += 50) await db.batch(descartar.slice(i, i + 50));
  return vistos;
}
