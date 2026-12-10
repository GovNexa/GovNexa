// Excel da Gestão das licitações (E12), sob /plataforma/. Dados, permissão e isolamento: src/lib/planilha/rotas/licitacoes.ts (os mesmos para CSV e Excel).
import { rotaLicitacoes } from '../../../lib/planilha/rotas/licitacoes.ts';

export const prerender = false;
export const GET = rotaLicitacoes('xlsx');
