import test from 'node:test';
import assert from 'node:assert/strict';
import { baixarDocumento, verDocumento, type BucketR2, type Contexto } from '../../src/lib/documentos/servico.ts';
import { baixarAnexoTarefa, verAnexoTarefa } from '../../src/lib/cronograma/tarefa-anexos.ts';
import type { ContextoTarefa } from '../../src/lib/cronograma/tarefa-acoes.ts';
import type { DocumentoComChave } from '../../src/lib/documentos/repositorio.ts';
import { cabecalhoArquivo, cabecalhoDownload, TIPOS } from '../../src/lib/documentos/regras.ts';
import {
  ajustarPrevia, CSP_PREVIA, ERRO_PREVIA, espiarInicio, podePrevia, tipoPrevia,
} from '../../src/lib/documentos/previa.ts';
import type { Usuario } from '../../src/lib/usuarios/index.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const PREFEITURA = 1;
const PDF = new TextEncoder().encode('%PDF-1.7\nArquivo fictício');
const HTML = new TextEncoder().encode('<html>Arquivo de teste</html>');

function fluxo(...partes: Uint8Array[]) {
  return new ReadableStream<Uint8Array>({
    pull(destino) {
      const parte = partes.shift();
      if (parte) destino.enqueue(parte);
      else destino.close();
    },
  }, { highWaterMark: 0 });
}

function montar({ bytes = PDF, nome = 'arquivo.pdf', mime = TIPOS.pdf.mime, prefeitura = PREFEITURA,
  removido = false, tarefaRemovida = false, cronogramaAusente = false, obraVisivel = true,
  permitido = true, semObjeto = false, erroR2 = false } = {}) {
  const usuario: Usuario = {
    id: 'u1', email: 'leitura@exemplo.invalid', nome: 'Perfil fictício', cargo: null, perfil: 'leitura',
    prefeitura_id: prefeitura, ativo: permitido, criado_em: '', atualizado_em: '',
  };
  const registro: DocumentoComChave = {
    id: ID, projeto_id: 'P-EXEMPLO', nome_original: nome, tipo_mime: mime, tamanho_bytes: bytes.length,
    chave_r2: 'chave-ficticia', sha256: '', enviado_por: '', enviado_em: '', tipo_codigo: null,
  };
  const repositorio = {
    prefeituraId: prefeitura,
    documentos: { async obter(id: string) { return id === ID && prefeitura === PREFEITURA && !removido ? registro : null; } },
  } as Contexto['repositorio'];
  const leituras: string[] = [];
  const bucket: BucketR2 = {
    async put() { assert.fail('Prévia é somente leitura'); },
    async delete() { assert.fail('Prévia é somente leitura'); },
    async get(chave) {
      leituras.push(chave);
      if (erroR2) throw new Error('R2 indisponível');
      return semObjeto ? null : { body: fluxo(bytes), size: bytes.length };
    },
  };
  const c = { repositorio, usuario, bucket };
  const db = {
    prepare(sql: string) {
      assert.match(sql, /WHERE a\.prefeitura_id = \? AND a\.id = \? AND a\.removido_em IS NULL AND t\.removida_em IS NULL/);
      assert.match(sql, /JOIN cronograma c ON c\.prefeitura_id = t\.prefeitura_id AND c\.id = t\.cronograma_id/);
      return { bind(pref: number, id: string) { return { async first() {
        return pref === PREFEITURA && id === ID && !removido && !tarefaRemovida && !cronogramaAusente ? registro : null;
      } }; } };
    },
  } as ContextoTarefa['db'];
  const tarefa = { db, usuario };
  const verObra = async (id: string) => id === registro.projeto_id && obraVisivel;
  return {
    documento: (id = ID) => verDocumento(c, id), downloadDocumento: () => baixarDocumento(c, ID),
    anexo: (id = ID) => verAnexoTarefa(tarefa, bucket, id, verObra),
    downloadAnexo: () => baixarAnexoTarefa(tarefa, bucket, ID, verObra), leituras,
  };
}

test('prévia usa a lista fechada de tipos e compara a extensão', () => {
  assert.equal(tipoPrevia('application/pdf'), 'pdf');
  for (const mime of ['image/png', 'image/jpeg', 'image/webp']) assert.equal(tipoPrevia(mime), 'imagem');
  for (const mime of [TIPOS.docx.mime, TIPOS.xlsx.mime, 'image/svg+xml', 'text/html', 'application/xml', 'image/gif', '']) {
    assert.equal(tipoPrevia(mime), null);
  }
  assert.equal(podePrevia('a.pdf', 'application/pdf'), true);
  assert.equal(podePrevia('a.png', 'application/pdf'), false);
  assert.equal(podePrevia('a.svg', 'image/png'), false);
});

test('espiarInicio reúne o prefixo e reemite todos os bytes na ordem', async () => {
  const bytes = Uint8Array.from({ length: 106 }, (_, i) => i);
  const resultado = await espiarInicio(fluxo(bytes.slice(0, 1), bytes.slice(1, 6), bytes.slice(6)));
  assert.deepEqual(resultado.inicio, bytes.slice(0, 16));
  assert.deepEqual(new Uint8Array(await new Response(resultado.corpo).arrayBuffer()), bytes);
  const curto = await espiarInicio(fluxo(bytes.slice(0, 3)));
  assert.deepEqual(curto.inicio, bytes.slice(0, 3));
  assert.deepEqual(new Uint8Array(await new Response(curto.corpo).arrayBuffer()), bytes.slice(0, 3));
});

