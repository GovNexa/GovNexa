import { texto } from '../carteira/cadastro.ts';
import { idEquipe, pessoaAtiva, type Equipe } from './equipe.ts';

export async function gravarArea(e: Equipe, campos: URLSearchParams): Promise<number> {
  if (e.ator.perfil !== 'admin') return 403;
  const { db, prefeitura, ator } = e;
  const acao = campos.get('acao');
  const area = campos.get('area');
  const usuario = campos.get('usuario');
  const agora = new Date().toISOString();
  if (acao === 'criar' || acao === 'renomear') {
    const nome = texto(campos.get('nome'), 120);
    // ";" e tabulação separam as colunas das tarefas nos modelos de cronograma.
    if (!nome || /[;\t]/.test(campos.get('nome') ?? '')) return 400;
    if (acao === 'criar') {
      await db.batch([db.prepare('INSERT INTO area_equipe (prefeitura_id, id, nome) VALUES (?, ?, ?)')
        .bind(prefeitura, crypto.randomUUID(), nome)]);
      return 200;
    }
    if (!idEquipe(area)) return 400;
    const [r] = await db.batch([db.prepare('UPDATE area_equipe SET nome = ? WHERE prefeitura_id = ? AND id = ?').bind(nome, prefeitura, area)]);
    return r.meta?.changes ? 200 : 404;
  }
  if (acao === 'ativar' || acao === 'desativar') {
    if (!idEquipe(area)) return 400;
    const [r] = await db.batch([db.prepare('UPDATE area_equipe SET ativa = ? WHERE prefeitura_id = ? AND id = ?')
      .bind(acao === 'ativar' ? 1 : 0, prefeitura, area)]);
    return r.meta?.changes ? 200 : 404;
  }
  if (acao === 'encerrar_membro' || acao === 'encerrar_chefia') {
    const vinculo = campos.get('vinculo');
    if (!idEquipe(vinculo)) return 400;
    const tabela = acao === 'encerrar_membro' ? 'membro_area' : 'chefia_area';
    try {
      const [r] = await db.batch([db.prepare(`UPDATE ${tabela} SET ate = ?, encerrado_por = ? WHERE prefeitura_id = ? AND id = ? AND ate IS NULL`)
        .bind(agora, ator.id, prefeitura, vinculo)]);
      return r.meta?.changes ? 200 : 404;
    } catch (erro) {
      if (/só pode ser encerrad|CHECK constraint failed/.test(String(erro))) return 409;
      throw erro;
    }
  }
  if (acao !== 'membro' && acao !== 'chefia') return 400;
  if (!idEquipe(usuario) || !idEquipe(area) || !e.areas.some((a) => a.id === area && a.ativa === 1)) return 400;
  const pessoa = await pessoaAtiva(e.central, prefeitura, usuario);
  if (!pessoa || (acao === 'chefia' && pessoa.perfil !== 'gestor')) return 400;
  const tabela = acao === 'membro' ? 'membro_area' : 'chefia_area';
  const lote = [];
  if (acao === 'membro') {
    lote.push(db.prepare('UPDATE membro_area SET ate = ?, encerrado_por = ? WHERE prefeitura_id = ? AND usuario_id = ? AND ate IS NULL AND area_id <> ?')
      .bind(agora, ator.id, prefeitura, usuario, area));
  }
  lote.push(db.prepare(`INSERT INTO ${tabela} (prefeitura_id, id, usuario_id, area_id, desde, definido_por)
    SELECT ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (
      SELECT 1 FROM ${tabela} WHERE prefeitura_id = ? AND usuario_id = ? AND area_id = ? AND ate IS NULL
    )`).bind(prefeitura, crypto.randomUUID(), usuario, area, agora, ator.id, prefeitura, usuario, area));
  try {
    await db.batch(lote);
  } catch (erro) {
    if (/exige área ativa|UNIQUE constraint failed|CHECK constraint failed: ate/.test(String(erro))) return 409;
    throw erro;
  }
  return 200;
}
