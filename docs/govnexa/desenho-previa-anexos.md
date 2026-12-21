# Desenho: anexos com prévia na tela (GovNexa)

Estado: **desenho curto** (🟣 Opus, 21/12/2026, sobre a `main` 57ece5b). Faixa **C** na rota que serve o arquivo e no ajuste de cabeçalhos do Worker; faixa A nas telas. O executor cumpre e pergunta se algo for ambíguo. Sem migração.

## 1. O que existe hoje (lido no código)
- Download de documento: `src/pages/plataforma/documentos-projeto/arquivo/[id].ts` → `baixarDocumento` (`src/lib/documentos/servico.ts:76`), sempre `attachment`, `nosniff`, `private, no-store`. Comprovante de tarefa: `src/pages/plataforma/tarefa/anexo/[id].ts` → `baixarAnexoTarefa` (`src/lib/cronograma/tarefa-anexos.ts:126`), idem. Foto: `verFoto` (`src/lib/fotos/servico.ts:84`), já `inline` e exibida com `<img>` (fora do escopo).
- Upload aceito (`src/lib/documentos/regras.ts:12`, vale para documentos e comprovantes): pdf, png, jpg/jpeg, webp, xlsx, docx, pptx, xls, doc; até 25 MB; extensão **e** assinatura (magic bytes) conferidas no envio; `tipo_mime` gravado vem da tabela, nunca do navegador. GIF e SVG **não** são aceitos.
- **Achado importante:** `atender` (`worker/index.ts:54` e `:78`) sobrescreve, em toda resposta de `/plataforma/*`, os cabeçalhos com `seguranca` (`worker/index.ts:18`): `X-Frame-Options: DENY` e CSP com `frame-ancestors 'none'`. Portanto (a) nenhum PDF da plataforma pode aparecer em `<iframe>`/`<object>`/`<embed>` sem mudar `worker/index.ts`; (b) a CSP própria da foto (`default-src 'none'; sandbox`, `fotos/servico.ts:97`) é descartada hoje. `<img>` não é afetado por `frame-ancestors`, então imagens funcionam sem mudança no Worker. `public/_headers` só vale para estáticos; **não alterar** nem ele nem `wrangler.jsonc`.
- Onde os anexos aparecem: lista de documentos do projeto (`src/pages/plataforma/documentos-projeto/projeto/[id].astro:54`), comprovantes em Minhas tarefas (`src/pages/plataforma/minhas-tarefas/index.astro:89`, dados de `src/lib/cronograma/minhas-tarefas.ts:61`), e a referência a documento no checklist (`src/pages/plataforma/checklist/[id].astro:102`).

