import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { hojeEmBrasilia } from '../src/lib/datas.ts';

const projeto = 'P-900';
const lista = `/plataforma/documentos-projeto/projeto/${projeto}/`;
const png = () => Buffer.concat([
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64'),
  Buffer.from(randomUUID()),
]);

// PDF de uma página com tabela de referências válida para a verificação no leitor nativo.
function pdf() {
  const texto = `BT /F1 18 Tf 35 140 Td (Previa GovNexa - ${randomUUID().slice(0, 8)}) Tj ET\n`;
  const objetos = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 350 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${texto.length} >>\nstream\n${texto}endstream`,
  ];
  let conteudo = '%PDF-1.7\n';
  const offsets = objetos.map((objeto, i) => {
    const offset = conteudo.length;
    conteudo += `${i + 1} 0 obj\n${objeto}\nendobj\n`;
    return `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  const xref = conteudo.length;
  return Buffer.from(`${conteudo}xref\n0 6\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

async function enviar(page: Page, name: string, mimeType: string, buffer: Buffer) {
  await page.locator('#doc-arquivo').setInputFiles({ name, mimeType, buffer });
  await page.getByRole('button', { name: 'Enviar', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Documento enviado');
}

test('PNG abre na tela, preserva a volta e cabe nos dois temas e larguras', async ({ page }) => {
  const nome = `previa-${randomUUID()}.png`;
  await page.goto(lista);
  await enviar(page, nome, 'image/png', png());
  const urlFiltrada = `${lista}?projeto=${projeto}`;
  await page.goto(urlFiltrada);
  await page.getByRole('link', { name: nome, exact: true }).click();
  await expect(page).toHaveURL(/\/plataforma\/previa\/documento\/[0-9a-f-]{36}\//);
  const imagem = page.getByRole('img', { name: `Prévia de ${nome}` });
  await expect.poll(() => imagem.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  for (const width of [1280, 390]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme });
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    }
  }
  await page.locator('[data-voltar-link]').click();
  await expect(page).toHaveURL(urlFiltrada);
});

test('PDF em iframe usa a rota de prévia e o download mantém os cabeçalhos', async ({ page, request }) => {
  const nome = `previa-${randomUUID()}.pdf`;
  const bytes = pdf();
  await page.goto(lista);
  await enviar(page, nome, 'application/pdf', bytes);
  await page.getByRole('link', { name: nome, exact: true }).click();
  const iframe = page.locator('iframe');
  await expect(iframe).toHaveAttribute('title', `Prévia de ${nome}`);
  await expect(iframe).toHaveAttribute('src', /^\/plataforma\/documentos-projeto\/arquivo\/[0-9a-f-]{36}\/previa\/$/);
  expect(await iframe.getAttribute('sandbox')).toBeNull();
  const previa = await request.get((await iframe.getAttribute('src'))!);
  expect(previa.status()).toBe(200);
  expect(previa.headers()['content-disposition']).toMatch(/^inline;/);
  expect(previa.headers()['content-length']).toBe(String(bytes.length));
  expect(previa.headers()['referrer-policy']).toBe('same-origin');
  expect(previa.headers()['x-frame-options']).toBe('SAMEORIGIN');
  expect(previa.headers()['content-security-policy']).toContain("frame-ancestors 'self'");
  expect(previa.headers()['x-govnexa-previa']).toBeUndefined();
  const baixar = await request.get((await page.getByRole('link', { name: 'Baixar', exact: true }).getAttribute('href'))!);
  expect(baixar.status()).toBe(200);
  expect(baixar.headers()['content-disposition']).toMatch(/^attachment;/);
  expect(baixar.headers()['x-frame-options']).toBe('DENY');
});

test('DOCX aponta para o download e o visualizador informa que o tipo não tem prévia', async ({ page }) => {
  const nome = `previa-${randomUUID()}.docx`;
  await page.goto(lista);
  await enviar(page, nome, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    Buffer.concat([Buffer.from([80, 75, 3, 4]), Buffer.from(nome)]));
  const link = page.getByRole('link', { name: nome, exact: true });
  await expect(link).toHaveAttribute('href', /^\/plataforma\/documentos-projeto\/arquivo\/[0-9a-f-]{36}\/$/);
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
  expect(download.suggestedFilename()).toBe(nome);
  await page.goto(new URL(download.url()).pathname.replace('/documentos-projeto/arquivo/', '/previa/documento/'));
  await expect(page.getByText('Este tipo de arquivo não tem prévia. Use Baixar.', { exact: true })).toBeVisible();
});

test('nome com marcação aparece como texto e não abre diálogo', async ({ page }) => {
  const dialogos: string[] = [];
  page.on('dialog', async (d) => { dialogos.push(d.message()); await d.dismiss(); });
  await page.goto(lista);
  await enviar(page, '<img src=x onerror=alert(1)>.png', 'image/png', png());
  // O upload existente remove os delimitadores de tags antes de guardar o nome.
  const salvo = 'img src=x onerror=alert(1).png';
  await page.getByRole('link', { name: salvo, exact: true }).first().click();
  await expect(page.locator('.visualizador h1')).toHaveText(salvo);
  await expect(page.locator('.visualizador img[onerror]')).toHaveCount(0);
  expect(dialogos).toEqual([]);
});

test('comprovante PDF de Minhas tarefas abre na tela e pode ser baixado', async ({ page, request, baseURL }) => {
  const nome = `Tarefa fictícia de prévia ${randomUUID()}`;
  const headers = { origin: new URL(baseURL!).origin };
  const obra = await request.post('/plataforma/projeto/criar/', { headers, data: { nome, orgao: 'SMS' } });
  expect(obra.status()).toBe(201);
  const { projeto: { id: projetoId } } = await obra.json();
  const cronograma = await request.post('/plataforma/cronograma/criar/', { headers, data: { projeto_id: projetoId } });
  expect(cronograma.ok()).toBe(true);
  const { id } = await cronograma.json();
  const tarefa = await request.post(`/plataforma/cronograma/gravar/${id}/`, { headers, data: {
    acao: 'incluir_tarefa', revisao: 0, para_usuario_id: 'dev-local',
    tarefa: { nome, fase: 'Prévia de teste', fim_previsto: hojeEmBrasilia() },
  } });
  expect(tarefa.ok()).toBe(true);
  const minhas = '/plataforma/minhas-tarefas/?pessoa=dev-local';
  await page.goto(minhas);
  const linha = page.locator('.minhas-tarefas article').filter({ has: page.getByRole('heading', { name: nome, exact: true }) });
  await linha.locator('summary').click();
  await linha.getByLabel('Comprovante (até 25 MB)').setInputFiles({ name: 'comprovante-ficticio.pdf', mimeType: 'application/pdf', buffer: pdf() });
  await Promise.all([page.waitForEvent('load'), linha.getByRole('button', { name: 'Anexar' }).click()]);
  if (await linha.locator('details:not([open])').count()) await linha.locator('summary').click();
  await linha.getByRole('link', { name: 'comprovante-ficticio.pdf', exact: true }).click();
  await expect(page).toHaveURL(/\/plataforma\/previa\/tarefa\/[0-9a-f-]{36}\//);
  await expect(page.locator('iframe')).toHaveAttribute('src', /\/tarefa\/anexo\/[0-9a-f-]{36}\/previa\/$/);
  const href = await page.getByRole('link', { name: 'Baixar', exact: true }).getAttribute('href');
  const baixar = await request.get(href!);
  expect(baixar.status()).toBe(200);
  expect(baixar.headers()['content-disposition']).toMatch(/^attachment;/);
  await page.locator('[data-voltar-link]').click();
  await expect(page).toHaveURL(minhas);
});

test('referência a documento ativo no checklist abre o visualizador', async ({ page }) => {
  const token = randomUUID();
  const nome = `Checklist fictício ${token}`;
  const arquivo = `checklist-${token}.pdf`;
  await page.goto(`/plataforma/checklist/projeto/${projeto}/`);
  await page.getByRole('link', { name: 'Modelos de checklist' }).click();
  await page.getByText('Novo modelo', { exact: true }).click();
  await page.getByLabel('Nome da peça').filter({ visible: true }).fill(nome);
  await page.getByLabel('Itens', { exact: true }).filter({ visible: true }).fill('Conferir documento fictício');
  await page.getByRole('button', { name: 'Criar modelo' }).click();
  await expect(page.getByRole('heading', { name: `${nome} · v1` })).toBeVisible();
  await page.locator('[data-voltar-link]').click();
  await page.getByLabel('Peça do checklist').selectOption({ label: `${nome} · v1` });
  await page.getByRole('button', { name: 'Iniciar checklist' }).click();
  await page.getByRole('link', { name: `${nome} · v1` }).click();
  await page.getByRole('link', { name: 'Enviar documento' }).click();
  await enviar(page, arquivo, 'application/pdf', pdf());
  await page.locator('[data-voltar-link]').click();
  const item = page.locator('#item-1');
  await item.getByRole('radio', { name: 'Atende', exact: true }).check();
  await item.getByLabel('Documento').selectOption({ label: arquivo });
  await item.getByRole('button', { name: 'Salvar resposta' }).click();
  await item.getByRole('link', { name: 'Ver documento', exact: true }).click();
  await expect(page).toHaveURL(/\/plataforma\/previa\/documento\/[0-9a-f-]{36}\//);
  await expect(page.locator('.visualizador h1')).toHaveText(arquivo);
});
