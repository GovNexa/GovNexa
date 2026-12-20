import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const PROJETO = 'P-900';
const ficha = `/plataforma/projeto/${PROJETO}/?aba=documentos`;
const html = '<script>alert(1)</script>"><img src=x onerror=alert(1)>';
const semRolagem = (page: import('@playwright/test').Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test('checklist ETP: referências, histórico, conformidade, impressão, volta e temas', async ({ page }) => {
  await page.goto(ficha);
  await page.getByRole('link', { name: 'Abrir os checklists' }).click();
  await expect(page).toHaveURL((url) => url.pathname === `/plataforma/checklist/projeto/${PROJETO}/`);
  const projeto = page.url();
  const etp = page.locator('section.cl-card').filter({ has: page.getByRole('link', { name: /^ETP · v/ }) });
  if (await etp.count()) {
    await etp.getByText('Arquivar', { exact: true }).click();
    await etp.getByLabel('Motivo do arquivamento').fill('Preparação do teste');
    await etp.getByRole('button', { name: 'Arquivar checklist' }).click();
  }
  await page.getByLabel('Peça do checklist').selectOption('sug-etp-v1');
  await page.getByRole('button', { name: 'Iniciar checklist' }).click();
  await etp.getByRole('link', { name: 'ETP · v1' }).click();
  await expect(page).toHaveURL(/\/plataforma\/checklist\/[0-9a-f-]{36}\//);
  const checklist = page.url();
  await page.getByRole('link', { name: 'Enviar documento' }).click();
  const nome = `evidencia-ficticia-${Date.now()}.pdf`;
  await page.setInputFiles('#doc-arquivo', { name: nome, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.7 ${nome}`) });
  await page.getByLabel('Tipo do documento', { exact: true }).selectOption('etp');
  await page.getByRole('button', { name: 'Enviar', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Documento enviado');
  await page.locator('[data-voltar-link]').click();
  await expect(page).toHaveURL((url) => url.pathname === new URL(checklist).pathname);

  const primeiro = page.locator('#item-1');
  await primeiro.getByRole('radio', { name: 'Atende', exact: true }).check();
  await primeiro.getByLabel('Documento').selectOption({ label: nome });
  await primeiro.getByLabel('Observação').fill(html);
  await primeiro.getByRole('button', { name: 'Salvar resposta' }).click();
  await expect(page).toHaveURL(/#item-1$/);
  await expect(primeiro.getByLabel('Observação')).toHaveValue(html);

  const segundo = page.locator('#item-2');
  await segundo.getByRole('radio', { name: 'Atende', exact: true }).check();
  await segundo.getByLabel('Processo SEI').fill('00.0.000000000-0');
  await segundo.getByLabel('Volume').fill('A');
  await segundo.getByLabel('Página').fill('5');
  await segundo.getByRole('button', { name: 'Salvar resposta' }).click();

  const resumo = 'Conformidade declarada: 2 de 13 itens aplicáveis (15%)';
  await expect(page.getByText(resumo)).toBeVisible();
  await primeiro.getByLabel('Observação').fill('Observação atualizada');
  await primeiro.getByRole('button', { name: 'Salvar resposta' }).click();
  await primeiro.getByText('Ver alterações').click();
  await expect(primeiro.getByText(`Observação: ${html}`, { exact: true })).toBeVisible();
  await expect(primeiro.locator('script, img[onerror]')).toHaveCount(0);

  for (const largura of [1280, 390]) {
    await page.setViewportSize({ width: largura, height: 800 });
    for (const tema of ['light', 'dark']) {
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, tema);
      expect(await semRolagem(page), `${largura}px no tema ${tema}`).toBe(true);
      const a11y = await new AxeBuilder({ page }).include('.checklist').withRules(['color-contrast']).analyze();
      expect(a11y.violations).toEqual([]);
    }
  }
  await page.getByRole('link', { name: 'Versão para impressão' }).click();
  await expect(page.getByText(resumo)).toBeVisible();
  await expect(page.getByText('não é parecer jurídico', { exact: true })).toHaveCount(2);
  await expect(page.getByRole('table')).toContainText(nome);
  await expect(page.getByRole('table')).toContainText('volume A, página 5');
  await expect(page.getByRole('button', { name: 'Imprimir' })).toBeVisible();
  expect(await semRolagem(page)).toBe(true);
  await page.locator('[data-voltar-link]').click();
  await expect(page).toHaveURL((url) => url.pathname === new URL(checklist).pathname);
  await page.locator('[data-voltar-link]').click();
  await expect(page).toHaveURL((url) => url.pathname === new URL(projeto).pathname);
  await page.locator('[data-voltar-link], [data-voltar-padrao]').click();
  await expect(page).toHaveURL(new RegExp(`/projeto/${PROJETO}/\\?aba=documentos$`));

  await page.getByRole('link', { name: 'Abrir os checklists' }).click();
  await etp.getByText('Arquivar', { exact: true }).click();
  await etp.getByLabel('Motivo do arquivamento').fill('Encerramento do teste');
  await etp.getByRole('button', { name: 'Arquivar checklist' }).click();
  await page.getByText('Checklists arquivados').click();
  await page.getByRole('link', { name: 'ETP · v1' }).first().click();
  await expect(page.getByRole('button', { name: 'Salvar resposta' })).toHaveCount(0);
});

test('modelos exibem texto literal no checklist', async ({ page }) => {
  await page.goto(`/plataforma/checklist/projeto/${PROJETO}/`);
  await page.getByRole('link', { name: 'Modelos de checklist' }).click();
  await page.getByText('Novo modelo', { exact: true }).click();
  const modelo = `Peça fictícia ${Date.now()}`;
  await page.getByLabel('Nome da peça').filter({ visible: true }).fill(modelo);
  await page.getByLabel('Itens', { exact: true }).filter({ visible: true }).fill(html);
  await page.getByRole('button', { name: 'Criar modelo' }).click();
  await expect(page.getByRole('heading', { name: `${modelo} · v1` })).toBeVisible();
  await page.locator('[data-voltar-link]').click();
  await page.getByLabel('Peça do checklist').selectOption({ label: `${modelo} · v1` });
  await page.getByRole('button', { name: 'Iniciar checklist' }).click();
  await page.getByRole('link', { name: `${modelo} · v1` }).click();
  const item = page.locator('#item-1');
  await expect(item.getByRole('heading')).toHaveText(`1. ${html}`);
  await expect(item.locator('script, img[onerror]')).toHaveCount(0);
});
