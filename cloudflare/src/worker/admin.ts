import { decryptString, sha256 } from './crypto';
import type { Env } from './types';

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
const STATUSES = new Set(['pending_email_confirmation', 'under_review', 'approved', 'rejected', 'archived']);
const SORT_COLUMNS = new Map([
  ['created_at', 'created_at'], ['business_name', 'business_name'], ['city', 'city'], ['category', 'category'], ['status', 'status'],
]);

interface AccessPayload {
  aud?: string | string[];
  email?: string;
  exp?: number;
  iss?: string;
  nbf?: number;
  sub?: string;
}

interface JwksResponse { keys?: Array<JsonWebKey & { kid?: string }> }
interface AdminPrincipal { subject: string; method: 'access' | 'staging_basic' }

let jwksCache: { url: string; expiresAt: number; keys: Array<JsonWebKey & { kid?: string }> } | undefined;

const base64UrlBytes = (value: string): Uint8Array<ArrayBuffer> => {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
};

const decodePart = <T>(part: string): T => JSON.parse(new TextDecoder().decode(base64UrlBytes(part))) as T;

const constantTimeEqual = (left: string, right: string): boolean => {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
};

const accessBaseUrl = (value: string): string => {
  const url = value.startsWith('https://') ? new URL(value) : new URL(`https://${value}`);
  if (url.protocol !== 'https:') throw new Error('invalid_access_domain');
  return url.origin;
};

const loadAccessKeys = async (baseUrl: string): Promise<Array<JsonWebKey & { kid?: string }>> => {
  const url = `${baseUrl}/cdn-cgi/access/certs`;
  if (jwksCache?.url === url && jwksCache.expiresAt > Date.now()) return jwksCache.keys;
  const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5_000) });
  if (!response.ok) throw new Error('access_jwks_unavailable');
  const payload = await response.json<JwksResponse>();
  if (!payload.keys?.length) throw new Error('access_jwks_invalid');
  jwksCache = { url, keys: payload.keys, expiresAt: Date.now() + 10 * 60_000 };
  return payload.keys;
};

const verifyAccessJwt = async (token: string, env: Env): Promise<AdminPrincipal | null> => {
  if (!env.ADMIN_ACCESS_TEAM_DOMAIN || !env.ADMIN_ACCESS_AUD) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;
  try {
    const header = decodePart<{ alg?: string; kid?: string }>(parts[0]);
    const payload = decodePart<AccessPayload>(parts[1]);
    if (header.alg !== 'RS256' || !header.kid) return null;
    const baseUrl = accessBaseUrl(env.ADMIN_ACCESS_TEAM_DOMAIN);
    const audiences = Array.isArray(payload.aud) ? payload.aud : payload.aud ? [payload.aud] : [];
    const now = Math.floor(Date.now() / 1000);
    const subject = payload.email?.trim() || payload.sub?.trim();
    if (!subject || !audiences.includes(env.ADMIN_ACCESS_AUD) || payload.iss !== baseUrl || typeof payload.exp !== 'number' || payload.exp <= now || (payload.nbf !== undefined && (typeof payload.nbf !== 'number' || payload.nbf > now))) return null;
    const jwk = (await loadAccessKeys(baseUrl)).find((candidate) => candidate.kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, base64UrlBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    if (!valid) return null;
    return { subject, method: 'access' };
  } catch {
    return null;
  }
};

const verifyStagingBasic = async (request: Request, env: Env): Promise<AdminPrincipal | null> => {
  if (!env.STAGING_AUTH_USERNAME || !env.STAGING_AUTH_PASSWORD) return null;
  const authorization = request.headers.get('Authorization') ?? '';
  let supplied = '';
  if (authorization.startsWith('Basic ')) {
    try { supplied = atob(authorization.slice(6)); } catch { return null; }
  }
  const [suppliedHash, expectedHash] = await Promise.all([
    sha256(supplied), sha256(`${env.STAGING_AUTH_USERNAME}:${env.STAGING_AUTH_PASSWORD}`),
  ]);
  return constantTimeEqual(suppliedHash, expectedHash) ? { subject: 'staging-operator', method: 'staging_basic' } : null;
};

export const authorizeAdmin = async (request: Request, env: Env): Promise<AdminPrincipal | Response> => {
  const mode = env.ADMIN_AUTH_MODE;
  if (mode === 'access') {
    const token = request.headers.get('Cf-Access-Jwt-Assertion') ?? '';
    const principal = token ? await verifyAccessJwt(token, env) : null;
    return principal ?? json({ message: 'Acesso administrativo não autorizado.' }, 403);
  }
  if (mode === 'staging_basic' && env.STAGING_AUTH_ENABLED === 'true') {
    const principal = await verifyStagingBasic(request, env);
    return principal ?? new Response('Autenticação administrativa necessária.', {
      status: 401,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'WWW-Authenticate': 'Basic realm="ROTTA Homologação", charset="UTF-8"' },
    });
  }
  return json({ message: 'Administração indisponível.' }, 503);
};

