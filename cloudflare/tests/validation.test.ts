import { describe, expect, it } from 'vitest';
import { cnpjIsValid, cpfIsValid, normalizeDocument, validatePreRegistration } from '../src/shared/domain';

const validPayload = () => ({
  applicant_type: 'company', document: '11.222.333/0001-81', business_name: 'Café do Vale', category: 'Gastronomia',
  short_description: 'Café regional com produtos artesanais e atendimento local.', responsible_name: 'Maria de Teste',
  email: 'contato@example.test', phone: '(24) 99999-8888', website: 'https://example.test', instagram: '@cafedovale',
  address_mode: 'public_address', postal_code: '27700-000', street: 'Rua de Teste', street_number: '100',
  neighborhood: 'Centro', city: 'Vassouras', state: 'RJ', marketing_opt_in: false, privacy_accepted: true,
  privacy_notice_version: '2026.01', 'cf-turnstile-response': 'test-token', company_website: '',
});

describe('document validation parity', () => {
  it('accepts the numeric and alphanumeric CNPJ fixtures from Laravel', () => {
    expect(cnpjIsValid('11.222.333/0001-81')).toBe(true);
    expect(cnpjIsValid('12.ABC.345/01DE-35')).toBe(true);
    expect(normalizeDocument('12.ABC.345/01DE-35')).toBe('12ABC34501DE35');
  });

  it('validates CPF check digits and rejects repeated values', () => {
    expect(cpfIsValid('529.982.247-25')).toBe(true);
    expect(cpfIsValid('111.111.111-11')).toBe(false);
  });
});

describe('pre-registration contract', () => {
  it('accepts the equivalent Laravel payload', () => {
    expect(validatePreRegistration(validPayload())).toEqual({});
  });

  it('keeps conditional service-area and public-address rules', () => {
    const payload = { ...validPayload(), address_mode: 'service_area', postal_code: '', street: '', street_number: '', neighborhood: '', service_area: '' };
    expect(validatePreRegistration(payload)).toMatchObject({ service_area: expect.any(String) });
    payload.service_area = 'Vassouras, Miguel Pereira e região';
    expect(validatePreRegistration(payload)).toEqual({});
  });

  it('rejects media fields while upload is disabled', () => {
    expect(validatePreRegistration({ ...validPayload(), logo: 'data:image/png;base64,abc' })).toMatchObject({ media: expect.any(String) });
  });
});
