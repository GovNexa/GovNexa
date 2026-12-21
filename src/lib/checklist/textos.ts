export const AVISO_ANTES = 'Este checklist é uma conferência interna. Ele ';
export const AVISO_PARECER = 'não é parecer jurídico';
export const AVISO_MEIO = ' e não substitui a análise da assessoria jurídica nem do controle interno. Ter 100% dos itens marcados ';
export const AVISO_COMPROVA = 'não comprova';
export const AVISO_DEPOIS = ' que a contratação está de acordo com a Lei nº 14.133/2021.';
export const REGISTRO = 'O GovNexa não escreve documentos: ele registra a conferência e onde está a prova (documento anexado ou processo SEI, volume e página).';
export const BASE_LEGAL = 'Referência indicativa; confira o texto vigente da lei.';
export const INDISPONIVEL = 'O checklist está disponível quando o banco da prefeitura está conectado.';
export const NAO_ENCONTRADO = 'Checklist não encontrado.';
export const SEM_PERMISSAO = 'Sem permissão.';
export const REFERENCIA_OBRIGATORIA = 'Para marcar "Atende", indique um documento ou o processo SEI com a página.';
export const OBSERVACAO_OBRIGATORIA = 'Explique por que o item não se aplica.';
export const MOTIVO_OBRIGATORIO = 'Informe o motivo do arquivamento.';
export const PECA_OBRIGATORIA = 'Escolha a peça do checklist.';
export const DOCUMENTO_REMOVIDO = 'Documento removido: indique outra referência.';
export const MODELOS_MUDARAM = 'Os modelos foram alterados por outra pessoa. Recarregue a página e tente de novo.';
export const ITEM_MUDOU = 'Outra pessoa alterou este item. Recarregue a página e confira.';
export const ARQUIVADO = 'Este checklist está arquivado.';
export const USUARIO_REMOVIDO = 'usuário removido';
export const ROTULOS = {
  pendente: 'Pendente', atende: 'Atende', nao_atende: 'Não atende', nao_se_aplica: 'Não se aplica',
} as const;

export const percentual = (pct: number | null) => pct === null ? '—' : `${pct}%`;
export const resumoConformidade = (r: { atende: number; aplicaveis: number; pct: number | null }) =>
  `Conformidade declarada: ${r.atende} de ${r.aplicaveis} itens aplicáveis (${percentual(r.pct)})`;

const mensagens: [RegExp, string][] = [
  [/Outra pessoa alterou este item|UNIQUE[^\r\n]*\bchecklist_resposta\b/i, ITEM_MUDOU],
  [/Já existe um checklist ativo desta peça neste projeto\./, 'Já existe um checklist ativo desta peça neste projeto.'],
  [/Modelo de checklist inativo|Conflito de versão do modelo de checklist|UNIQUE[^\r\n]*\bchecklist_modelo\b/i, MODELOS_MUDARAM],
  [/Há uma versão mais nova deste modelo\. Reative a mais recente\./, 'Há uma versão mais nova deste modelo. Reative a mais recente.'],
  [/Este checklist está arquivado\./, ARQUIVADO],
  [/Documento removido ou de outro projeto/, 'O documento escolhido foi removido ou não é deste projeto. Escolha outro.'],
  [/Limite de 50 alterações do item/, 'Este item chegou ao limite de 50 alterações.'],
  [/Limite de 3000 alterações do checklist/, 'Este checklist chegou ao limite de 3000 alterações. Arquive e inicie outro.'],
  [/Limite de 50 checklists no projeto/, 'Este projeto chegou ao limite de 50 checklists.'],
  [/Limite de 2000 modelos de checklist/, 'A prefeitura chegou ao limite de 2000 versões de modelos de checklist.'],
];

export function mensagemDoBanco(erro: unknown): { status: number; erro: string } {
  const mensagem = String(erro);
  if (mensagem.includes('Item não pertence ao checklist')) return { status: 404, erro: NAO_ENCONTRADO };
  const conhecida = mensagens.find(([padrao]) => padrao.test(mensagem));
  return conhecida ? { status: 409, erro: conhecida[1] } : { status: 500, erro: 'Não foi possível gravar. Tente de novo.' };
}