## 2. Regras
1. Prévia só para **PDF e imagens** (`application/pdf`, `image/png`, `image/jpeg`, `image/webp`). Lista fechada em `TIPOS_PREVIA`; SVG, HTML, XML, GIF e qualquer outro tipo **nunca** são servidos `inline`. Os demais tipos continuam só com "Baixar".
2. Servir `inline` exige as três condições: `tipo_mime` gravado ∈ `TIPOS_PREVIA`; extensão do `nome_original` corresponde a esse tipo em `TIPOS` (`regras.ts`); os primeiros 16 bytes **lidos do R2 na hora** conferem com a assinatura do tipo (`TIPOS[ext].confere`). Qualquer falha → **415** texto "Não foi possível mostrar a prévia deste arquivo. Use Baixar." (sem servir o conteúdo).
3. Permissão e isolamento **idênticos ao download**: `usuarioPode(usuario,'ver')`; documento lido pelo repositório da prefeitura da sessão; comprovante pela mesma consulta de `baixarAnexoTarefa` (prefeitura, tarefa e cronograma não removidos, obra visível por `verObra`). Outra prefeitura, removido, id inválido ou ausente no R2 → **404** com o mesmo texto do download ("Documento não encontrado." / "Comprovante não encontrado." / "Arquivo não encontrado no armazenamento.").
4. Cabeçalhos da resposta de prévia (200): `Content-Type` = `tipo_mime` gravado; `Content-Length`; `Content-Disposition: inline; filename=...; filename*=UTF-8''...` (mesmo escape de `cabecalhoDownload`); `X-Content-Type-Options: nosniff`; `Cache-Control: private, no-store`; `Cross-Origin-Resource-Policy: same-origin`; `Referrer-Policy: same-origin`; e o marcador interno `X-Govnexa-Previa: 1`. O download atual **não muda** (continua `attachment`).
5. **Ajuste no Worker (depende da decisão D1):** em `worker/index.ts`, nos dois pontos que aplicam `seguranca` em `/plataforma/*`, chamar `ajustarPrevia(path, h)` logo depois do laço. Ela sempre apaga `X-Govnexa-Previa`; só se o marcador era `1` **e** `path` casa com `^/plataforma/(documentos-projeto/arquivo|tarefa/anexo)/[0-9a-f-]{36}/previa/$`, troca `X-Frame-Options` por `SAMEORIGIN` e a CSP por `CSP_PREVIA = "default-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'"`. Nada mais muda no Worker; outras rotas ficam com `DENY`/`'none'`. Vale também para a resposta 415 da prévia (texto puro, seguro).
6. **PDF no iframe:** sem atributo `sandbox` no `<iframe>` e sem `sandbox` na CSP (o leitor de PDF do Chrome/Edge costuma recusar documento em sandbox). Verificação obrigatória em navegador real (V1, seção 6): se algum navegador não renderizar com `CSP_PREVIA`, acrescentar nesta ordem e testar de novo: `object-src 'self'`; depois `style-src 'unsafe-inline'; img-src 'self' data: blob:`. Registrar no PR qual ficou. Imagem: aparece por `<img>` na página do visualizador (CSP global já permite `img-src 'self'`).
7. Visualizador = **página** (não modal, para funcionar sem script e no celular): `/plataforma/previa/<origem>/<id>/`, `origem` ∈ `documento` | `tarefa` (outro valor → 404). Mostra: `Voltar.astro` (volta pela `?volta=`); título = nome do arquivo (escapado pelo Astro, nunca `set:html`); linha "PDF · 1,2 MB" ou "Imagem · 340 KB"; botões **Baixar** (rota atual de download) e **Abrir em nova aba** (rota de prévia, `target="_blank" rel="noopener"`); conteúdo: PDF → `<iframe src=… title="Prévia de <nome>" referrerpolicy="same-origin">` com largura 100% e altura 80vh (60vh no celular); imagem → `<img src=… alt="Prévia de <nome>">` com `max-width:100%; height:auto`; outro tipo → "Este tipo de arquivo não tem prévia. Use Baixar.". Sem D1 aprovada: PDF mostra só o aviso "A prévia de PDF abre em nova aba." + botão **Abrir em nova aba** (navegação de topo não é barrada por `frame-ancestors`).
8. Arquivo maior que 10 MB: a página mostra antes "Arquivo grande (NN MB): a prévia pode demorar." e mantém a prévia (limite de upload já é 25 MB). PDF protegido por senha ou corrompido: o próprio leitor do navegador mostra o erro; a página tem sempre a frase fixa "Se a prévia não aparecer, use Baixar.".
9. Links nas telas usam `comVolta(href, aquiDe(Astro.url))`. Nome do arquivo na lista: link para o visualizador quando o tipo tem prévia; para os demais, continua no download. Sempre um link pequeno "Baixar" ao lado.
10. Sem biblioteca nova (nada no `package.json`). Datas/tamanhos com as funções já usadas na tela (`tam`, `src/lib/datas.ts`).

