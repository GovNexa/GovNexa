import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const semRolagem = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth <= 1);

test('Administrador cria um modelo e usa em um cronograma novo', async ({ page }) => {
  const sufixo = Date.now();
  const modelo = `Modelo de teste com um nome comprido para quebrar a linha ${sufixo}`;

  await page.goto('/plataforma/cronograma/novo/');
  const projeto = page.locator('select[name="projeto_id"] option[data-tipo]:not([data-tipo=""])').first();
  const projetoId = (await projeto.getAttribute('value'))!;
  const tipo = (await projeto.getAttribute('data-tipo'))!;

  await page.goto('/plataforma/modelos-cronograma/');
  await page.getByText('Novo modelo', { exact: true }).click();
  const novo = page.locator('[data-modelo-novo]');
  await novo.getByLabel('Tipo de obra').selectOption(tipo);
  await novo.getByLabel('Nome do modelo').fill(modelo);
  await novo.getByLabel('Tarefas').fill('Projeto; Levantamento no local; 5\nObra; Execução dos serviços; 10');
  await novo.getByRole('button', { name: 'Criar modelo' }).click();
  const cartao = page.locator('[data-modelo]').filter({ has: page.getByRole('heading', { name: modelo }) });
  await expect(cartao).toContainText('2 tarefas');
  await cartao.getByText('Editar', { exact: true }).click();

  for (const largura of [1280, 390]) {
    await page.setViewportSize({ width: largura, height: 900 });
    expect(await semRolagem(page), `modelos em ${largura}px`).toBe(true);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const tema of ['light', 'dark']) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, tema);
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
    expect(r.violations.filter((v) => ['serious', 'critical'].includes(v.impact || '')), `${tema}: ${JSON.stringify(r.violations)}`).toEqual([]);
  }

  await page.goto('/plataforma/cronograma/novo/');
  await page.locator('select[name="projeto_id"]').selectOption(projetoId);
  await page.getByLabel('Modelo de cronograma').selectOption({ label: `${modelo} (${tipo}, 2 tarefas)` });
  await page.getByLabel('Data de início').fill('2027-03-01');
  await page.setViewportSize({ width: 390, height: 900 });
  expect(await semRolagem(page), 'novo cronograma em 390px').toBe(true);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: 'Criar cronograma' }).click();
  await page.waitForURL(/\/plataforma\/cronograma\/C-[^/]+\/\?aba=tarefas/);
  await expect(page.getByText('Levantamento no local').first()).toBeVisible();
  await expect(page.getByText('Execução dos serviços').first()).toBeVisible();

  await page.goto('/plataforma/modelos-cronograma/');
  await cartao.getByRole('button', { name: 'Desativar modelo' }).click();
  await expect(cartao).toHaveCount(0);
});
