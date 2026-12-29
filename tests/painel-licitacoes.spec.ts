import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, test, type APIRequestContext } from '@playwright/test';

const GESTAO = '/plataforma/gestao-licitacoes/';
const PAINEL = `${GESTAO}painel/`;
const TITULO = 'Situação das Licitações';

async function criar(request: APIRequestContext, baseURL: string, campos: Record<string, unknown>) {
  const resposta = await request.post(`${GESTAO}gravar/`, {
    headers: { origin: new URL(baseURL).origin },
    data: { acao: 'criar', campos },
  });
  expect(resposta.status()).toBe(200);
  return (await resposta.json()).id as string;
}

test('12. abre pela Gestão, soma os sete cartões e volta com os filtros', async ({ page, request, baseURL }) => {
  const finalizada = 'Contrato de obra fictícia Exemplo';
  await criar(request, baseURL!, { nome: finalizada, etapa: 'concluida', marco: 'contrato_assinado' });
  const filtrada = `${GESTAO}?orgao=SME&etapa=julgamento`;
  await page.goto(filtrada);
  await page.getByRole('link', { name: 'Painel da situação', exact: true }).click();
  await expect(page.getByRole('heading', { name: TITULO, exact: true })).toBeVisible();

  const cartoes = page.locator('[data-sl-cartao]');
  await expect(cartoes).toHaveCount(7);
  const contagens = await cartoes.locator('.sl-cartao-numero').allTextContents();
  expect(contagens.every((contagem) => /^\d{2,}$/.test(contagem))).toBe(true);
  const soma = contagens.reduce((total, contagem) => total + Number(contagem), 0);
  expect(soma).toBeGreaterThan(0);
  await expect(page.locator('[data-sl-total] span').last()).toHaveText(`${soma} contratações`);

  const linhaFinalizada = page.locator('[data-sl-secao="concluida"] tbody tr').filter({
    has: page.getByRole('link', { name: finalizada, exact: true }),
  });
  await expect(linhaFinalizada.locator('[data-rotulo="Marco"]').getByText('Contrato assinado', { exact: true })).toBeVisible();
  await expect(page.locator('[data-sl]')).not.toContainText('contrato_assinado');
  const ficha = linhaFinalizada.getByRole('link', { name: finalizada, exact: true });
  const nome = await ficha.textContent();
  await ficha.click();
  await expect(page.locator('h1')).toHaveText(nome!);
  await page.getByRole('link', { name: 'Voltar para Painel da situação das licitações' }).click();
  await page.getByRole('link', { name: 'Voltar para Gestão das licitações' }).click();
  await expect(page).toHaveURL((url) => url.pathname + url.search === filtrada);
  await expect(page.locator('select[name="orgao"]')).toHaveValue('SME');
  await expect(page.locator('select[name="etapa"]').first()).toHaveValue('julgamento');
});

test('13. renderiza o nome como texto e destaca Paralisado', async ({ page, request, baseURL }) => {
  const nome = '<img src=x onerror=alert(1)>';
  const id = await criar(request, baseURL!, { nome, etapa: 'julgamento', situacao: 'Paralisado' });
  const dialogos: string[] = [];
  page.on('dialog', async (dialogo) => {
    dialogos.push(dialogo.message());
    await dialogo.dismiss();
  });

  await page.goto(PAINEL);
  const linha = page.locator('[data-sl-secao="julgamento"] tbody tr').filter({
    has: page.locator(`a[href^="${GESTAO}${id}/"]`, { hasText: nome }),
  });
  await expect(linha.getByRole('link', { name: nome, exact: true })).toBeVisible();
  await expect(page.locator('[data-sl] img[src="x"]')).toHaveCount(0);
  await expect(linha.locator('[data-rotulo="Situação"] strong.sl-alerta')).toHaveText('Paralisado');
  expect(dialogos).toEqual([]);
});

