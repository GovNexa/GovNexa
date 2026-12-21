import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const GESTAO = '/plataforma/gestao/';

test('tempo por macroetapa: médias, obras sem registro, link com volta e sem rolagem horizontal', async ({ page }) => {
  await page.goto(GESTAO);
  const bloco = page.locator('[data-tempo]');
  await expect(bloco.getByRole('heading', { name: 'Tempo por macroetapa' })).toBeVisible();
  await expect(bloco.locator('[data-tempo-etapa]')).toHaveCount(6);
  await bloco.getByText('Ver o tempo de cada obra').click();
  await expect(bloco.locator('[data-tempo-obra]').filter({ hasText: 'sem registro' }).first()).toBeVisible();
  await expect(bloco.locator('[data-tempo-obra] a').first()).toHaveAttribute('href', /^\/plataforma\/projeto\/P-[^?]+\?(.*&)?volta=/);
  await expect(bloco).not.toContainText('Pessoa Fictícia');
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px`).toBe(true);
  }
  for (const tema of ['light', 'dark'] as const) {
    await page.evaluate((valor) => { document.documentElement.dataset.theme = valor; }, tema);
    const a11y = await new AxeBuilder({ page }).include('[data-tempo]').analyze();
    expect(a11y.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? '')), tema).toEqual([]);
  }
});
