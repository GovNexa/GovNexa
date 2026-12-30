import { expect, test } from '@playwright/test';

const PAINEL = '/plataforma/gestao-licitacoes/?orgao=SME';
const FICHA = '/plataforma/projeto/P-906/?aba=contratacoes';

for (const width of [1280, 390]) {
  test(`licitações ligadas à ficha em ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const semRolagem = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    await page.goto(PAINEL);
    const total = page.locator('[data-ct-total]');
    const totalAntes = await total.innerText();
    await expect(page.locator('[data-ct-linha]').filter({ hasText: 'Creche Exemplo' })).toHaveCount(2);
    await expect(page.locator('[data-ct-linha]').filter({ hasText: 'Creche Exemplo Lote 1' })).toContainText('Atende 2 projetos');
    expect(await semRolagem()).toBe(true);

    await page.goto(FICHA);
    const grupo = page.locator('[data-fp-contratacoes] details').filter({ hasText: 'Creches Exemplo' });
    await expect(grupo).toBeVisible();
    const lote = grupo.locator('a').filter({ hasText: 'Creche Exemplo Lote 1' });
    await expect(lote).toBeHidden();
    await grupo.locator('summary').click();
    await expect(lote).toBeVisible();
    await expect(grupo).toContainText('Atende 2 projetos; o valor é da contratação inteira.');
    expect(await semRolagem()).toBe(true);
    await lote.click();
    const projetos = page.locator('details').filter({ has: page.locator('summary', { hasText: 'Atende 2 projetos' }) });
    await projetos.locator('summary').click();
    await expect(projetos.getByRole('link', { name: /^P-906/ })).toBeVisible();
    await expect(projetos.getByRole('link', { name: /^P-907/ })).toBeVisible();
    expect(await semRolagem()).toBe(true);
    await page.locator('[data-ct-voltar]').click();
    await expect(page).toHaveURL(new RegExp('/projeto/P-906/\\?aba=contratacoes$'));

    await page.goto(PAINEL);
    await expect(total).toHaveText(totalAntes);
    await expect(page.locator('[data-ct-linha]').filter({ hasText: 'Creche Exemplo' })).toHaveCount(2);
  });
}
