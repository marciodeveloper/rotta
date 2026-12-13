import { CATEGORIES, normalizeDocument, normalizeEmail, normalizePhone, validatePreRegistration, type PreRegistrationInput, type PrivacyNoticePublic } from '../shared/domain';
import { decryptString, encryptString, randomToken, sensitiveHashes, sha256 } from './crypto';
import { deliverOutboxMessage, dispatchPendingOutbox } from './email';
import { verifyTurnstile } from './turnstile';
import { authorizeAdmin, handleAdminDetail, handleAdminList } from './admin';
import { runPreRegistrationRetention } from './retention';
import { cleanupOrphanedMedia, handleAdminMediaList, handleAdminMediaObject, handleCreateMediaSession, handleMediaDelete, handleMediaUpload, resolveMediaAttachment } from './media';
import type { Env, PrivacyNoticeRow } from './types';

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const securityHeaders = (response: Response): Response => {
  const secured = new Response(response.body, response);
  secured.headers.set('X-Content-Type-Options', 'nosniff');
  secured.headers.set('X-Frame-Options', 'DENY');
  secured.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  secured.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  secured.headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; frame-src https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com https://fonts.googleapis.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  return secured;
};
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
const neutralSuccess = (): Response => json({ message: 'Se os dados puderam ser recebidos, enviaremos uma confirmação por e-mail.' }, 202);
const MAX_JSON_BYTES = 24_000;
const CEP_CACHE_TTL_SECONDS = 6 * 60 * 60;
const CEP_PROVIDER_TIMEOUT_MS = 3_000;

interface CepData { postal_code: string; street: string; neighborhood: string; city: string; state: string }
type CepProvider = 'viacep' | 'brasilapi';
type CepProviderFailureReason = 'timeout' | 'provider_http' | 'provider_invalid_json' | 'provider_invalid_response' | 'provider_network';
type CepDiagnosticReason = CepProviderFailureReason | 'not_found' | 'rate_limited' | 'cache_read' | 'cache_write' | 'fallback_started' | 'fallback_succeeded' | 'lookup_unavailable';
type CepDiagnosticResult = 'success' | 'not_found' | 'unavailable';

class CepProviderError extends Error {
  constructor(readonly provider: CepProvider, readonly reason: CepProviderFailureReason, readonly providerStatus?: number) { super(reason); }
}

interface CepDiagnosticOptions { provider?: CepProvider; providerStatus?: number; fallback?: boolean; result?: CepDiagnosticResult }
const diagnoseCep = (reason: CepDiagnosticReason, options: CepDiagnosticOptions = {}): void => {
  // Nunca incluir CEP, IP, headers ou corpo da resposta do provedor.
  console.warn(JSON.stringify({
    event: 'cep_lookup_diagnostic', reason,
    ...(options.provider ? { provider: options.provider } : {}),
    ...(options.providerStatus !== undefined ? { provider_status: options.providerStatus } : {}),
    ...(options.fallback !== undefined ? { fallback: options.fallback } : {}),
    ...(options.result ? { result: options.result } : {}),
  }));
};

const cepCacheRequest = async (postalCode: string): Promise<Request> => new Request(`https://cep-cache.rotta.invalid/v1/${await sha256(postalCode)}`);

const readCepCache = async (postalCode: string): Promise<CepData | null> => {
  if (typeof caches === 'undefined') return null;
  try {
    const cached = await caches.default.match(await cepCacheRequest(postalCode));
    if (!cached) return null;
    const data = await cached.json<CepData>();
    return data.postal_code === postalCode && /^[A-Z]{2}$/.test(data.state) && Boolean(data.city) ? data : null;
  } catch { diagnoseCep('cache_read'); return null; }
};

const writeCepCache = async (postalCode: string, data: CepData): Promise<void> => {
  if (typeof caches === 'undefined') return;
  try {
    await caches.default.put(await cepCacheRequest(postalCode), new Response(JSON.stringify(data), {
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `max-age=${CEP_CACHE_TTL_SECONDS}` },
    }));
  } catch { diagnoseCep('cache_write'); }
};

const providerText = (value: unknown): string => typeof value === 'string' ? value.trim() : '';
const normalizeViaCep = (postalCode: string, result: Record<string, unknown>): CepData | null => {
  if (result.erro === true || result.erro === 'true') return null;
  const city = providerText(result.localidade);
  const state = providerText(result.uf).toUpperCase();
  if (!city || !/^[A-Z]{2}$/.test(state)) throw new CepProviderError('viacep', 'provider_invalid_response');
  return { postal_code: postalCode, street: providerText(result.logradouro), neighborhood: providerText(result.bairro), city, state };
};

