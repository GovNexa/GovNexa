// Tipos do histórico de alterações (log) do GovNexa. A tela, o CSV, o importador e o banco usam estes rótulos.
import type { OrigemEvento, RegistroHistorico } from '../carteira/movimentacao.ts';
import type { TipoEventoCronograma } from '../cronograma/planejar.ts';
import type { TipoEventoItem } from '../cronograma/recursos.ts';

/** Tipos do motor ('passo', 'pendencia'...) mais os que só o log conhece ('criado', 'removido', 'carga'). */
export type TipoAcaoLog = RegistroHistorico['tipo'] | 'registrar_passo' | 'resolver_pendencia' | 'criado' | 'removido' | 'carga' | 'sala_aberta' | 'sala_reuniao' | 'sala_item' | 'sala_encerrada' | 'sala_projeto_incluido' | 'sala_projeto_retirado' | 'reuniao_registrada' | 'acao_criada' | 'localizacao_alterada' | 'documento_classificado' | 'foto_enviada' | 'foto_removida' | 'csv_pessoas_gerado' | TipoEventoCronograma | TipoEventoItem |
  'tarefa_iniciada' | 'tarefa_concluida' | 'tarefa_reaberta' | 'tarefa_comentada' | 'tarefa_anexo_enviado' | 'tarefa_anexo_removido' | 'checklist_iniciado' | 'checklist_arquivado';

/** Registro do log: o histórico do motor, com tipos extras, nome do projeto e marca de simulação (não gravado). */
export type RegistroLog = Omit<RegistroHistorico, 'tipo'> & {
  tipo: TipoAcaoLog;
  projeto_nome?: string | null;
  simulado?: boolean;
};

export const ROTULO_ACAO: Record<TipoAcaoLog, string> = {
  mover_macroetapa: 'Mudança de etapa',
  registrar_passo: 'Passo registrado',
  passo: 'Passo registrado',
  resolver_pendencia: 'Pendência resolvida',
  pendencia: 'Pendência resolvida',
  atualizar_campos: 'Campos alterados',
  criado: 'Projeto incluído',
  removido: 'Projeto retirado da planilha',
  carga: 'Carga da planilha',
  sala_aberta: 'Sala de guerra aberta',
  sala_reuniao: 'Reunião da sala de guerra',
  sala_item: 'Item da sala de guerra',
  sala_encerrada: 'Sala de guerra encerrada',
  sala_projeto_incluido: 'Projeto incluído na sala de guerra',
  sala_projeto_retirado: 'Projeto retirado da sala de guerra',
  reuniao_registrada: 'Reunião semanal registrada',
  acao_criada: 'Ação criada na reunião',
  localizacao_alterada: 'Localização cadastrada',
  documento_classificado: 'Tipo de documento alterado',
  foto_enviada: 'Foto enviada',
  foto_removida: 'Foto removida',
  csv_pessoas_gerado: 'CSV por pessoa gerado',
  checklist_iniciado: 'Checklist de conformidade iniciado',
  checklist_arquivado: 'Checklist de conformidade arquivado',
  cronograma_criado: 'Cronograma criado',
  tarefa_iniciada: 'Tarefa iniciada',
  tarefa_concluida: 'Tarefa concluída',
  tarefa_reaberta: 'Tarefa reaberta',
  tarefa_comentada: 'Comentário registrado',
  tarefa_anexo_enviado: 'Comprovante anexado à tarefa',
  tarefa_anexo_removido: 'Comprovante removido da tarefa',
  tarefa_incluida: 'Tarefa incluída no cronograma',
  tarefa_alterada: 'Tarefa do cronograma alterada',
  responsavel_trocado: 'Responsável da tarefa trocado',
  tarefas_reordenadas: 'Tarefas do cronograma reordenadas',
  tarefa_removida: 'Tarefa removida do cronograma',
  envolvido_incluido: 'Envolvido incluído na tarefa',
  envolvido_alterado: 'Envolvido da tarefa alterado',
  envolvido_removido: 'Envolvido removido da tarefa',
  recurso_incluido: 'Recurso incluído na tarefa',
  recurso_alterado: 'Recurso da tarefa alterado',
  recurso_removido: 'Recurso removido da tarefa',
};

export const ROTULO_ORIGEM: Record<OrigemEvento | 'reuniao', string> = {
  kanban: 'Kanban',
  ficha: 'Ficha do projeto',
  pendencia: 'Pendências de etapa',
  sei: 'SEI',
  importacao: 'Importação da planilha',
  cadastro: 'Cadastro de projeto',
  sala: 'Sala de guerra',
  reuniao: 'Reunião semanal',
  cronograma: 'Cronograma',
};

/** Tipos de ação que aparecem no filtro (cada rótulo uma vez). */
export const ACOES_FILTRO: TipoAcaoLog[] = ['mover_macroetapa', 'registrar_passo', 'resolver_pendencia', 'atualizar_campos', 'criado', 'removido', 'carga'];
