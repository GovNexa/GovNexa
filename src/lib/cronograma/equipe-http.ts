import { mesmaOrigem } from '../documentos/http.ts';
import { dentroDoLimite, type Limitador } from '../seguranca/limite.ts';
import type { Usuario } from '../usuarios/tipos.ts';
import { LIMITE_CORPO_CRONOGRAMA } from './edicao.ts';

export async function lerFormularioEquipe(
  request: Request, usuario: Usuario, autorizar: () => Promise<boolean>, limitador: Limitador,
): Promise<{ campos: URLSearchParams } | { status: number; erro: string }> {
  if (!mesmaOrigem(request) || !(await autorizar())) return { status: 403, erro: 'Sem permissão.' };
  if (!/^application\/x-www-form-urlencoded\s*(;|$)/i.test(request.headers.get('content-type') ?? '')) {
    return { status: 415, erro: 'Formato do pedido inválido.' };
  }
  if (!(await dentroDoLimite(limitador, usuario.prefeitura_id, usuario.email))) {
    return { status: 429, erro: 'Muitas ações em pouco tempo. Tente de novo em um minuto.' };
  }
  const tamanho = request.headers.get('content-length');
  if (!tamanho || !/^\d+$/.test(tamanho) || Number(tamanho) > LIMITE_CORPO_CRONOGRAMA) {
    return { status: 413, erro: 'Pedido grande demais.' };
  }
  const corpo = await request.text();
  if (new TextEncoder().encode(corpo).byteLength > LIMITE_CORPO_CRONOGRAMA) return { status: 413, erro: 'Pedido grande demais.' };
  return { campos: new URLSearchParams(corpo) };
}