const normalizeBrasilApi = (postalCode: string, result: Record<string, unknown>): CepData => {
  const returnedPostalCode = providerText(result.cep).replace(/\D/g, '');
  const city = providerText(result.city);
  const state = providerText(result.state).toUpperCase();
  if (returnedPostalCode !== postalCode || !city || !/^[A-Z]{2}$/.test(state)) throw new CepProviderError('brasilapi', 'provider_invalid_response');
  return { postal_code: postalCode, street: providerText(result.street), neighborhood: providerText(result.neighborhood), city, state };
};

const fetchCepProvider = async (provider: CepProvider, postalCode: string): Promise<CepData | null> => {
  const url = provider === 'viacep'
    ? `https://viacep.com.br/ws/${encodeURIComponent(postalCode)}/json/`
    : `https://brasilapi.com.br/api/cep/v1/${encodeURIComponent(postalCode)}`;
  let response: Response;
  try {
    response = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(CEP_PROVIDER_TIMEOUT_MS) });
  } catch (error) {
    const errorName = error instanceof DOMException ? error.name : '';
    throw new CepProviderError(provider, errorName === 'TimeoutError' || errorName === 'AbortError' ? 'timeout' : 'provider_network');
  }
  if (provider === 'brasilapi' && response.status === 404) return null;
  if (!response.ok) throw new CepProviderError(provider, 'provider_http', response.status);
  let result: Record<string, unknown>;
  try { result = await response.json<Record<string, unknown>>(); }
  catch { throw new CepProviderError(provider, 'provider_invalid_json'); }
  return provider === 'viacep' ? normalizeViaCep(postalCode, result) : normalizeBrasilApi(postalCode, result);
};

const shouldFallbackCep = (error: CepProviderError): boolean => (
  error.reason !== 'provider_http' || (error.providerStatus !== undefined && error.providerStatus >= 500)
);

const pendingCepLookups = new Map<string, Promise<CepData | null>>();
const requestCepFromProvider = (postalCode: string): Promise<CepData | null> => {
  const existing = pendingCepLookups.get(postalCode);
  if (existing) return existing;
  const lookup = (async (): Promise<CepData | null> => {
    try {
      const primary = await fetchCepProvider('viacep', postalCode);
      if (!primary) diagnoseCep('not_found', { provider: 'viacep', result: 'not_found' });
      return primary;
    } catch (error) {
      const primaryError = error instanceof CepProviderError ? error : new CepProviderError('viacep', 'provider_network');
      diagnoseCep(primaryError.reason, { provider: primaryError.provider, providerStatus: primaryError.providerStatus });
      if (!shouldFallbackCep(primaryError)) {
        diagnoseCep('lookup_unavailable', { provider: 'viacep', fallback: false, result: 'unavailable' });
        throw primaryError;
      }
      diagnoseCep('fallback_started', { provider: 'brasilapi', fallback: true });
      try {
        const fallback = await fetchCepProvider('brasilapi', postalCode);
        if (!fallback) diagnoseCep('not_found', { provider: 'brasilapi', fallback: true, result: 'not_found' });
        else diagnoseCep('fallback_succeeded', { provider: 'brasilapi', fallback: true, result: 'success' });
        return fallback;
      } catch (fallbackError) {
        const secondaryError = fallbackError instanceof CepProviderError ? fallbackError : new CepProviderError('brasilapi', 'provider_network');
        diagnoseCep(secondaryError.reason, { provider: secondaryError.provider, providerStatus: secondaryError.providerStatus, fallback: true });
        diagnoseCep('lookup_unavailable', { provider: 'brasilapi', fallback: true, result: 'unavailable' });
        throw secondaryError;
      }
    }
  })().finally(() => { pendingCepLookups.delete(postalCode); });
  pendingCepLookups.set(postalCode, lookup);
  return lookup;
};

const constantTimeEqual = (left: string, right: string): boolean => {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
};

