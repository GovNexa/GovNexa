import { expect, test } from '@playwright/test';
import { hojeEmBrasilia } from '../src/lib/datas.ts';

test('Minhas tarefas filtra, registra comentários e comprovantes e cabe em claro e escuro', async ({ page, request, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const headers = { origin, 'content-type': 'application/json' };
  const token = Date.now().toString(36);
  const obra = `Obra fictícia L2 ${token}`;
  const nome = `Tarefa fictícia L2 ${token}`;
  const criado = await request.post('/plataforma/projeto/criar/', { headers, data: { nome: obra, orgao: 'SMS' } });
  expect(criado.status()).toBe(201);
  const { projeto } = await criado.json();
  const criadoCronograma = await request.post('/plataforma/cronograma/criar/', { headers, data: { projeto_id: projeto.id } });
  expect(criadoCronograma.ok()).toBe(true);
  const { id } = await criadoCronograma.json();
  const criada = await request.post(`/plataforma/cronograma/gravar/${id}/`, { headers, data: {
    acao: 'incluir_tarefa', revisao: 0, para_usuario_id: 'dev-local',
    tarefa: { nome, fase: 'Fase de teste', fim_previsto: hojeEmBrasilia() },
  } });
  expect(criada.ok()).toBe(true);

  await page.goto('/plataforma/minhas-tarefas/?pessoa=fora-da-lista');
  await expect(page.getByRole('heading', { name: 'Minhas tarefas' })).toBeVisible();
  await expect(page.locator('.minhas-tarefas article')).toHaveCount(0);
  await page.locator('select[name=pessoa]').selectOption('dev-local');
  await Promise.all([page.waitForURL('**/minhas-tarefas/?pessoa=dev-local'), page.getByRole('button', { name: 'Filtrar' }).click()]);
  for (const grupo of ['Atrasadas', 'Desta semana', 'Próximas (até 30 dias) e sem prazo']) {
    await expect(page.getByRole('heading', { name: grupo, exact: true })).toBeVisible();
  }

  const linha = page.locator('.minhas-tarefas article').filter({ has: page.getByRole('heading', { name: nome }) });
  await expect(linha).toContainText('Fase de teste');
  await expect(linha.getByRole('link', { name: obra })).toHaveAttribute('href', /volta=/);
  await expect(linha.getByRole('link', { name: 'Ver no cronograma' })).toHaveAttribute('href', /volta=/);
  const abrirDetalhes = async () => {
    if (await linha.locator('details:not([open])').count()) await linha.locator('summary').click();
  };
  const comentario = '<script>comentário fictício</script>';
  await abrirDetalhes();
  await linha.getByLabel('Comentário', { exact: true }).fill(comentario);
  await Promise.all([page.waitForEvent('load'), linha.getByRole('button', { name: 'Comentar' }).click()]);
  await abrirDetalhes();
  await expect(linha.getByText(comentario, { exact: true })).toBeVisible();
  await expect(linha.locator('script')).toHaveCount(0);
  await linha.getByLabel('Comprovante (até 25 MB)').setInputFiles({
    name: 'prova-teste.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-prova fictícia'),
  });
  await Promise.all([page.waitForEvent('load'), linha.getByRole('button', { name: 'Anexar' }).click()]);

  for (const width of [1280, 390]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme });
      await page.reload();
      await abrirDetalhes();
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
      await expect(linha.getByRole('link', { name: 'prova-teste.pdf' })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    }
  }
  await linha.getByRole('link', { name: 'Ver no cronograma' }).click();
  await expect(page.getByRole('link', { name: /Voltar para Minhas tarefas/ })).toBeVisible();
});
