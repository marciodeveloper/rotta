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
  await page.locator('[name="phone"]').fill('(24) 99999-8888');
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

test('CEP indisponível oferece preenchimento manual e não contorna a trava', async ({ page }) => {
  await page.goto('/');
  await fillIdentification(page);
  await page.locator('[data-step="1"] [data-next]').click();
  await page.locator('[name="responsible_name"]').fill('Maria de Teste');
  await page.locator('[name="email"]').fill('contato@example.test');
  await page.locator('[name="phone"]').fill('(24) 99999-8888');
  await page.locator('[data-step="2"] [data-next]').click();
  await page.locator('[name="postal_code"]').fill('27700-000');
  const responsePromise = page.waitForResponse((response) => response.url().includes('/api/cep'));
  await page.locator('[data-cep-button]').click();
  expect((await responsePromise).status()).toBe(503);
  await expect(page.locator('[data-cep-status]')).toContainText('Coleta temporariamente indisponível');
  await expect(page.locator('[name="street"]')).toBeEditable();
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
