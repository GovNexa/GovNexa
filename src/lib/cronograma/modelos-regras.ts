// Regras puras dos modelos de cronograma por tipo de obra (entrega 2): texto das tarefas e datas. Sem SQL.
import { texto, TIPOS } from '../carteira/cadastro.ts';
import { normalizarOrdem, validarTarefa } from './planejar.ts';
import { chaveNome } from './responsaveis.ts';

export const MAX_TAREFAS_MODELO = 200;
export const MAX_MODELOS_ATIVOS = 100;
export const MAX_VERSOES_MODELO = 2000;
export const LIMITE_CORPO_MODELO = 262_144;
export const TIPOS_OBRA: readonly string[] = TIPOS;

export interface TarefaModelo { fase: string; nome: string; duracao_prevista: number | null; area_id: string | null }
export interface AreaDoModelo { id: string; nome: string; ativa: number }

const campo = (v: string, max: number) => (Array.from(v).length > max ? null : texto(v, max));

/** Uma tarefa por linha: Fase; Nome; Duração em dias; Área (opcional). Colunas coladas de planilha (tabulação) também valem. */
export function lerTarefasTexto(bruto: string, areas: AreaDoModelo[], hoje: string): { ok: true; tarefas: TarefaModelo[] } | { ok: false; erro: string } {
  const linhas = bruto.split(/\r?\n/);
  const tarefas: (TarefaModelo & { id: string })[] = [];
  for (let i = 0; i < linhas.length; i++) {
    if (!linhas[i].trim()) continue;
    const erro = (m: string) => ({ ok: false as const, erro: `Linha ${i + 1}: ${m}` });
    if (tarefas.length >= MAX_TAREFAS_MODELO) return { ok: false, erro: `Um modelo aceita até ${MAX_TAREFAS_MODELO} tarefas.` };
    const partes = linhas[i].split(linhas[i].includes('\t') ? '\t' : ';').map((p) => p.trim());
    if (partes.length < 3 || partes.length > 4) return erro('use Fase; Nome; Dias; Área (a área é opcional).');
    const [faseBruta, nomeBruto, dias, areaNome = ''] = partes;
    const fase = campo(faseBruta, 80);
    const nome = campo(nomeBruto, 120);
    if (!fase) return erro('a fase é obrigatória e tem até 80 letras.');
    if (!nome) return erro('o nome é obrigatório e tem até 120 letras.');
    if (!/^\d{1,4}$/.test(dias) || Number(dias) > 3650) return erro('a duração é um número de dias de 0 a 3650.');
    let area_id: string | null = null;
    if (areaNome) {
      const area = areas.find((a) => a.ativa === 1 && chaveNome(a.nome) === chaveNome(areaNome));
      if (!area) return erro('área não encontrada ou inativa.');
      area_id = area.id;
    }
    const invalida = validarTarefa({ fase, nome, duracao_prevista: Number(dias), inicio_previsto: null, fim_previsto: null, inicio_real: null, fim_real: null }, hoje);
    if (invalida) return erro(invalida);
    tarefas.push({ id: String(tarefas.length), fase, nome, duracao_prevista: Number(dias), area_id });
  }
  if (!tarefas.length) return { ok: false, erro: 'Informe pelo menos uma tarefa.' };
  // As fases ficam agrupadas, na ordem em que aparecem (mesma regra do cronograma).
  return {
    ok: true,
    tarefas: normalizarOrdem(tarefas).map((o) => {
      const t = tarefas[Number(o.id)];
      return { fase: t.fase, nome: t.nome, duracao_prevista: t.duracao_prevista, area_id: t.area_id };
    }),
  };
}

export function tarefasEmTexto(tarefas: TarefaModelo[], areas: AreaDoModelo[]): string {
  return tarefas.map((t) => {
    const area = areas.find((a) => a.id === t.area_id)?.nome; // inativa também aparece: o salvar acusa o erro
    return [t.fase, t.nome, t.duracao_prevista ?? 0, ...(area ? [area] : [])].join('; ');
  }).join('\n');
}

const somar = (dia: string, n: number): string => {
  const d = new Date(`${dia}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Tarefas em sequência, em dias corridos: cada uma começa quando termina a duração da anterior. Duração 0 = marco no dia. */
export function datasDoModelo<T extends { duracao_prevista: number | null }>(tarefas: T[], inicio: string) {
  let dia = inicio;
  return tarefas.map((t) => {
    if (t.duracao_prevista === null) return { ...t, inicio_previsto: null, fim_previsto: null };
    const saida = { ...t, inicio_previsto: dia as string | null, fim_previsto: somar(dia, Math.max(t.duracao_prevista - 1, 0)) as string | null };
    dia = somar(dia, t.duracao_prevista);
    return saida;
  });
}
