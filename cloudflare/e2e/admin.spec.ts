import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const registration = {
  id: '11111111-1111-4111-8111-111111111111', applicant_type: 'company', document_last_four: '0181',
  business_name: 'Empresa Sintética', category: 'Gastronomia', city: 'Vassouras', state: 'RJ',
  status: 'under_review', email_confirmed_at: '2026-12-11 12:00:00', privacy_notice_version: 'test-2026.01',
  created_at: '2026-12-11 11:00:00', updated_at: '2026-12-11 12:00:00',
};

test('lista, filtra e abre detalhe administrativo com dados sintéticos', async ({ page }) => {
  await page.route('**/api/admin/pre-registrations?**', async (route) => {
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: [registration], pagination: { page: 1, per_page: 25, total: 1, total_pages: 1 } }) });
  });
  await page.route(`**/api/admin/pre-registrations/${registration.id}`, async (route) => {
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: {
      ...registration, document: '11222333000181', short_description: 'Cadastro inteiramente sintético para homologação local.',
      responsible_name: 'Pessoa de Teste', email: 'controlled@example.test', phone: '24999998888', website: null,
      instagram: null, address_mode: 'service_area', postal_code: null, street: null, street_number: null,
      complement: null, neighborhood: null, service_area: 'Vassouras e região', marketing_opt_in: false,
    } }) });
  });
  await page.route(`**/api/admin/pre-registrations/${registration.id}/media`, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: [] }) }));
  await page.goto('/admin');
  await expect(page).toHaveTitle('Administração — ROTTA');
  await expect(page.getByRole('heading', { name: 'Pré-cadastros ROTTA' })).toBeVisible();
  await expect(page.getByText('Empresa Sintética')).toBeVisible();
  await expect(page.getByText('controlled@example.test')).toBeHidden();
  await page.getByRole('button', { name: 'Detalhes' }).click();
  await expect(page.getByText('controlled@example.test')).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.filter((violation) => ['critical', 'serious'].includes(violation.impact ?? ''))).toEqual([]);
});

test('apresenta falha neutra quando a API administrativa recusa acesso', async ({ page }) => {
  await page.route('**/api/admin/pre-registrations?**', (route) => route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ message: 'Acesso administrativo não autorizado.' }) }));
  await page.goto('/admin');
  await expect(page.getByRole('alert')).toContainText('Acesso administrativo não autorizado');
  await expect(page.getByText('Consulta indisponível.')).toBeVisible();
});
