// Excel do relatório de inconsistências (E10), sob /plataforma/. Dados, permissão e isolamento: src/lib/planilha/rotas/inconsistencias.ts (os mesmos para CSV e Excel).
import { rotaInconsistencias } from '../../../lib/planilha/rotas/inconsistencias.ts';

export const prerender = false;
export const GET = rotaInconsistencias('xlsx');
