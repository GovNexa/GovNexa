import type { Cronograma } from '../cronograma/tipos.ts';
import type { EtapaCronograma } from '../cronograma/tipos.ts';
import type { RegistroLog } from './tipos.ts';

export function protegerAutores(registros: RegistroLog[], cronogramas: Cronograma[], escopo: {
  admin: boolean;
  permite(tarefa: EtapaCronograma): boolean;
}): RegistroLog[] {
  if (escopo.admin) return registros;
  const tarefasVisiveis = new Set(cronogramas.flatMap((c) => c.fases.flatMap((f) =>
    f.etapas.filter(escopo.permite).map((t) => t.id))));
  return registros.map((r) => {
    if (r.origem !== 'cronograma' || r.tipo === 'cronograma_criado') return r;
    const id = (r.campos as { tarefa_id?: unknown } | undefined)?.tarefa_id;
    return typeof id === 'string' && tarefasVisiveis.has(id) ? r : { ...r, autor: '' };
  });
}
