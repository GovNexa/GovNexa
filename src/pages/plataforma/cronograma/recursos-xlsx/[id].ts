// Excel de envolvidos e recursos do cronograma (E20), sob /plataforma/. Dados, permissão e isolamento: src/lib/planilha/rotas/recursos.ts (os mesmos para CSV e Excel).
import { rotaRecursos } from '../../../../lib/planilha/rotas/recursos.ts';

export const prerender = false;
export const GET = rotaRecursos('xlsx');
