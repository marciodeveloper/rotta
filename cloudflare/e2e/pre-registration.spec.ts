import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const assertNoSeriousAccessibilityIssues = async (page: Page): Promise<void> => {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.filter((violation) => ['critical', 'serious'].includes(violation.impact ?? ''))).toEqual([]);
};

const fillIdentification = async (page: Page): Promise<void> => {
  await page.locator('[name="document"]').fill('11.222.333/0001-81');
  await page.locator('[name="business_name"]').fill('Café do Vale');
  await page.locator('[name="category"]').selectOption('Gastronomia');
  await page.locator('[name="short_description"]').fill('Café regional com produtos artesanais e atendimento local.');
};

const reachReview = async (page: Page): Promise<void> => {
  await fillIdentification(page);
  await page.getByRole('button', { name: /Continuar/ }).click();
  await expect(page.locator('#step-2-title')).toBeFocused();
  await page.locator('[name="responsible_name"]').fill('Maria de Teste');
  await page.locator('[name="email"]').fill('contato@example.test');
  await page.locator('[name="phone"]').fill('24999998888');
  await expect(page.locator('[name="phone"]')).toHaveValue('(24) 99999-8888');
  await page.locator('[data-step="2"] [data-next]').click();
  await expect(page.locator('#step-3-title')).toBeFocused();
  await page.locator('[name="address_mode"][value="service_area"]').check();
  await page.locator('#field-city-service').fill('Vassouras');
  await page.locator('#field-state-service').fill('RJ');
  await page.locator('[name="service_area"]').fill('Vassouras, Miguel Pereira e região');
  await page.locator('[data-step="3"] [data-next]').click();
  await expect(page.locator('#step-4-title')).toBeFocused();
};

test('navega pelas quatro etapas, preserva dados e mantém coleta fechada', async ({ page }, testInfo) => {
  const consoleErrors: string[] = [];
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  await page.goto('/');
  await expect(page.getByText('Coleta desabilitada.', { exact: true })).toBeVisible();
  await assertNoSeriousAccessibilityIssues(page);
  await reachReview(page);
  await expect(page.locator('[name="business_name"]')).toHaveValue('Café do Vale');
  await expect(page.locator('[name="marketing_opt_in"]')).not.toBeChecked();
  await expect(page.locator('[data-review-summary]')).toContainText('Café do Vale');
  await expect(page.locator('[data-review-summary]')).toContainText('(24) 99999-8888');
  await page.getByRole('button', { name: 'Editar Contato' }).click();
  await expect(page.locator('#step-2-title')).toBeFocused();
  await expect(page.locator('[name="phone"]')).toHaveValue('(24) 99999-8888');
  await page.locator('[data-step="2"] [data-next]').click();
  await page.locator('[data-step="3"] [data-next]').click();
  await expect(page.getByRole('button', { name: 'Enviar pré-cadastro' })).toBeDisabled();
  await expect(page.getByText(/DRAFT/)).toBeVisible();
  await assertNoSeriousAccessibilityIssues(page);
  await page.locator('#step-4-title').focus();
  // Full-page stitching can paint fixed, off-canvas elements as if focused.
  // The skip link was already exercised above; hide it only in the evidence image.
  await page.locator('.skip-link').evaluate((element) => { element.hidden = true; });
  const evidence = testInfo.project.name.startsWith('mobile') ? 'homologacao-mobile.png' : 'homologacao-desktop.png';
  await page.screenshot({ path: `../docs/evidence/${evidence}`, fullPage: true });
  expect(consoleErrors).toEqual([]);
});

test('valida CNPJ e CPF inválidos sem perder o conteúdo preenchido', async ({ page }) => {
  await page.goto('/');
  await page.locator('[name="document"]').fill('11.111.111/1111-11');
  await page.locator('[name="business_name"]').fill('Nome preservado');
  await page.locator('[name="category"]').selectOption('Comércio');
  await page.locator('[name="short_description"]').fill('Descrição suficientemente longa para validar o formulário.');
  await page.locator('[data-step="1"] [data-next]').click();
  await expect(page.locator('[data-field-container="document"] .field-error')).toBeVisible();
  await expect(page.locator('[name="business_name"]')).toHaveValue('Nome preservado');
  await page.locator('[name="applicant_type"][value="professional"]').check();
  await page.locator('[name="document"]').fill('111.111.111-11');
  await page.locator('[data-step="1"] [data-next]').click();
  await expect(page.locator('[data-field-container="document"] .field-error')).toContainText('CPF');
});