for (const [origem, baixar] of [['documento', 'downloadDocumento'], ['anexo', 'downloadAnexo']] as const) {
  test(`${origem} PDF válido tem oito cabeçalhos e faz uma leitura do R2`, async () => {
    const dados = montar();
    const r = await dados[origem]();
    assert.ok(r instanceof Response);
    assert.equal(r.status, 200);
    assert.deepEqual(Object.fromEntries(r.headers), {
      'cache-control': 'private, no-store',
      'content-disposition': 'inline; filename="arquivo.pdf"; filename*=UTF-8\'\'arquivo.pdf',
      'content-length': String(PDF.length), 'content-type': 'application/pdf',
      'cross-origin-resource-policy': 'same-origin', 'referrer-policy': 'same-origin',
      'x-content-type-options': 'nosniff', 'x-govnexa-previa': '1',
    });
    assert.deepEqual(new Uint8Array(await r.arrayBuffer()), PDF);
    assert.deepEqual(dados.leituras, ['chave-ficticia']);
  });

  test(`${origem} recusa assinatura, tamanho e metadados incompatíveis`, async () => {
    for (const dados of [montar({ bytes: HTML }), montar({ bytes: PDF.slice(0, 8) }), montar({ nome: 'arquivo.png' })]) {
      const r = await dados[origem]();
      assert.ok(r instanceof Response);
      assert.equal(r.status, 415);
      assert.equal(r.headers.get('x-govnexa-previa'), '1');
      assert.equal(await r.text(), ERRO_PREVIA);
    }
    const office = montar({ nome: 'arquivo.docx', mime: TIPOS.docx.mime, bytes: Uint8Array.of(80, 75, 3, 4) });
    const previa = await office[origem]();
    assert.ok(previa instanceof Response);
    assert.equal(previa.status, 415);
    assert.equal(await previa.text(), ERRO_PREVIA);
    assert.deepEqual(office.leituras, []);
    const download = await office[baixar]();
    assert.ok(download instanceof Response);
    assert.equal(download.status, 200);
    assert.match(download.headers.get('content-disposition') ?? '', /^attachment;/);
  });

  test(`${origem} preserva permissão e isolamento do download`, async () => {
    for (const [dados, id, status] of [
      [montar({ prefeitura: 2 }), ID, 404], [montar({ removido: true }), ID, 404],
      [montar(), 'id-inválido', 404], [montar({ permitido: false }), ID, 403],
    ] as const) {
      const r = await dados[origem](id);
      assert.ok(!(r instanceof Response) && !r.ok);
      assert.equal(r.status, status);
      assert.deepEqual(dados.leituras, []);
    }
    const ausente = await montar({ semObjeto: true })[origem]();
    assert.deepEqual(ausente, { ok: false, status: 404, erro: origem === 'documento'
      ? 'Arquivo não encontrado no armazenamento.' : 'Comprovante não encontrado.' });
    const indisponivel = await montar({ erroR2: true })[origem]();
    assert.deepEqual(indisponivel, origem === 'documento'
      ? { ok: false, status: 503, erro: 'Armazenamento de documentos indisponível.' }
      : { ok: false, status: 404, erro: 'Comprovante não encontrado.' });
  });
}

test('anexo requer tarefa ativa, cronograma existente e obra visível', async () => {
  for (const dados of [montar({ tarefaRemovida: true }), montar({ cronogramaAusente: true }), montar({ obraVisivel: false })]) {
    assert.deepEqual(await dados.anexo(), { ok: false, status: 404, erro: 'Comprovante não encontrado.' });
    assert.deepEqual(dados.leituras, []);
  }
});

test('cabecalhoArquivo conserva o escape anterior do download', () => {
  const nome = 'a"%;é\u202e.pdf';
  const campos = 'filename="a_____.pdf"; filename*=UTF-8\'\'a%22%25%3B%C3%A9%E2%80%AE.pdf';
  assert.equal(cabecalhoDownload(nome), `attachment; ${campos}`);
  assert.equal(cabecalhoArquivo(nome, 'inline'), `inline; ${campos}`);
});

test('ajustarPrevia só libera rota de prévia marcada e consome o marcador', () => {
  const csp = "default-src 'self'; frame-ancestors 'none'";
  const global = { 'X-Frame-Options': 'DENY', 'Content-Security-Policy': csp };
  for (const rota of ['documentos-projeto/arquivo', 'tarefa/anexo']) {
    const certa = `/plataforma/${rota}/${ID}/previa/`;
    for (const [path, marcador, esperada] of [[certa, '1', true], ['/plataforma/x/', '1', false], [certa, '', false]] as const) {
      const headers = new Headers(global);
      if (marcador) headers.set('X-Govnexa-Previa', marcador);
      ajustarPrevia(path, headers);
      assert.equal(headers.get('X-Frame-Options'), esperada ? 'SAMEORIGIN' : 'DENY');
      assert.equal(headers.get('Content-Security-Policy'), esperada ? CSP_PREVIA : csp);
      assert.equal(headers.has('X-Govnexa-Previa'), false);
    }
  }
});