## 3. Arquivos (caminhos exatos)
Criar:
- `src/lib/documentos/previa.ts` (puro, sem Astro): `TIPOS_PREVIA`; `tipoPrevia(mime): 'pdf'|'imagem'|null`; `podePrevia(nome, mime): boolean` (regra 2, partes 1 e 2); `espiarInicio(corpo: ReadableStream, n = 16): Promise<{ inicio: Uint8Array; corpo: ReadableStream }>` (lê até `n` bytes juntando pedaços e devolve um fluxo que reemite o que leu e depois o resto); `conferePrevia(nome, inicio): boolean`; `cabecalhosPrevia(nome, mime, tamanho): Record<string,string>` (regra 4); `ERRO_PREVIA` (texto da regra 2); `CSP_PREVIA`; `ROTA_PREVIA` (regex da regra 5); `ajustarPrevia(path, headers)`.
- `src/pages/plataforma/documentos-projeto/arquivo/[id]/previa.ts` → `verDocumento` (GET).
- `src/pages/plataforma/tarefa/anexo/[id]/previa.ts` → `verAnexoTarefa` (GET, mesmo contexto da rota de download).
- `src/pages/plataforma/previa/[origem]/[id].astro` (visualizador, regra 7).
- `tests/documentos/previa.test.ts` (node) e `tests/previa-anexos.spec.ts` (Playwright).
Alterar:
- `src/lib/documentos/regras.ts`: `cabecalhoArquivo(nome, modo: 'inline'|'attachment')`; `cabecalhoDownload(nome)` passa a chamar `cabecalhoArquivo(nome,'attachment')` (saída idêntica à de hoje).
- `src/lib/documentos/servico.ts`: extrair `obterDocumentoVisivel(c,id)` (checagens 1–5 de `baixarDocumento`, sem ler o R2) e reutilizar em `baixarDocumento` e na nova `verDocumento(c,id)` (regras 2–4).
- `src/lib/cronograma/tarefa-anexos.ts`: extrair `obterAnexoVisivel(c,id,verObra)` (a consulta atual) e reutilizar em `baixarAnexoTarefa` e na nova `verAnexoTarefa`.
- `src/lib/cronograma/minhas-tarefas.ts:61` e a interface `Anexo` (linha 11): incluir `tipo_mime`.
- Telas: `documentos-projeto/projeto/[id].astro:54`, `minhas-tarefas/index.astro:89` (regra 9); `checklist/[id].astro`: link "Ver documento" ao lado do `select` quando a resposta atual aponta documento ativo (`c.documentosPorId.has(id)`).
- `worker/index.ts` (só com D1): importar `ajustarPrevia` e chamá-la nos dois pontos (regra 5).
- `docs/CHANGELOG.md` e uma linha no `README.md` (seção 3, guia Documentos: "Prévia de PDF e imagens na tela, com Baixar e Voltar").
- Fluxo: rodar `npm run impacto`; a entrega não cria etapa nem situação; se apontar a etapa de documentos, só acrescentar a tela `/plataforma/previa/...` em `src/lib/govnexa/subfluxos.ts`/`impacto.ts` na mesma entrega.

## 4. Casos de borda
Ausente no R2 → 404 (regra 3) e a página do visualizador mostra "Arquivo não encontrado." com Voltar. `tipo_mime` gravado fora da lista (ex.: docx) → rota de prévia 415, página mostra "sem prévia". Extensão e `tipo_mime` divergentes (linha antiga ou alterada) → 415. Conteúdo do R2 trocado (assinatura não confere) → 415, nada servido. Arquivo com menos de 16 bytes → `espiarInicio` devolve o que houver e a assinatura falha → 415. Erro do R2 no `get` → 404 (igual ao comprovante hoje) ou 503 "Armazenamento de documentos indisponível." (documento, igual hoje). Nome com `<script>`, aspas, `%`, RTL ou acentos → escapado na página e no cabeçalho. Documento removido referenciado no checklist → sem link "Ver documento". Usuário só leitura → vê a prévia (mesma regra do download). Modo exemplo sem R2 → 503 de hoje; a página mostra "Armazenamento de documentos indisponível."

## 5. Segurança: os 9 vetores
| Vetor | Como fica coberto |
|---|---|
| XSS | Allowlist PDF/PNG/JPEG/WEBP, assinatura conferida na hora, `nosniff`, nunca SVG/HTML/XML inline; nome escapado pelo Astro e em `filename*`; `CSP_PREVIA` com `default-src 'none'`. |
| Rotas expostas | Prévia e visualizador sob `/plataforma/*` (login + `atender`); mesmas checagens do download; 404 uniforme para outra prefeitura. |
| Chaves expostas | Nenhuma chave nova; a chave do R2 nunca sai na resposta nem na página. |
| Banco aberto | Só leitura pelo repositório/consulta já isolados por `prefeitura_id`; nada gravado. |
| SQL injection | Consulta existente com `bind`; id validado por `ID_DOCUMENTO` antes de qualquer acesso. |
| Limite de login | Inalterado (login não é tocado). |
| Prompt injection | Não se aplica (sem IA); conteúdo do arquivo nunca é interpretado pelo servidor. |
| Slopsquatting | Nenhum pacote novo; leitor de PDF nativo do navegador. |
| Rate limit | Leitura, como o download atual (sem limite próprio; uma leitura do R2 por visualização). Clickjacking: `frame-ancestors 'self'`/`SAMEORIGIN` só na rota de prévia marcada; resto continua `DENY`. |