test('CEP desabilitado oferece preenchimento manual e não contorna a trava', async ({ page }) => {
  await page.goto('/');
  await fillIdentification(page);
  await page.locator('[data-step="1"] [data-next]').click();
  await page.locator('[name="responsible_name"]').fill('Maria de Teste');
  await page.locator('[name="email"]').fill('contato@example.test');
  await page.locator('[name="phone"]').fill('24999998888');
  await page.locator('[data-step="2"] [data-next]').click();
  await page.locator('[name="postal_code"]').fill('27700000');
  await expect(page.locator('[name="postal_code"]')).toHaveValue('27700-000');
  await expect(page.locator('[data-cep-button]')).toBeDisabled();
  await expect(page.locator('[data-cep-status]')).toContainText('preencha manualmente');
  await expect(page.locator('[name="street"]')).toBeEditable();
});

test('CEP habilitado consulta automaticamente e preserva valor manual', async ({ page }) => {
  let cepRequests = 0;
  await page.route('**/api/config', async (route) => {
    const response = await route.fetch();
    const config = await response.json() as Record<string, unknown>;
    await route.fulfill({ response, json: { ...config, cepLookupEnabled: true } });
  });
  await page.route('**/api/cep?**', async (route) => {
    cepRequests += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { postal_code: '27700000', street: 'Rua do Provedor', neighborhood: 'Centro', city: 'Vassouras', state: 'RJ' } }) });
  });
  await page.goto('/');
  await fillIdentification(page);
  await page.locator('[data-step="1"] [data-next]').click();
  await page.locator('[name="responsible_name"]').fill('Maria de Teste');
  await page.locator('[name="email"]').fill('contato@example.test');
  await page.locator('[name="phone"]').fill('2433334444');
  await expect(page.locator('[name="phone"]')).toHaveValue('(24) 3333-4444');
  await page.locator('[data-step="2"] [data-next]').click();
  await page.locator('[name="street"]').fill('Rua informada manualmente');
  const responsePromise = page.waitForResponse((response) => response.url().includes('/api/cep'));
  await page.locator('[name="postal_code"]').fill('27700000');
  await page.locator('[data-cep-button]').click();
  expect((await responsePromise).status()).toBe(200);
  await expect(page.locator('[name="postal_code"]')).toHaveValue('27700-000');
  await expect(page.locator('[name="street"]')).toHaveValue('Rua informada manualmente');
  await expect(page.locator('[name="neighborhood"]')).toHaveValue('Centro');
  await expect(page.locator('#field-city-public')).toHaveValue('Vassouras');
  await page.locator('[data-cep-button]').click();
  await expect.poll(() => cepRequests).toBe(1);
  await expect(page.getByRole('button', { name: 'Enviar pré-cadastro' })).toBeHidden();
});

test('mídia habilitada mostra prévia e permite remover antes do cadastro', async ({ page }) => {
  await page.route('**/api/config', async (route) => {
    const response = await route.fetch();
    const config = await response.json() as Record<string, unknown>;
    await route.fulfill({ response, json: { ...config, mediaUploadEnabled: true } });
  });
  await page.route('**/api/media/session', (route) => route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ message: 'ok' }) }));
  await page.route('**/api/media/uploads?**', (route) => route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ data: { id: '22222222-2222-4222-8222-222222222222', kind: 'logo', position: 0, content_type: 'image/png', byte_size: 68 } }) }));
  await page.route('**/api/media/uploads/22222222-2222-4222-8222-222222222222', (route) => route.fulfill({ status: 204 }));
  await page.goto('/');
  await reachReview(page);
  await page.locator('[data-media-input="logo"]').setInputFiles({
    name: 'logo-sintetica.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
  });
  await expect(page.locator('.media-preview-card')).toContainText('Pronta');
  await expect(page.locator('.media-preview-card img')).toBeVisible();
  await page.locator('.media-preview-card').getByRole('button', { name: 'Remover' }).click();
  await expect(page.locator('.media-preview-card')).toHaveCount(0);
});

test('teclado alcança controles e o resumo recebe foco após erro', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Tab');
  await expect(page.locator('a.skip-link')).toBeFocused();
  await page.locator('[data-step="1"] [data-next]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-error-summary]')).toBeFocused();
  await expect(page.locator('[name="document"]')).toHaveAttribute('aria-invalid', 'true');
});
