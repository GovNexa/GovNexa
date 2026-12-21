import { areaAtual, escopoPessoas, idEquipe, type Equipe } from './equipe.ts';
import type { Usuario } from '../usuarios/index.ts';
import { deslocarDia } from './tarefa-acoes.ts';

interface LinhaTarefa {
  id: string; nome: string; fase: string | null; projeto_id: string; obra: string; cronograma_id: string; revisao: number;
  fim_previsto: string | null; inicio_real: string | null; fim_real: string | null;
  responsavel_usuario_id: string | null; area_id: string | null;
}
interface Comentario { tarefa_id: string; texto: string; em: string }
interface Anexo { tarefa_id: string; id: string; nome_original: string; tipo_mime: string; enviado_por_usuario_id: string }
type Tarefa = LinhaTarefa & { comentarios: Comentario[]; anexos: (Anexo & { removivel: boolean })[] };
const GRUPOS = ['Atrasadas', 'Desta semana', 'Próximas (até 30 dias) e sem prazo'] as const;

export async function minhasTarefas(equipe: Equipe | null, usuario: Usuario, hoje: string, filtro: string | null) {
  const grupos = GRUPOS.map((titulo) => ({ titulo, tarefas: [] as Tarefa[] }));
  const pessoas: { id: string; nome: string }[] = [];
  if (!equipe) return { grupos, pessoas, porPessoa: false };
  const { prefeitura, ator, db } = equipe;
  const escopo = escopoPessoas({ ...usuario, ...ator }, equipe, false);
  const pessoa = escopo.porPessoa ? null : ator.id;
  const diaSemana = new Date(`${hoje}T00:00:00Z`).getUTCDay();
  const segunda = deslocarDia(hoje, -((diaSemana + 6) % 7));
  const domingo = deslocarDia(segunda, 6);
  const horizonte = deslocarDia(hoje, 30);
  const resultado = await db.prepare(`
    SELECT t.id, t.nome, t.fase, t.fim_previsto, t.inicio_real, t.fim_real, t.responsavel_usuario_id, t.area_id,
      t.cronograma_id, c.revisao, p.id AS projeto_id, p.nome AS obra
    FROM etapa_cronograma t JOIN cronograma c ON c.prefeitura_id = t.prefeitura_id AND c.id = t.cronograma_id
    JOIN projeto p ON p.prefeitura_id = c.prefeitura_id AND p.id = c.projeto_id
    WHERE t.prefeitura_id = ? AND t.removida_em IS NULL AND c.editado_na_tela = 1
      AND (? IS NULL OR t.responsavel_usuario_id = ?)
      AND ((t.fim_real IS NULL AND (t.fim_previsto IS NULL OR t.fim_previsto <= ?)) OR t.fim_real BETWEEN ? AND ?)
    ORDER BY coalesce(t.fim_real, t.fim_previsto), c.id, t.ordem
  `).bind(prefeitura, pessoa, pessoa, horizonte, segunda, hoje).all();
  const visiveis = (resultado.results as LinhaTarefa[]).filter((t) =>
    escopo.porPessoa ? escopo.permite(t) : t.responsavel_usuario_id === ator.id);
  if (escopo.porPessoa) {
    const responsaveisVisiveis = new Set(visiveis.map((t) => t.responsavel_usuario_id));
    pessoas.push(...[...equipe.pessoas.values()].filter((p) =>
      escopo.admin || p.id === ator.id || responsaveisVisiveis.has(p.id) || escopo.chefias.has(areaAtual(equipe, p.id)?.id ?? ''),
    ));
    if (filtro && (!idEquipe(filtro) || !pessoas.some((p) => p.id === filtro))) return { grupos, pessoas, porPessoa: true };
  }
  const porId = new Map<string, Tarefa>();
  for (const t of visiveis) {
    if (escopo.porPessoa && filtro && t.responsavel_usuario_id !== filtro) continue;
    const tarefa: Tarefa = { ...t, comentarios: [], anexos: [] };
    const grupo = t.fim_real ? 1 : !t.fim_previsto ? 2 : t.fim_previsto < hoje ? 0 : t.fim_previsto <= domingo ? 1 : 2;
    grupos[grupo].tarefas.push(tarefa);
    porId.set(t.id, tarefa);
  }
  const ids = [...porId.keys()];
  // Cada consulta usa até 80 identificadores e somente tarefas que a sessão pode ver.
  for (let i = 0; i < ids.length; i += 80) {
    const parte = ids.slice(i, i + 80);
    const marcadores = parte.map(() => '?').join(', ');
    const [comentarios, anexos] = await Promise.all([
      db.prepare(`SELECT tarefa_id, texto, em FROM tarefa_evento WHERE prefeitura_id = ? AND tipo = 'comentario'
        AND tarefa_id IN (${marcadores}) ORDER BY em, id`).bind(prefeitura, ...parte).all(),
      db.prepare(`SELECT tarefa_id, id, nome_original, tipo_mime, enviado_por_usuario_id FROM tarefa_anexo WHERE prefeitura_id = ?
        AND removido_em IS NULL AND tarefa_id IN (${marcadores}) ORDER BY enviado_em, id`).bind(prefeitura, ...parte).all(),
    ]);
    for (const comentario of comentarios.results as Comentario[]) porId.get(comentario.tarefa_id)?.comentarios.push(comentario);
    for (const anexo of anexos.results as Anexo[]) {
      const t = porId.get(anexo.tarefa_id);
      if (!t) continue;
      const area = !t.fim_real && t.responsavel_usuario_id ? areaAtual(equipe, t.responsavel_usuario_id)?.id : t.area_id;
      t.anexos.push({ ...anexo, removivel: escopo.admin || anexo.enviado_por_usuario_id === ator.id || !!area && escopo.chefias.has(area) });
    }
  }
  return { grupos, pessoas, porPessoa: escopo.porPessoa };
}
