import { cabecalhoArquivo, extensaoDe, TIPOS } from './regras.ts';

export const TIPOS_PREVIA: ReadonlySet<string> = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);
export const ERRO_PREVIA = 'Não foi possível mostrar a prévia deste arquivo. Use Baixar.';
export const CSP_PREVIA = "default-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";
export const ROTA_PREVIA = /^\/plataforma\/(documentos-projeto\/arquivo|tarefa\/anexo)\/[0-9a-f-]{36}\/previa\/$/;

declare const FixedLengthStream: (new (tamanho: number) => TransformStream<Uint8Array, Uint8Array>) | undefined;

export function tipoPrevia(mime: string): 'pdf' | 'imagem' | null {
  if (!TIPOS_PREVIA.has(mime)) return null;
  return mime === 'application/pdf' ? 'pdf' : 'imagem';
}

export function podePrevia(nome: string, mime: string): boolean {
  return TIPOS_PREVIA.has(mime) && TIPOS[extensaoDe(nome)]?.mime === mime;
}

export function tam(n: number): string {
  return n >= 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

export async function espiarInicio(corpo: ReadableStream<Uint8Array>, n = 16): Promise<{
  inicio: Uint8Array;
  corpo: ReadableStream<Uint8Array>;
}> {
  const leitor = corpo.getReader();
  const prefixo = new Uint8Array(n);
  let lidos = 0;
  let resto: Uint8Array | undefined;
  let terminou = false;
  try {
    while (lidos < n) {
      const trecho = await leitor.read();
      if (trecho.done) {
        terminou = true;
        leitor.releaseLock();
        break;
      }
      const copiar = Math.min(n - lidos, trecho.value.byteLength);
      prefixo.set(trecho.value.subarray(0, copiar), lidos);
      lidos += copiar;
      if (copiar < trecho.value.byteLength) resto = trecho.value.subarray(copiar);
    }
  } catch (erro) {
    leitor.releaseLock();
    throw erro;
  }

  const inicio = prefixo.subarray(0, lidos);
  return {
    inicio,
    corpo: new ReadableStream<Uint8Array>({
      start(destino) {
        if (inicio.byteLength) destino.enqueue(inicio);
        if (resto) destino.enqueue(resto);
        if (terminou) destino.close();
      },
      async pull(destino) {
        let trecho: ReadableStreamReadResult<Uint8Array>;
        try {
          trecho = await leitor.read();
        } catch (erro) {
          if (!terminou) leitor.releaseLock();
          throw erro;
        }
        if (terminou) return;
        if (trecho.done) {
          terminou = true;
          leitor.releaseLock();
          destino.close();
        } else {
          destino.enqueue(trecho.value);
        }
      },
      async cancel(motivo) {
        if (terminou) return;
        terminou = true;
        try {
          await leitor.cancel(motivo);
        } finally {
          leitor.releaseLock();
        }
      },
    }, { highWaterMark: 0 }),
  };
}

export function conferePrevia(nome: string, inicio: Uint8Array): boolean {
  const tipo = TIPOS[extensaoDe(nome)];
  return inicio.byteLength >= 16 && !!tipo && TIPOS_PREVIA.has(tipo.mime) && tipo.confere(inicio);
}

export function cabecalhosPrevia(nome: string, mime: string, tamanho: number): Record<string, string> {
  return {
    'Content-Type': mime,
    'Content-Length': String(tamanho),
    'Content-Disposition': cabecalhoArquivo(nome, 'inline'),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Referrer-Policy': 'same-origin',
    'X-Govnexa-Previa': '1',
  };
}

export function ajustarPrevia(path: string, headers: Headers): void {
  const marcada = headers.get('X-Govnexa-Previa') === '1';
  headers.delete('X-Govnexa-Previa');
  if (marcada && ROTA_PREVIA.test(path)) {
    headers.set('X-Frame-Options', 'SAMEORIGIN');
    headers.set('Content-Security-Policy', CSP_PREVIA);
    headers.set('Referrer-Policy', 'same-origin');
  }
}

export function respostaSemPrevia(): Response {
  return new Response(ERRO_PREVIA, {
    status: 415,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Govnexa-Previa': '1' },
  });
}

export async function responderPrevia(nome: string, mime: string, objeto: { body: ReadableStream; size: number }): Promise<Response> {
  const { inicio, corpo } = await espiarInicio(objeto.body);
  if (!conferePrevia(nome, inicio)) {
    await corpo.cancel().catch(() => {});
    return respostaSemPrevia();
  }
  const headers = cabecalhosPrevia(nome, mime, objeto.size);
  if (typeof FixedLengthStream === 'undefined') return new Response(corpo, { headers });
  // No Worker, uma stream de tamanho conhecido mantém o Content-Length no envio.
  const fixo = new FixedLengthStream(objeto.size);
  void corpo.pipeTo(fixo.writable).catch(() => {});
  return new Response(fixo.readable, { headers });
}
