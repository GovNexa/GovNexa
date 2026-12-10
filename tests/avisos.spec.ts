import { expect, test } from '@playwright/test';
import { hojeEmBrasilia } from '../src/lib/datas.ts';

test('Avisos mostram o que seria enviado, geram o resumo e cabem em claro e escuro', async ({ page, request, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const headers = { origin, 'content-type': 'application/json' };
  const token = Date.now().toString(36);
  const obra = `Obra fictícia L5 ${token}`;
  const nome = `<script>tarefa</script> fictícia L5 com um nome comprido para quebrar a linha ${token}`;
  const criado = await request.post('/plataforma/projeto/criar/', { headers, data: { nome: obra, orgao: 'SMS' } });
  expect(criado.status()).toBe(201);
  const { projeto } = await criado.json();
  const cronograma = await request.post('/plataforma/cronograma/criar/', { headers, data: { projeto_id: projeto.id } });
  const { id } = await cronograma.json();
  const criada = await request.post(`/plataforma/cronograma/gravar/${id}/`, { headers, data: {
    acao: 'incluir_tarefa', revisao: 0, para_usuario_id: 'dev-local', tarefa: { nome, fase: 'Fase de teste', fim_previsto: hojeEmBrasilia() },
  } });
  expect(criada.ok()).toBe(true);

  const movido = await request.post(`/plataforma/projeto/mover/${projeto.id}/`, { headers, data: {
    revisao: 0, de: '00', para: '01', origem: 'kanban', motivo: 'Teste do aviso', forcar: true,
  } });
  expect(movido.ok(), await movido.text()).toBe(true);

  await page.goto('/plataforma/avisos/');
  await expect(page.getByRole('heading', { name: 'Avisos por e-mail (simulação)' })).toBeVisible();
  // O gatilho da etapa roda depois da resposta (waitUntil).
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole('heading', { name: `A obra ${obra} mudou de etapa` })).toBeVisible({ timeout: 500 });
  }).toPass();
  const aviso = page.locator('[data-aviso="nova"]').filter({ hasText: token });
  await expect(aviso.getByRole('heading', { name: `Nova tarefa: ${nome}` })).toBeVisible();
  await expect(aviso).toContainText(`Obra: ${obra}`);
  await expect(aviso.locator('script')).toHaveCount(0);
  await page.getByRole('button', { name: 'Gerar resumo de hoje' }).click();
  await expect(page.getByRole('status')).toBeVisible();
  await expect(page.locator('[data-aviso="resumo"]').filter({ hasText: token })).toBeVisible();

  const alheio = await page.request.post('/plataforma/avisos/', { headers: { origin: 'https://outro.exemplo.invalid' }, form: { acao: 'resumo' } });
  expect(alheio.status()).toBe(403);

  for (const width of [1280, 390]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme });
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    }
  }
});
