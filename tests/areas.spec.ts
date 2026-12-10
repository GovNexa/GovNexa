import { expect, test } from '@playwright/test';

test('Administrador grava área e membro pela tela, sem rolagem horizontal', async ({ page }) => {
  const nome = `Área de teste com um nome comprido para quebrar a linha ${Date.now()}`;
  await page.goto('/plataforma/areas/');
  await page.getByLabel('Nova área').fill(nome);
  await page.getByRole('button', { name: 'Criar área' }).click();
  const area = page.locator('[data-equipe-area]').filter({ has: page.getByRole('heading', { name: nome }) });
  await expect(area).toBeVisible();
  await area.locator('select[name=usuario]').first().selectOption({ label: 'Administrador local' });
  await area.getByRole('button', { name: 'Definir área da pessoa' }).click();
  await expect(area.getByRole('button', { name: 'Encerrar vínculo' })).toBeVisible();
  for (const rota of ['/plataforma/areas/', '/plataforma/gestao-responsaveis/conferencia/']) {
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      expect((await page.goto(rota))?.status()).toBe(200);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    }
  }
});
