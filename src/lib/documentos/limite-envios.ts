/** Janela compartilhada entre documentos e comprovantes, inclusive os já removidos. */
export const LIMITE_ENVIOS_POR_HORA = 30;
export const ERRO_LIMITE_ENVIOS = 'Muitos envios em pouco tempo. Tente de novo mais tarde.';
export const CONTAGEM_ENVIOS = `(
  (SELECT count(*) FROM documento WHERE prefeitura_id = ? AND enviado_por = ? AND enviado_em >= ?) +
  (SELECT count(*) FROM tarefa_anexo WHERE prefeitura_id = ? AND enviado_por_usuario_id = ? AND enviado_em >= ?)
)`;

export function parametrosEnvios(prefeitura: number, email: string, usuario: string, desde: string) {
  return [prefeitura, email, desde, prefeitura, usuario, desde];
}
