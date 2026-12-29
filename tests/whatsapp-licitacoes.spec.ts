import { expect, test } from '@playwright/test';

test('whatsapp licitações: balões filtrados e dados da página sem textos internos', async ({ page, baseURL }) => {
  const nome = 'Creche Exemplo <teste WhatsApp>';
  const rota = '/plataforma/gestao-licitacoes/gravar/';
  const headers = { origin: new URL(baseURL!).origin };
  const criada = await page.request.post(rota, {
    headers,
    data: {
      acao: 'criar',
      campos: {
        nome, orgao: 'SME', etapa: 'preparacao', valor_estimado: 12345678,
        situacao: 'Marcador interno da situação', observacao: '• Marcador interno da observação',
        aguardando: 'pgm', aguardando_quem: 'Marcador interno de quem aguarda',
        publicacao_prevista_texto: 'Marcador interno da previsão',
      },
    },
  });
  expect(criada.status(), await criada.text()).toBe(200);
  const { id } = await criada.json();
  const marco = await page.request.post(rota, {
    headers, data: { acao: 'marco_criar', id, data: '2090-01-07', descricao: 'Assinatura: marcador interno do marco' },
  });
  expect(marco.status(), await marco.text()).toBe(200);

  await page.goto('/plataforma/gestao-whatsapp/');
  await expect(page.getByRole('heading', { name: 'WhatsApp', exact: true })).toBeVisible();
  const botao = page.getByRole('button', { name: 'Situação das licitações', exact: true });
  const conversa = page.locator('[data-wa-conversa]');
  const resposta = conversa.locator('.wa-balao-sistema').last();
  await botao.click();
  await expect(resposta).toContainText('Situação das licitações');
  await expect(resposta).toContainText('R$');

  const bruto = await page.locator('[data-wa-dados]').textContent();
  expect(bruto).not.toMatch(/"(?:situacao|observacao|previsaoTexto|detalhes|descricao)":|marcador interno/i);
  expect(bruto).toContain('\\u003cteste WhatsApp>');
  const dados = JSON.parse(bruto!);
  expect(dados.licitacoes.entradas.find((c: { id: string }) => c.id === id)).toMatchObject({ nome, quem: 'outra área' });
  expect(dados.licitacoes.marcos).toContainEqual({ contratacaoId: id, data: '2090-01-07', tipo: 'contrato' });

  await page.getByRole('button', { name: 'Editar Equipe de captação (exemplo)', exact: true }).click();
  await page.getByLabel('Só projetos de prioridade Muito Alta e Alta').uncheck();
  await page.getByRole('button', { name: 'Salvar (simulação)', exact: true }).click();
  await page.getByLabel('Ver como').selectOption('exemplo-gabinete');
  await page.getByLabel('Ver como').selectOption('exemplo-captacao');
  await botao.click();
  await expect(resposta).toContainText('Situação das licitações');
  await expect(conversa).not.toContainText('R$');

  await page.getByRole('button', { name: 'Aguardando PGM', exact: true }).click();
  await expect(resposta).toContainText('Aguardando PGM e outras áreas');
  await expect(page.getByRole('button', { name: 'Próximos marcos', exact: true })).toBeVisible();
  const mensagem = page.getByLabel('Mensagem', { exact: true });
  await mensagem.fill('licitação da ' + nome);
  await page.getByRole('button', { name: 'Enviar', exact: true }).click();
  await expect(resposta.getByText(nome, { exact: true })).toBeVisible();
  await expect(resposta).not.toContainText('R$');
});