## 6. Casos de teste
Node (`tests/documentos/previa.test.ts`, R2 e repositório falsos):
1. `tipoPrevia`: pdf/png/jpeg/webp → valor; docx, xlsx, `image/svg+xml`, `text/html`, `application/xml`, `image/gif`, vazio → `null`.
2. `podePrevia`: `a.pdf`+pdf ok; `a.png`+`application/pdf` falso; `a.svg`+`image/png` falso.
3. `espiarInicio`: fluxo em pedaços de 1, 5 e 100 bytes devolve os 16 primeiros e o corpo reemitido é byte a byte igual ao original; arquivo de 3 bytes devolve 3.
4. `verDocumento` PDF válido → 200 com os 8 cabeçalhos da regra 4 (`inline`, `nosniff`, `no-store`, CORP, marcador).
5. `verDocumento` com conteúdo do R2 que começa por `<html>` mas gravado como PDF → 415 `ERRO_PREVIA`, corpo sem o conteúdo.
6. `verDocumento` com `tipo_mime` docx → 415; `baixarDocumento` do mesmo → 200 `attachment` (inalterado).
7. Outra prefeitura / removido / id inválido / sem permissão `ver` → 404/404/404/403; ausente no R2 → 404.
8. `verAnexoTarefa`: os casos 4–7 equivalentes, incluindo tarefa removida e obra não visível → 404.
9. `cabecalhoArquivo`: nome com aspas, `%`, `;`, acento e RTL; `cabecalhoDownload` devolve exatamente o mesmo texto de antes (comparar com valor fixo).
10. `ajustarPrevia`: marcador + rota certa → `SAMEORIGIN` e `CSP_PREVIA`, marcador removido; marcador em outra rota (`/plataforma/x/`) → mantém `DENY` e a CSP global, marcador removido; rota certa sem marcador → mantém.
Playwright (`tests/previa-anexos.spec.ts`, `GOVNEXA_EXEMPLO=1`, D1/R2 locais; envia arquivos fictícios gerados no teste):
11. Documento PNG: clicar no nome abre o visualizador, `<img>` carrega (`naturalWidth > 0`), Voltar retorna à lista com o filtro.
12. Documento PDF: visualizador tem `<iframe>` com `src` da prévia; `request.get` da prévia → 200, `content-disposition` começa com `inline`, `x-frame-options: SAMEORIGIN`, CSP com `frame-ancestors 'self'`.
13. Documento DOCX: nome vai direto ao download; visualizador acessado à mão mostra "Este tipo de arquivo não tem prévia".
14. Nome `<img src=x onerror=alert(1)>.png`: aparece como texto, nenhum diálogo aberto.
15. Comprovante de tarefa PDF em Minhas tarefas: link abre o visualizador; Baixar → `attachment`.
16. Rota de download de documento → continua `x-frame-options: DENY` e `attachment`.
17. Sem rolagem horizontal no visualizador em 1280 px e 390 px, temas claro e escuro.
18. Checklist com documento ativo referenciado mostra "Ver documento" que abre o visualizador.
V1 (manual, navegador real, Chrome/Edge e Firefox; o Chromium sem janela não desenha PDF): abrir o visualizador de um PDF fictício e confirmar que aparece; foto de tela no PR (🟢 Haiku). Ajustar `CSP_PREVIA` pela regra 6 se preciso.
Portão: `npx astro check`, `npm run test:dados`, testes node da área, os specs `previa-anexos`, `documentos`, `checklist`, `cronograma-tarefas`; suíte completa uma vez antes do PR.

## 7. Decisões do dono (padrão sugerido entre parênteses)
- **D1.** Autorizar a mudança mínima em `worker/index.ts` (arquivo de login/cabeçalhos protegido) para permitir o PDF dentro da página só na rota de prévia marcada (**sim**; sem isso, PDF abre em nova aba e só imagem fica na tela).
- **D2.** Corrigir no mesmo ajuste a CSP da foto, hoje sobrescrita pela global, acrescentando a rota da foto a `ajustarPrevia` com `default-src 'none'; sandbox` (**não nesta entrega**; registrar como pendência, risco baixo por `<img>` + `nosniff`).
- **D3.** Prévia como página própria em vez de janela sobreposta (**página**: funciona sem script, no celular e com Voltar).
- **D4.** Mostrar prévia também para arquivo acima de 10 MB, com aviso (**sim**).
