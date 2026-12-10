// Excel do painel Responsáveis (E13), sob /plataforma/. Dados, permissão e isolamento: src/lib/planilha/rotas/responsaveis.ts (os mesmos para CSV e Excel).
import { rotaResponsaveis } from '../../../lib/planilha/rotas/responsaveis.ts';

export const prerender = false;
export const GET = rotaResponsaveis('xlsx');