const requireStagingAuth = async (request: Request, env: Env): Promise<Response | null> => {
  if (env.STAGING_AUTH_ENABLED !== 'true') return null;
  if (!env.STAGING_AUTH_USERNAME || !env.STAGING_AUTH_PASSWORD) return json({ message: 'Ambiente de homologação indisponível.' }, 503);
  const authorization = request.headers.get('Authorization') ?? '';
  let supplied = '';
  if (authorization.startsWith('Basic ')) {
    try { supplied = atob(authorization.slice(6)); } catch { /* Credencial inválida. */ }
  }
  const [suppliedHash, expectedHash] = await Promise.all([
    sha256(supplied), sha256(`${env.STAGING_AUTH_USERNAME}:${env.STAGING_AUTH_PASSWORD}`),
  ]);
  if (constantTimeEqual(suppliedHash, expectedHash)) return null;
  return new Response('Autenticação necessária.', {
    status: 401,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'WWW-Authenticate': 'Basic realm="ROTTA Homologação", charset="UTF-8"' },
  });
};

const hasTrustedOrigin = (request: Request, env: Env): boolean => {
  const origin = request.headers.get('Origin');
  const fetchSite = request.headers.get('Sec-Fetch-Site');
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(env.APP_ORIGIN).origin && fetchSite !== 'cross-site';
  } catch {
    return false;
  }
};

const hasTrustedGetOrigin = (request: Request, env: Env): boolean => {
  const fetchSite = request.headers.get('Sec-Fetch-Site');
  if (fetchSite === 'cross-site') return false;
  const expected = new URL(env.APP_ORIGIN).origin;
  const origin = request.headers.get('Origin');
  if (origin) {
    try { return new URL(origin).origin === expected; } catch { return false; }
  }
  const referer = request.headers.get('Referer');
  if (referer) {
    try { return new URL(referer).origin === expected; } catch { return false; }
  }
  return fetchSite === 'same-origin';
};

const noticeToPublic = (notice: PrivacyNoticeRow): PrivacyNoticePublic => ({
  version: notice.version, title: notice.title, content: notice.content, controllerName: notice.controller_name,
  contactEmail: notice.contact_email, purpose: notice.purpose, legalBasis: notice.legal_basis,
  retentionDays: notice.retention_days, status: notice.status,
});

const currentPublishedNotice = (env: Env): Promise<PrivacyNoticeRow | null> => env.DB.prepare("SELECT * FROM privacy_notices WHERE is_current = 1 AND status = 'published' LIMIT 1").first<PrivacyNoticeRow>();
const displayedNotice = (env: Env): Promise<PrivacyNoticeRow | null> => env.DB.prepare("SELECT * FROM privacy_notices ORDER BY is_current DESC, created_at DESC LIMIT 1").first<PrivacyNoticeRow>();

const handleConfig = async (env: Env): Promise<Response> => {
  const [published, displayed] = await Promise.all([currentPublishedNotice(env), displayedNotice(env)]);
  const notice = published ?? displayed;
  if (!notice) return json({ message: 'Aviso de privacidade indisponível.' }, 503);
  const collectionEnabled = env.COLLECTION_ENABLED === 'true';
  const registrationOpen = collectionEnabled && Boolean(published) && Boolean(env.TURNSTILE_SITE_KEY) && Boolean(env.TURNSTILE_SECRET_KEY);
  const blockedReason = registrationOpen ? null : !collectionEnabled ? 'collection_disabled' : !published ? 'privacy_not_approved' : 'turnstile_unconfigured';
  return json({
    registrationOpen,
    emailDeliveryEnabled: env.EMAIL_DELIVERY_ENABLED === 'true' && Boolean(env.RESEND_API_KEY) && Boolean(env.RESEND_FROM),
    cepLookupEnabled: env.CEP_LOOKUP_ENABLED === 'true',
    mediaUploadEnabled: registrationOpen && env.MEDIA_UPLOAD_ENABLED === 'true' && Boolean(env.MEDIA_BUCKET),
    blockedReason,
    turnstileSiteKey: registrationOpen ? env.TURNSTILE_SITE_KEY : null,
    turnstileAction: env.TURNSTILE_EXPECTED_ACTION,
    categories: CATEGORIES,
    privacyNotice: noticeToPublic(notice),
  });
};

const requireCollectionOpen = async (env: Env): Promise<PrivacyNoticeRow | Response> => {
  if (env.COLLECTION_ENABLED !== 'true') return json({ message: 'Coleta temporariamente indisponível.' }, 503);
  const notice = await currentPublishedNotice(env);
  if (!notice) return json({ message: 'Coleta temporariamente indisponível.' }, 503);
  if (!env.TURNSTILE_SECRET_KEY || !env.DATA_ENCRYPTION_KEY || !env.DATA_HMAC_PEPPER) return json({ message: 'Coleta temporariamente indisponível.' }, 503);
  return notice;
};

