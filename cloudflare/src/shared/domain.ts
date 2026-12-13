export const CATEGORIES = [
  'Artesanato',
  'Bem-estar',
  'Comércio',
  'Cultura',
  'Educação',
  'Gastronomia',
  'Hospedagem',
  'Serviços profissionais',
  'Turismo',
  'Outros',
] as const;

export type ApplicantType = 'company' | 'professional';
export type AddressMode = 'public_address' | 'service_area';

export interface PreRegistrationInput {
  applicant_type: ApplicantType;
  document: string;
  business_name: string;
  category: string;
  short_description: string;
  responsible_name: string;
  email: string;
  phone: string;
  website?: string;
  instagram?: string;
  address_mode: AddressMode;
  postal_code?: string;
  street?: string;
  street_number?: string;
  complement?: string;
  neighborhood?: string;
  city: string;
  state: string;
  service_area?: string;
  google_place_id?: string;
  latitude?: string;
  longitude?: string;
  marketing_opt_in: boolean;
  privacy_accepted: boolean;
  privacy_notice_version: string;
  'cf-turnstile-response': string;
  company_website?: string;
}

export interface PrivacyNoticePublic {
  version: string;
  title: string;
  content: string;
  controllerName: string;
  contactEmail: string;
  purpose: string;
  legalBasis: string | null;
  retentionDays: number | null;
  status: 'draft' | 'published' | 'retired';
}

export interface PublicConfig {
  registrationOpen: boolean;
  emailDeliveryEnabled: boolean;
  cepLookupEnabled: boolean;
  mediaUploadEnabled: boolean;
  blockedReason: 'collection_disabled' | 'privacy_not_approved' | 'turnstile_unconfigured' | null;
  turnstileSiteKey: string | null;
  turnstileAction: string;
  categories: readonly string[];
  privacyNotice: PrivacyNoticePublic;
}

export type ValidationErrors = Record<string, string>;

export const normalizeDocument = (value: string): string => value.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const normalizeEmail = (value: string): string => value.trim().toLowerCase();
export const normalizePhone = (value: string): string => value.replace(/\D/g, '');

export const cpfIsValid = (value: string): boolean => {
  const digits = normalizePhone(value);
  if (digits.length !== 11 || /^(\d)\1{10}$/.test(digits)) return false;

  return [9, 10].every((position) => {
    let sum = 0;
    for (let index = 0; index < position; index += 1) {
      sum += Number(digits[index]) * (position + 1 - index);
    }
    return Number(digits[position]) === ((10 * sum) % 11) % 10;
  });
};

