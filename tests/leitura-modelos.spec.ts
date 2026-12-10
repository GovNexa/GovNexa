import { expect, test } from '@playwright/test';

test('Leitura não vê nem grava modelos de cronograma', async ({ page, baseURL }) => {
  const r = await page.goto('/plataforma/modelos-cronograma/');
  expect(r?.status()).toBe(403);
  await expect(page.getByText('Sem permissão.')).toBeVisible();
  await expect(page.locator('form[data-modelo-novo]')).toHaveCount(0);
  const post = await page.request.post('/plataforma/modelos-cronograma/', {
    headers: { origin: baseURL! }, form: { acao: 'salvar', tipo_obra: 'REFORMA', nome: 'Teste', tarefas: 'Fase; Tarefa; 1' },
  });
  expect(post.status()).toBe(403);
});