const consumeRateLimit = async (request: Request, env: Env, route: string, limit: number, windowMinutes: number): Promise<boolean> => {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
  const key = (await sensitiveHashes('ip-address', ip, env.DATA_HMAC_PEPPER)).contextual;
  const bucket = Math.floor(Date.now() / (windowMinutes * 60_000));
  const result = await env.DB.prepare(`INSERT INTO rate_limits (key_hash, route, bucket, request_count, expires_at) VALUES (?1, ?2, ?3, 1, datetime(CURRENT_TIMESTAMP, ?4)) ON CONFLICT(key_hash, route, bucket) DO UPDATE SET request_count = request_count + 1 RETURNING request_count`)
    .bind(key, route, bucket, `+${windowMinutes + 1} minutes`).first<{ request_count: number }>();
  return Boolean(result && result.request_count <= limit);
};

interface ParsedJson { value: unknown; raw: string }

const readJson = async (request: Request): Promise<ParsedJson | Response> => {
  if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) return json({ message: 'Use application/json.' }, 415);
  const length = Number(request.headers.get('Content-Length') ?? 0);
  if (length > MAX_JSON_BYTES) return json({ message: 'Requisição muito grande.' }, 413);
  try {
    if (!request.body) return json({ message: 'JSON inválido.' }, 400);
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_JSON_BYTES) {
        await reader.cancel();
        return json({ message: 'Requisição muito grande.' }, 413);
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
    return { value: JSON.parse(raw) as unknown, raw };
  } catch { return json({ message: 'JSON inválido.' }, 400); }
};

const encrypted = async (value: unknown, key: string, context: string): Promise<string | null> => typeof value === 'string' && value !== '' ? encryptString(value.trim(), key, context) : null;

