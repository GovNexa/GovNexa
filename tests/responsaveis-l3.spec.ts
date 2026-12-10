import { expect, test } from '@playwright/test';
import { hojeEmBrasilia } from '../src/lib/datas.ts';
import { deslocarDia } from '../src/lib/cronograma/tarefa-acoes.ts';

test('Responsáveis abre o detalhe da tarefa com obra e recursos nos dois tamanhos e temas', async ({ page, request, baseURL }) => {
  const headers = { origin: new URL(baseURL!).origin, 'content-type': 'application/json' };
  const obra = `Obra fictícia L3 ${Date.now().toString(36)}`;
  const nome = 'Tarefa fictícia L3';
  const criado = await request.post('/plataforma/projeto/criar/', { headers, data: { nome: obra, orgao: 'SMS' } });
  expect(criado.status()).toBe(201);
  const { projeto } = await criado.json();
  const cronograma = await request.post('/plataforma/cronograma/criar/', { headers, data: { projeto_id: projeto.id } });
  expect(cronograma.ok()).toBe(true);
  const { id } = await cronograma.json();
  const tarefa = await request.post(`/plataforma/cronograma/gravar/${id}/`, { headers, data: {
    acao: 'incluir_tarefa', revisao: 0, para_usuario_id: 'dev-local',
    tarefa: { nome, fase: 'Fase teste', fim_previsto: deslocarDia(hojeEmBrasilia(), -1) },
  } });
  expect(tarefa.ok()).toBe(true);
  const { tarefa_id, revisao } = await tarefa.json();
  const recurso = await request.post(`/plataforma/cronograma/gravar/${id}/`, { headers, data: {
    acao: 'incluir_recurso', revisao, tarefa_id,
    recurso: { tipo: 'financeiro', descricao: 'Recurso fictício', valor_estimado: '120,50', valor_utilizado: '64,30' },
  } });
  expect(recurso.ok()).toBe(true);
  const comentario = '<script>Texto de teste L3</script>';
  const comentada = await request.post('/plataforma/tarefa/acao/', { headers, data: { acao: 'comentar', tarefa_id, comentario } });
  expect(comentada.ok()).toBe(true);

  const resumo = `/plataforma/gestao-responsaveis/?obra=${projeto.id}`;
  await page.goto(resumo);
  await expect(page.getByText('Este painel serve para acompanhar as obras, sem avaliar pessoas.')).toBeVisible();
  const indicador = page.getByRole('link', { name: `Atrasadas em ${obra}, 1`, exact: true });
  await indicador.click();
  const detalhe = page.locator('[data-rp-itens]');
  const linha = detalhe.locator('[data-rp-linha]');
  await expect(linha).toHaveCount(1);
  await expect(linha.getByText(comentario, { exact: true })).toBeVisible();
  await expect(linha.locator('script')).toHaveCount(0);
  await expect(linha.getByText('Valor estimado')).toBeVisible();
  await expect(linha.getByText('Valor utilizado')).toBeVisible();
  await expect(linha.getByText('R$ 120,50', { exact: true })).toBeVisible();
  await expect(linha.getByText('R$ 64,30', { exact: true })).toBeVisible();
  await expect(linha.getByRole('link', { name: obra })).toHaveAttribute('href', /volta=/);
  await expect(linha.getByText('Tempo na mão: Ainda não iniciada')).toBeVisible();
  await expect(linha.getByText('Duração prevista: —')).toBeVisible();
  await expect(page.locator('[data-rp-resumo]')).toContainText('1 tarefa em mãos de 1 pessoa; 0 com alerta.');
  await expect(page.getByRole('link', { name: `Urgente em ${obra}, 0`, exact: true })).toBeVisible();
  await expect(detalhe.locator('[data-rp-total]')).toHaveText('Recursos das tarefas listadas: estimado R$ 120,50, utilizado R$ 64,30.');
  const csv = await request.get((await page.locator('[data-rp-csv]').getAttribute('href'))!);
  expect(csv.ok()).toBe(true);
  expect(await csv.text()).toContain(nome);

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
      await expect(linha.getByRole('link', { name: nome })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    }
  }
  await linha.getByRole('link', { name: nome }).click();
  await page.getByRole('link', { name: /Voltar para Responsáveis/ }).click();
  await expect(detalhe.getByRole('heading', { name: 'Atrasadas', exact: true })).toBeVisible();
});