const boundedInteger = (value: string | null, fallback: number, minimum: number, maximum: number): number => {
  if (value === null || value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) ? Math.max(minimum, Math.min(maximum, parsed)) : fallback;
};

const validDate = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

interface ListRow {
  id: string;
  applicant_type: string;
  document_last_four: string;
  business_name: string;
  category: string;
  city: string;
  state: string;
  status: string;
  email_confirmed_at: string | null;
  privacy_notice_version: string;
  created_at: string;
  updated_at: string;
}

export const handleAdminList = async (request: Request, env: Env): Promise<Response> => {
  const principal = await authorizeAdmin(request, env);
  if (principal instanceof Response) return principal;
  const url = new URL(request.url);
  const page = boundedInteger(url.searchParams.get('page'), 1, 1, 100_000);
  const perPage = boundedInteger(url.searchParams.get('per_page'), 25, 1, 50);
  const sort = SORT_COLUMNS.get(url.searchParams.get('sort') ?? '') ?? 'created_at';
  const direction = url.searchParams.get('direction') === 'asc' ? 'ASC' : 'DESC';
  const clauses: string[] = [];
  const bindings: unknown[] = [];
  const bind = (value: unknown): string => { bindings.push(value); return `?${bindings.length}`; };
  const status = url.searchParams.get('status')?.trim() ?? '';
  const city = url.searchParams.get('city')?.trim() ?? '';
  const category = url.searchParams.get('category')?.trim() ?? '';
  const from = url.searchParams.get('from')?.trim() ?? '';
  const to = url.searchParams.get('to')?.trim() ?? '';
  if (status) {
    if (!STATUSES.has(status)) return json({ message: 'Filtro de status inválido.' }, 422);
    clauses.push(`status = ${bind(status)}`);
  }
  if (city) {
    if (city.length > 120) return json({ message: 'Filtro de cidade inválido.' }, 422);
    clauses.push(`city = ${bind(city)}`);
  }
  if (category) {
    if (category.length > 120) return json({ message: 'Filtro de categoria inválido.' }, 422);
    clauses.push(`category = ${bind(category)}`);
  }
  if (from) {
    if (!validDate(from)) return json({ message: 'Data inicial inválida.' }, 422);
    clauses.push(`created_at >= ${bind(`${from} 00:00:00`)}`);
  }
  if (to) {
    if (!validDate(to)) return json({ message: 'Data final inválida.' }, 422);
    clauses.push(`created_at < datetime(${bind(`${to} 00:00:00`)}, '+1 day')`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const countStatement = env.DB.prepare(`SELECT COUNT(*) AS total FROM pre_registrations ${where}`).bind(...bindings);
  const listBindings = [...bindings, perPage, (page - 1) * perPage];
  const listStatement = env.DB.prepare(`SELECT id, applicant_type, document_last_four, business_name, category, city, state, status, email_confirmed_at, privacy_notice_version, created_at, updated_at FROM pre_registrations ${where} ORDER BY ${sort} ${direction}, id ${direction} LIMIT ?${bindings.length + 1} OFFSET ?${bindings.length + 2}`).bind(...listBindings);
  const [countResult, listResult] = await env.DB.batch([countStatement, listStatement]);
  const total = Number((countResult?.results[0] as { total?: number } | undefined)?.total ?? 0);
  return json({
    data: (listResult?.results ?? []) as unknown as ListRow[],
    pagination: { page, per_page: perPage, total, total_pages: Math.ceil(total / perPage) },
    sort: { field: sort, direction: direction.toLowerCase() },
  });
};

interface DetailRow extends ListRow {
  document_encrypted: string;
  short_description: string;
  responsible_name_encrypted: string;
  email_encrypted: string;
  phone_encrypted: string;
  website_encrypted: string | null;
  instagram_encrypted: string | null;
  address_mode: string;
  postal_code_encrypted: string | null;
  street_encrypted: string | null;
  street_number_encrypted: string | null;
  complement_encrypted: string | null;
  neighborhood_encrypted: string | null;
  service_area_encrypted: string | null;
  latitude: number | null;
  longitude: number | null;
  marketing_opt_in: number;
  email_confirmed_at: string | null;
}

const decryptOptional = (value: string | null, env: Env, context: string): Promise<string | null> => value ? decryptString(value, env.DATA_ENCRYPTION_KEY, context) : Promise.resolve(null);

export const handleAdminDetail = async (request: Request, env: Env, id: string): Promise<Response> => {
  const principal = await authorizeAdmin(request, env);
  if (principal instanceof Response) return principal;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) return json({ message: 'Cadastro não encontrado.' }, 404);
  const row = await env.DB.prepare('SELECT id, applicant_type, document_encrypted, document_last_four, business_name, category, short_description, responsible_name_encrypted, email_encrypted, phone_encrypted, website_encrypted, instagram_encrypted, address_mode, postal_code_encrypted, street_encrypted, street_number_encrypted, complement_encrypted, neighborhood_encrypted, city, state, service_area_encrypted, latitude, longitude, marketing_opt_in, status, email_confirmed_at, privacy_notice_version, created_at, updated_at FROM pre_registrations WHERE id = ?1 LIMIT 1').bind(id).first<DetailRow>();
  if (!row) return json({ message: 'Cadastro não encontrado.' }, 404);
  const fieldContext = (field: string): string => `registration:${id}:${field}`;
  const [document, responsibleName, email, phone, website, instagram, postalCode, street, streetNumber, complement, neighborhood, serviceArea] = await Promise.all([
    decryptString(row.document_encrypted, env.DATA_ENCRYPTION_KEY, fieldContext('document')),
    decryptString(row.responsible_name_encrypted, env.DATA_ENCRYPTION_KEY, fieldContext('responsible-name')),
    decryptString(row.email_encrypted, env.DATA_ENCRYPTION_KEY, fieldContext('email')),
    decryptString(row.phone_encrypted, env.DATA_ENCRYPTION_KEY, fieldContext('phone')),
    decryptOptional(row.website_encrypted, env, fieldContext('website')),
    decryptOptional(row.instagram_encrypted, env, fieldContext('instagram')),
    decryptOptional(row.postal_code_encrypted, env, fieldContext('postal-code')),
    decryptOptional(row.street_encrypted, env, fieldContext('street')),
    decryptOptional(row.street_number_encrypted, env, fieldContext('street-number')),
    decryptOptional(row.complement_encrypted, env, fieldContext('complement')),
    decryptOptional(row.neighborhood_encrypted, env, fieldContext('neighborhood')),
    decryptOptional(row.service_area_encrypted, env, fieldContext('service-area')),
  ]);
  const { document_encrypted: _document, responsible_name_encrypted: _responsible, email_encrypted: _email, phone_encrypted: _phone, website_encrypted: _website, instagram_encrypted: _instagram, postal_code_encrypted: _postal, street_encrypted: _street, street_number_encrypted: _number, complement_encrypted: _complement, neighborhood_encrypted: _neighborhood, service_area_encrypted: _serviceArea, ...publicRow } = row;
  return json({ data: { ...publicRow, document, responsible_name: responsibleName, email, phone, website, instagram, postal_code: postalCode, street, street_number: streetNumber, complement, neighborhood, service_area: serviceArea, marketing_opt_in: Boolean(row.marketing_opt_in) } });
};