test('14. mantém todas as células e a página sem rolagem horizontal nos dois temas', async ({ page, request, baseURL }) => {
  const palavra = 'Exemplo'.repeat(12);
  await criar(request, baseURL!, { nome: palavra, etapa: 'julgamento', empresa: palavra, situacao: palavra });
  await page.goto(PAINEL);
  await expect(page.locator('[data-sl] td').first()).toBeVisible();
  for (const largura of [1280, 390]) {
    await page.setViewportSize({ width: largura, height: 900 });
    for (const tema of ['light', 'dark']) {
      await page.evaluate((valor) => { document.documentElement.dataset.theme = valor; }, tema);
      await page.evaluate(() => document.fonts.ready);
      const { pagina, celulas } = await page.evaluate(() => ({
        pagina: document.documentElement.scrollWidth - innerWidth,
        celulas: Array.from(document.querySelectorAll<HTMLElement>(
          matchMedia('(max-width: 760px)').matches ? '[data-sl] td' : '[data-sl] :is(th, td)',
        ))
          .filter((celula) => celula.scrollWidth > celula.clientWidth + 1)
          .map((celula) => celula.textContent?.trim()),
      }));
      expect(pagina, `${largura}px, ${tema}`).toBeLessThanOrEqual(0);
      expect(celulas, `${largura}px, ${tema}`).toEqual([]);
    }
  }
});

test('15. perfil leitura acessa sem controles de gravação e visitante cai no login', async ({ page, baseURL }) => {
  const leitura = new URL(PAINEL, baseURL);
  leitura.port = String(Number(leitura.port) + 2);
  await page.goto(leitura.href);
  await expect(page.getByRole('heading', { name: TITULO, exact: true })).toBeVisible();
  await expect(page.locator('[data-sl-cartao]')).toHaveCount(7);
  const painel = page.locator('[data-sl]');
  await expect(painel.locator('form, input, select, textarea, [contenteditable], a[href*="/gravar/"]')).toHaveCount(0);
  await expect(painel.locator('button')).toHaveCount(1);
  await expect(painel.getByRole('button', { name: 'Imprimir ou salvar em PDF' })).toBeVisible();

  const visitante = new URL(PAINEL, baseURL);
  visitante.port = String(Number(visitante.port) + 1);
  await page.goto(visitante.href);
  await expect(page).toHaveURL((url) => url.origin === visitante.origin && url.pathname === '/entrar/');
  await expect(painel).toHaveCount(0);
});

test('16. imprime PDF em A4 retrato com os títulos e sem o menu', async ({ page, browserName, request, baseURL }) => {
  test.skip(browserName !== 'chromium', 'A geração de PDF do Playwright usa Chromium.');
  await criar(request, baseURL!, { nome: 'Obra fictícia para impressão', etapa: 'julgamento', situacao: 'Fracassada: exemplo' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(PAINEL);
  await expect(page.getByRole('heading', { name: TITULO, exact: true })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  mkdirSync('.tmp', { recursive: true });
  await page.locator('[data-sl]').screenshot({ path: '.tmp/painel-licitacoes.png' });

  const titulos = await page.locator('[data-sl-secao] h2').evaluateAll((elementos) =>
    elementos.map((elemento) => [...elemento.childNodes].filter((no) => no.nodeType === Node.TEXT_NODE).map((no) => no.textContent).join('').trim()),
  );
  expect(titulos).toHaveLength(7);
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.appbar, .sidebar, [data-voltar], [data-sl-imprimir], .sl-metodo')).toHaveCount(5);
  for (const seletor of ['.appbar', '.sidebar', '[data-voltar]', '[data-sl-imprimir]', '.sl-metodo']) {
    await expect(page.locator(seletor)).toBeHidden();
  }
  const pdf = await page.pdf({ preferCSSPageSize: true });
  writeFileSync('.tmp/painel-licitacoes.pdf', pdf);
  const caixas = [...pdf.toString('latin1').matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)];
  expect(caixas.length).toBeGreaterThanOrEqual(4);
  for (const [, largura, altura] of caixas) {
    expect(Math.abs(Number(largura) - 595.28)).toBeLessThan(1);
    expect(Math.abs(Number(altura) - 841.89)).toBeLessThan(1);
  }
  // O texto do PDF só é conferido onde o pdftotext (poppler) está instalado; o tamanho A4 e o número de páginas valem em qualquer máquina.
  let texto: string | null = null;
  try { texto = execFileSync('pdftotext', ['-enc', 'UTF-8', '-', '-'], { input: pdf, encoding: 'utf8' }).replace(/\s+/g, ' '); } catch { texto = null; }
  if (texto !== null) {
    for (const titulo of [TITULO, 'Próximos marcos', ...titulos]) expect(texto).toContain(titulo);
    expect(texto).not.toMatch(/CENTRAL DE OPERAÇÕES|Busca global|Módulos|Imprimir ou salvar em PDF|Como este painel é montado/);
  }
});
