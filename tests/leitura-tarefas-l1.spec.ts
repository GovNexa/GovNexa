import { expect, test } from '@playwright/test';

test('Leitura vê totais sem pessoas e não acessa a administração de áreas', async ({ page, request }) => {
  const painel = await page.goto('/plataforma/gestao-responsaveis/?pessoa=fora-da-prefeitura');
  expect(painel?.status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Por área' })).toBeVisible();
  await expect(page.locator('[data-rp-pessoas], [data-rp-itens], select[name=pessoa]')).toHaveCount(0);
  const csv = await request.get('/plataforma/gestao-responsaveis/csv/?pessoa=fora-da-prefeitura');
  expect(csv.ok()).toBe(true);
  expect(await csv.text()).toMatch(/^\uFEFF?"Área";"Em andamento";"A iniciar"/);
  const parado = await page.goto('/plataforma/projetos-parado/');
  expect(parado?.status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Por responsável' })).toHaveCount(0);
  for (const rota of ['/plataforma/areas/', '/plataforma/gestao-responsaveis/conferencia/', '/plataforma/avisos/']) {
    expect((await page.goto(rota))?.status()).toBe(403);
    await expect(page.getByText('Sem permissão.')).toBeVisible();
  }
});