export const cnpjIsValid = (value: string): boolean => {
  const normalized = normalizeDocument(value);
  if (!/^[A-Z0-9]{12}[0-9]{2}$/.test(normalized) || /^(\d)\1{13}$/.test(normalized)) return false;

  const calculate = (weights: number[]): number => {
    const sum = weights.reduce((total, weight, index) => total + ((normalized.charCodeAt(index) - 48) * weight), 0);
    const remainder = sum % 11;
    return remainder < 2 ? 0 : 11 - remainder;
  };

  return Number(normalized[12]) === calculate([5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])
    && Number(normalized[13]) === calculate([6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
};

const isText = (value: unknown, minimum: number, maximum: number): value is string => (
  typeof value === 'string' && value.trim().length >= minimum && value.trim().length <= maximum
);

const optionalTextWithin = (value: unknown, maximum: number): boolean => value === undefined || value === null || value === '' || isText(value, 1, maximum);

const validUrl = (value: unknown): boolean => {
  if (value === undefined || value === null || value === '') return true;
  if (typeof value !== 'string' || value.length > 500) return false;
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
};

export const validatePreRegistration = (value: unknown): ValidationErrors => {
  const input = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const errors: ValidationErrors = {};
  const add = (field: string, message: string): void => { if (!errors[field]) errors[field] = message; };

  if (!['company', 'professional'].includes(String(input.applicant_type ?? ''))) add('applicant_type', 'Selecione se o cadastro é de empresa ou profissional.');
  const professional = input.applicant_type === 'professional';
  if (typeof input.document !== 'string' || !(professional ? cpfIsValid(input.document) : cnpjIsValid(input.document))) {
    add('document', professional ? 'Informe um CPF válido, incluindo os dígitos verificadores.' : 'Informe um CNPJ válido, incluindo os dígitos verificadores.');
  }
  if (!isText(input.business_name, 2, 160)) add('business_name', 'Informe o nome comercial ou profissional com pelo menos 2 caracteres.');
  if (typeof input.category !== 'string' || !(CATEGORIES as readonly string[]).includes(input.category)) add('category', 'Selecione uma categoria válida.');
  if (!isText(input.short_description, 20, 500)) add('short_description', 'A descrição curta deve ter entre 20 e 500 caracteres.');
  if (!isText(input.responsible_name, 2, 160)) add('responsible_name', 'Informe o nome do responsável com pelo menos 2 caracteres.');
  if (typeof input.email !== 'string' || input.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) add('email', 'Informe um endereço de e-mail válido.');
  if (typeof input.phone !== 'string' || !/^\(?\d{2}\)?\s?9?\d{4}-?\d{4}$/.test(input.phone)) add('phone', 'Informe um telefone brasileiro válido, com DDD.');
  if (!validUrl(input.website)) add('website', 'Informe uma URL completa iniciada por http:// ou https://.');
  if (input.instagram && (typeof input.instagram !== 'string' || !/^@?[A-Za-z0-9._]{1,30}$/.test(input.instagram))) add('instagram', 'Informe um perfil do Instagram válido, com até 30 caracteres.');
  if (!['public_address', 'service_area'].includes(String(input.address_mode ?? ''))) add('address_mode', 'Selecione como você atende.');
  if (input.address_mode === 'public_address') {
    if (typeof input.postal_code !== 'string' || !/^\d{5}-?\d{3}$/.test(input.postal_code)) add('postal_code', 'Informe um CEP válido com oito dígitos.');
    if (!isText(input.street, 1, 180)) add('street', 'Informe o logradouro do endereço público.');
    if (!isText(input.street_number, 1, 30)) add('street_number', 'Informe o número do endereço público.');
    if (!isText(input.neighborhood, 1, 120)) add('neighborhood', 'Informe o bairro do endereço público.');
  }
  if (!optionalTextWithin(input.complement, 100)) add('complement', 'O complemento deve ter no máximo 100 caracteres.');
  if (!isText(input.city, 1, 120)) add('city', 'Informe a cidade.');
  if (typeof input.state !== 'string' || !/^[A-Za-z]{2}$/.test(input.state)) add('state', 'Informe uma UF válida com duas letras.');
  if (input.address_mode === 'service_area' && !isText(input.service_area, 1, 300)) add('service_area', 'Descreva a área de atendimento.');
  if (!optionalTextWithin(input.google_place_id, 255)) add('google_place_id', 'O identificador do endereço é inválido.');
  for (const field of ['latitude', 'longitude'] as const) {
    if (input[field] !== undefined && input[field] !== '') {
      const coordinate = Number(input[field]);
      const limit = field === 'latitude' ? 90 : 180;
      if (!Number.isFinite(coordinate) || coordinate < -limit || coordinate > limit) add(field, `A ${field === 'latitude' ? 'latitude' : 'longitude'} informada é inválida.`);
    }
  }
  if (input.privacy_accepted !== true) add('privacy_accepted', 'Você precisa aceitar o aviso de privacidade para enviar.');
  if (!isText(input.privacy_notice_version, 1, 50)) add('privacy_notice_version', 'Não foi possível identificar a versão do aviso de privacidade. Recarregue a página.');
  if (!isText(input['cf-turnstile-response'], 1, 2048)) add('cf-turnstile-response', 'Conclua a verificação de segurança.');
  if (!optionalTextWithin(input.company_website, 200)) add('company_website', 'Campo inválido.');
  if (input.logo !== undefined || input.cover !== undefined || input.gallery !== undefined || input.media !== undefined) {
    add('media', 'O upload de fotos está desabilitado nesta entrega.');
  }

  return errors;
};

export const fieldsForStep = (step: number): string[] => ({
  1: ['applicant_type', 'document', 'business_name', 'category', 'short_description'],
  2: ['responsible_name', 'email', 'phone', 'website', 'instagram'],
  3: ['address_mode', 'postal_code', 'street', 'street_number', 'complement', 'neighborhood', 'city', 'state', 'service_area'],
  4: ['privacy_accepted', 'privacy_notice_version', 'cf-turnstile-response'],
}[step] ?? []);