const handleCreate = async (request: Request, env: Env, context: ExecutionContext, turnstileVerifier = verifyTurnstile): Promise<Response> => {
  const gate = await requireCollectionOpen(env);
  if (gate instanceof Response) return gate;
  if (!hasTrustedOrigin(request, env)) return json({ message: 'Origem da requisição não permitida.' }, 403);
  if (!await consumeRateLimit(request, env, 'pre-registration', 8, 15)) return json({ message: 'Tente novamente mais tarde.' }, 429);
  const idempotencyKey = request.headers.get('Idempotency-Key') ?? '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) return json({ message: 'Idempotency-Key inválida.' }, 400);
  const idempotencyHash = await sha256(idempotencyKey);

  const parsed = await readJson(request);
  if (parsed instanceof Response) return parsed;
  const payloadHash = await sha256(parsed.raw);
  const replay = await env.DB.prepare('SELECT response_status, payload_hash FROM idempotency_keys WHERE key_hash = ?1 AND expires_at > CURRENT_TIMESTAMP').bind(idempotencyHash).first<{ response_status: number; payload_hash: string | null }>();
  if (replay) return replay.payload_hash === payloadHash ? neutralSuccess() : json({ message: 'Idempotency-Key já utilizada com outro conteúdo.' }, 409);
  const errors = validatePreRegistration(parsed.value);
  if (Object.keys(errors).length) return json({ message: 'Revise os campos indicados.', errors }, 422);
  const input = parsed.value as PreRegistrationInput;
  if (input.company_website) return neutralSuccess();
  if (input.privacy_notice_version !== gate.version) return json({ message: 'O aviso de privacidade foi atualizado.', errors: { privacy_accepted: 'O aviso de privacidade foi atualizado. Revise-o antes de continuar.' } }, 422);
  if (!await turnstileVerifier(input['cf-turnstile-response'], request, env)) return json({ message: 'Falha na verificação de segurança.', errors: { 'cf-turnstile-response': 'Não foi possível validar a verificação de segurança. Tente novamente.' } }, 422);

  const document = normalizeDocument(input.document);
  const email = normalizeEmail(input.email);
  const phone = normalizePhone(input.phone);
  const [documentHashes, emailHashes, phoneHashes] = await Promise.all([
    sensitiveHashes('document', document, env.DATA_HMAC_PEPPER), sensitiveHashes('email', email, env.DATA_HMAC_PEPPER), sensitiveHashes('phone', phone, env.DATA_HMAC_PEPPER),
  ]);
  const duplicate = await env.DB.prepare('SELECT id FROM pre_registrations WHERE document_hash IN (?1, ?2) OR document_hash_v2 IN (?1, ?2) OR email_hash IN (?3, ?4) OR email_hash_v2 IN (?3, ?4) LIMIT 1')
    .bind(documentHashes.legacy, documentHashes.contextual, emailHashes.legacy, emailHashes.contextual).first();
  if (duplicate) {
    await env.DB.prepare("INSERT OR IGNORE INTO idempotency_keys (key_hash, response_status, expires_at, payload_hash) VALUES (?1, 202, datetime(CURRENT_TIMESTAMP, '+24 hours'), ?2)").bind(idempotencyHash, payloadHash).run();
    return neutralSuccess();
  }

  const registrationId = crypto.randomUUID();
  const historyId = crypto.randomUUID();
  const tokenId = crypto.randomUUID();
  const outboxId = crypto.randomUUID();
  const token = randomToken();
  const mediaStatements = await resolveMediaAttachment(request, env, registrationId);
  if (mediaStatements instanceof Response) return mediaStatements;
  const tokenHash = await sha256(token);
  const ttl = Math.max(10, Math.min(1440, Number(env.CONFIRMATION_TTL_MINUTES) || 60));
  const encryptionKey = env.DATA_ENCRYPTION_KEY;
  const fieldContext = (field: string): string => `registration:${registrationId}:${field}`;
  const [documentEncrypted, responsibleEncrypted, emailEncrypted, phoneEncrypted, websiteEncrypted, instagramEncrypted, postalEncrypted, streetEncrypted, numberEncrypted, complementEncrypted, neighborhoodEncrypted, serviceAreaEncrypted, placeIdEncrypted, tokenEncrypted] = await Promise.all([
    encryptString(document, encryptionKey, fieldContext('document')), encryptString(input.responsible_name.trim(), encryptionKey, fieldContext('responsible-name')), encryptString(email, encryptionKey, fieldContext('email')), encryptString(phone, encryptionKey, fieldContext('phone')),
    encrypted(input.website, encryptionKey, fieldContext('website')), encrypted(input.instagram, encryptionKey, fieldContext('instagram')), encrypted(input.postal_code, encryptionKey, fieldContext('postal-code')), encrypted(input.street, encryptionKey, fieldContext('street')), encrypted(input.street_number, encryptionKey, fieldContext('street-number')),
    encrypted(input.complement, encryptionKey, fieldContext('complement')), encrypted(input.neighborhood, encryptionKey, fieldContext('neighborhood')), encrypted(input.service_area, encryptionKey, fieldContext('service-area')), encrypted(input.google_place_id, encryptionKey, fieldContext('google-place-id')), encryptString(token, encryptionKey, `outbox:${outboxId}:confirmation-token`),
  ]);

  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO pre_registrations (id, applicant_type, document_encrypted, document_hash, document_hash_v2, document_last_four, business_name, category, short_description, responsible_name_encrypted, email_encrypted, email_hash, email_hash_v2, phone_encrypted, phone_hash, phone_hash_v2, website_encrypted, instagram_encrypted, address_mode, postal_code_encrypted, street_encrypted, street_number_encrypted, complement_encrypted, neighborhood_encrypted, city, state, service_area_encrypted, google_place_id_encrypted, latitude, longitude, marketing_opt_in, privacy_notice_id, privacy_notice_version, status, status_version, source, hash_key_version, encryption_key_version) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24,?25,?26,?27,?28,?29,?30,?31,?32,?33,'pending_email_confirmation',1,'cloudflare_prelaunch_web',?34,?35)`)
        .bind(registrationId, input.applicant_type, documentEncrypted, documentHashes.legacy, documentHashes.contextual, document.slice(-4), input.business_name.trim(), input.category, input.short_description.trim(), responsibleEncrypted, emailEncrypted, emailHashes.legacy, emailHashes.contextual, phoneEncrypted, phoneHashes.legacy, phoneHashes.contextual, websiteEncrypted, instagramEncrypted, input.address_mode, postalEncrypted, streetEncrypted, numberEncrypted, complementEncrypted, neighborhoodEncrypted, input.city.trim(), input.state.toUpperCase(), serviceAreaEncrypted, placeIdEncrypted, input.latitude ? Number(input.latitude) : null, input.longitude ? Number(input.longitude) : null, input.marketing_opt_in ? 1 : 0, gate.id, gate.version, env.DATA_HMAC_KEY_VERSION, env.DATA_ENCRYPTION_KEY_VERSION),
      env.DB.prepare("INSERT INTO pre_registration_status_histories (id, pre_registration_id, from_status, to_status) VALUES (?1,?2,NULL,'pending_email_confirmation')").bind(historyId, registrationId),
      env.DB.prepare("INSERT INTO email_confirmation_tokens (id, pre_registration_id, token_hash, expires_at, is_active) VALUES (?1,?2,?3,datetime(CURRENT_TIMESTAMP, ?4),1)").bind(tokenId, registrationId, tokenHash, `+${ttl} minutes`),
      env.DB.prepare("INSERT INTO email_outbox_messages (id, pre_registration_id, email_confirmation_token_id, email_encrypted, business_name, confirmation_token_encrypted, status, available_at) VALUES (?1,?2,?3,?4,?5,?6,'pending',CURRENT_TIMESTAMP)").bind(outboxId, registrationId, tokenId, emailEncrypted, input.business_name.trim(), tokenEncrypted),
      env.DB.prepare("INSERT INTO idempotency_keys (key_hash, response_status, expires_at, payload_hash) VALUES (?1,202,datetime(CURRENT_TIMESTAMP, '+24 hours'),?2)").bind(idempotencyHash, payloadHash),
      ...mediaStatements,
    ]);
  } catch {
    const racedKey = await env.DB.prepare('SELECT payload_hash FROM idempotency_keys WHERE key_hash = ?1 AND expires_at > CURRENT_TIMESTAMP').bind(idempotencyHash).first<{ payload_hash: string | null }>();
    if (racedKey) return racedKey.payload_hash === payloadHash ? neutralSuccess() : json({ message: 'Idempotency-Key já utilizada com outro conteúdo.' }, 409);
    const racedDuplicate = await env.DB.prepare('SELECT id FROM pre_registrations WHERE document_hash IN (?1, ?2) OR document_hash_v2 IN (?1, ?2) OR email_hash IN (?3, ?4) OR email_hash_v2 IN (?3, ?4) LIMIT 1')
      .bind(documentHashes.legacy, documentHashes.contextual, emailHashes.legacy, emailHashes.contextual).first();
    if (racedDuplicate) {
      await env.DB.prepare("INSERT OR IGNORE INTO idempotency_keys (key_hash, response_status, expires_at, payload_hash) VALUES (?1,202,datetime(CURRENT_TIMESTAMP, '+24 hours'),?2)").bind(idempotencyHash, payloadHash).run();
      return neutralSuccess();
    }
    return json({ message: 'Não foi possível persistir o pré-cadastro agora. Tente novamente.' }, 503);
  }
  context.waitUntil(deliverOutboxMessage(env, outboxId));
  return neutralSuccess();
};

const handleConfirm = async (token: string, env: Env): Promise<Response> => {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return json({ message: 'Link inválido ou expirado.' }, 400);
  const result = await env.DB.prepare("UPDATE email_confirmation_tokens SET used_at = CURRENT_TIMESTAMP, is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE token_hash = ?1 AND is_active = 1 AND used_at IS NULL AND expires_at > CURRENT_TIMESTAMP RETURNING id")
    .bind(await sha256(token)).first();
  return result ? json({ message: 'E-mail confirmado.' }) : json({ message: 'Não foi possível confirmar este link.' }, 410);
};

const handleResend = async (request: Request, env: Env, context: ExecutionContext, turnstileVerifier = verifyTurnstile): Promise<Response> => {
  const gate = await requireCollectionOpen(env);
  if (gate instanceof Response) return gate;
  if (!hasTrustedOrigin(request, env)) return json({ message: 'Origem da requisição não permitida.' }, 403);
  if (!await consumeRateLimit(request, env, 'confirmation-resend', 4, 30)) return json({ message: 'Tente novamente mais tarde.' }, 429);
  const parsed = await readJson(request);
  if (parsed instanceof Response) return parsed;
  const input = parsed.value as Record<string, unknown>;
  const applicantType = String(input.applicant_type ?? ''); const document = String(input.document ?? ''); const email = normalizeEmail(String(input.email ?? '')); const turnstile = String(input['cf-turnstile-response'] ?? '');
  const validationErrors: Record<string, string> = {};
  if (!['company', 'professional'].includes(applicantType)) validationErrors.applicant_type = 'Selecione um tipo válido.';
  const fullErrors = validatePreRegistration({ ...input, business_name: 'ok', category: CATEGORIES[0], short_description: 'x'.repeat(20), responsible_name: 'ok', phone: '(24) 99999-9999', address_mode: 'service_area', city: 'x', state: 'RJ', service_area: 'x', privacy_accepted: true, privacy_notice_version: gate.version, 'cf-turnstile-response': turnstile });
  for (const field of ['document', 'email', 'cf-turnstile-response']) if (fullErrors[field]) validationErrors[field] = fullErrors[field];
  if (Object.keys(validationErrors).length) return json({ message: 'Revise os campos indicados.', errors: validationErrors }, 422);
  if (!await turnstileVerifier(turnstile, request, env)) return json({ message: 'Falha na verificação de segurança.' }, 422);
  const [documentHashes, emailHashes] = await Promise.all([sensitiveHashes('document', normalizeDocument(document), env.DATA_HMAC_PEPPER), sensitiveHashes('email', email, env.DATA_HMAC_PEPPER)]);
  const registration = await env.DB.prepare("SELECT id, email_encrypted, business_name FROM pre_registrations WHERE (document_hash IN (?1,?2) OR document_hash_v2 IN (?1,?2)) AND (email_hash IN (?3,?4) OR email_hash_v2 IN (?3,?4)) AND status = 'pending_email_confirmation' AND email_confirmed_at IS NULL LIMIT 1")
    .bind(documentHashes.legacy, documentHashes.contextual, emailHashes.legacy, emailHashes.contextual).first<{ id: string; email_encrypted: string; business_name: string }>();
  if (!registration) return neutralSuccess();
  const token = randomToken(); const tokenId = crypto.randomUUID(); const outboxId = crypto.randomUUID(); const ttl = Math.max(10, Math.min(1440, Number(env.CONFIRMATION_TTL_MINUTES) || 60));
  try {
    await env.DB.batch([
      env.DB.prepare('UPDATE email_confirmation_tokens SET is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE pre_registration_id = ?1 AND is_active = 1').bind(registration.id),
      env.DB.prepare("INSERT INTO email_confirmation_tokens (id, pre_registration_id, token_hash, expires_at, is_active) VALUES (?1,?2,?3,datetime(CURRENT_TIMESTAMP, ?4),1)").bind(tokenId, registration.id, await sha256(token), `+${ttl} minutes`),
      env.DB.prepare("INSERT INTO email_outbox_messages (id, pre_registration_id, email_confirmation_token_id, email_encrypted, business_name, confirmation_token_encrypted, status, available_at) VALUES (?1,?2,?3,?4,?5,?6,'pending',CURRENT_TIMESTAMP)").bind(outboxId, registration.id, tokenId, registration.email_encrypted, registration.business_name, await encryptString(token, env.DATA_ENCRYPTION_KEY, `outbox:${outboxId}:confirmation-token`)),
    ]);
    context.waitUntil(deliverOutboxMessage(env, outboxId));
  } catch { /* A resposta permanece neutra e não expõe concorrência nem existência. */ }
  return neutralSuccess();
};

const handleCep = async (request: Request, env: Env, context?: ExecutionContext): Promise<Response> => {
  if (env.CEP_LOOKUP_ENABLED !== 'true' || !env.DATA_HMAC_PEPPER) return json({ message: 'Consulta de CEP indisponível. Preencha o endereço manualmente.' }, 503);
  if (!hasTrustedGetOrigin(request, env)) return json({ message: 'Origem da requisição não permitida.' }, 403);
  const postalCode = new URL(request.url).searchParams.get('postal_code')?.replace(/\D/g, '') ?? '';
  if (!/^\d{8}$/.test(postalCode)) return json({ message: 'Informe um CEP com oito dígitos.' }, 422);
  if (!await consumeRateLimit(request, env, 'cep', 20, 15)) {
    diagnoseCep('rate_limited');
    return new Response(JSON.stringify({ message: 'Muitas consultas de CEP. Aguarde um instante e tente novamente ou preencha manualmente.' }), { status: 429, headers: { ...JSON_HEADERS, 'Retry-After': '60' } });
  }
  try {
    const cached = await readCepCache(postalCode);
    if (cached) return json({ data: cached });
    const data = await requestCepFromProvider(postalCode);
    if (!data) return json({ message: 'CEP não encontrado. Confira o número ou preencha o endereço manualmente.' }, 404);
    const cacheWrite = writeCepCache(postalCode, data);
    if (context) context.waitUntil(cacheWrite); else await cacheWrite;
    return json({ data });
  } catch (error) {
    if (!(error instanceof CepProviderError)) diagnoseCep('lookup_unavailable', { result: 'unavailable' });
    return json({ message: 'Consulta de CEP temporariamente indisponível. Tente novamente em instantes ou preencha manualmente.' }, 503);
  }
};

const route = async (request: Request, env: Env, context: ExecutionContext): Promise<Response> => {
  const url = new URL(request.url);
  if (request.method === 'GET' && url.pathname === '/api/admin/pre-registrations') return handleAdminList(request, env);
  const adminMediaObject = url.pathname.match(/^\/api\/admin\/pre-registrations\/([0-9a-f-]{36})\/media\/([0-9a-f-]{36})$/i);
  if (request.method === 'GET' && adminMediaObject?.[1] && adminMediaObject[2]) return handleAdminMediaObject(request, env, adminMediaObject[1], adminMediaObject[2]);
  const adminMediaList = url.pathname.match(/^\/api\/admin\/pre-registrations\/([0-9a-f-]{36})\/media$/i);
  if (request.method === 'GET' && adminMediaList?.[1]) return handleAdminMediaList(request, env, adminMediaList[1]);
  const adminDetail = url.pathname.match(/^\/api\/admin\/pre-registrations\/([0-9a-f-]{36})$/i);
  if (request.method === 'GET' && adminDetail?.[1]) return handleAdminDetail(request, env, adminDetail[1]);
  if (request.method === 'GET' && (url.pathname === '/admin' || url.pathname === '/admin/')) {
    const localDevelopment = !env.ADMIN_AUTH_MODE && (url.hostname === '127.0.0.1' || url.hostname === 'localhost');
    if (localDevelopment) return env.ASSETS.fetch(request);
    const principal = await authorizeAdmin(request, env);
    if (principal instanceof Response) return principal;
    return env.ASSETS.fetch(request);
  }
  if (request.method === 'GET' && url.pathname === '/api/config') return handleConfig(env);
  if (request.method === 'GET' && url.pathname === '/api/cep') return handleCep(request, env, context);
  if (request.method === 'POST' && url.pathname === '/api/media/session') return handleCreateMediaSession(request, env);
  if (request.method === 'PUT' && url.pathname === '/api/media/uploads') return handleMediaUpload(request, env);
  const mediaDelete = url.pathname.match(/^\/api\/media\/uploads\/([0-9a-f-]{36})$/i);
  if (request.method === 'DELETE' && mediaDelete?.[1]) return handleMediaDelete(request, env, mediaDelete[1]);
  if (request.method === 'POST' && url.pathname === '/api/pre-registrations') return handleCreate(request, env, context);
  if (request.method === 'POST' && url.pathname === '/api/pre-registrations/resend') return handleResend(request, env, context);
  const confirmation = url.pathname.match(/^\/api\/confirm-email\/([A-Za-z0-9_-]{43})$/);
  if (request.method === 'POST' && confirmation?.[1]) {
    if (!hasTrustedOrigin(request, env)) return json({ message: 'Origem da requisição não permitida.' }, 403);
    const gate = await requireCollectionOpen(env);
    if (gate instanceof Response) return gate;
    return handleConfirm(confirmation[1], env);
  }
  if (url.pathname.startsWith('/api/')) return json({ message: 'Rota não encontrada.' }, 404);
  return env.ASSETS.fetch(request);
};

const runScheduled = (env: Env, context: ExecutionContext): void => {
  // Fechar a coleta suspende envios, mas a retenção dos dados já armazenados
  // continua sendo cumprida de forma independente e fail-closed.
  if (env.COLLECTION_ENABLED === 'true') context.waitUntil(dispatchPendingOutbox(env));
  if (env.MEDIA_BUCKET) context.waitUntil(cleanupOrphanedMedia(env));
  context.waitUntil(runPreRegistrationRetention(env).then(() => undefined));
  context.waitUntil(env.DB.prepare('DELETE FROM rate_limits WHERE expires_at < CURRENT_TIMESTAMP').run().then(() => undefined));
  context.waitUntil(env.DB.prepare('DELETE FROM idempotency_keys WHERE expires_at < CURRENT_TIMESTAMP').run().then(() => undefined));
  context.waitUntil(env.DB.prepare("DELETE FROM resend_daily_quotas WHERE quota_day < date('now', '-7 days')").run().then(() => undefined));
};

export default {
  async fetch(request: Request, env: Env, context: ExecutionContext): Promise<Response> {
    try {
      const authResponse = await requireStagingAuth(request, env);
      if (authResponse) return securityHeaders(authResponse);
      return securityHeaders(await route(request, env, context));
    }
    catch { return securityHeaders(json({ message: 'Serviço temporariamente indisponível.' }, 503)); }
  },
  async scheduled(_controller: ScheduledController, env: Env, context: ExecutionContext): Promise<void> {
    runScheduled(env, context);
  },
};

export { decryptString };
export const testHandlers = { handleCreate, handleConfirm, handleResend, handleCep, readJson, requireStagingAuth, runScheduled };
