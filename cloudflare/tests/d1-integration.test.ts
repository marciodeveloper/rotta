import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { decryptString } from '../src/worker/crypto';
import { deliverOutboxMessage } from '../src/worker/email';
import { testHandlers } from '../src/worker';
import { handleAdminDetail, handleAdminList } from '../src/worker/admin';
import { handleAdminMediaList, handleCreateMediaSession, handleMediaUpload } from '../src/worker/media';
import type { Env } from '../src/worker/types';

const origin = 'https://example.test';
const encryptionKey = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const baseVars = {
  APP_ORIGIN: origin,
  COLLECTION_ENABLED: 'true',
  TURNSTILE_SITE_KEY: 'test-site-key',
  TURNSTILE_EXPECTED_ACTION: 'pre_registration',
  TURNSTILE_EXPECTED_HOSTNAME: 'example.test',
  CONFIRMATION_TTL_MINUTES: '60',
  DATA_HMAC_KEY_VERSION: 'test-v2',
  DATA_ENCRYPTION_KEY_VERSION: 'test-v2',
  EMAIL_DELIVERY_ENABLED: 'false',
  RESEND_DAILY_LIMIT: '90',
  RESEND_FROM: '',
};

const payload = (suffix = '') => ({
  applicant_type: 'company', document: suffix ? '12.ABC.345/01DE-35' : '11.222.333/0001-81',
  business_name: `Café do Vale${suffix}`, category: 'Gastronomia',
  short_description: 'Café regional com produtos artesanais e atendimento local.', responsible_name: 'Maria de Teste',
  email: suffix ? `contato${suffix}@example.test` : 'contato@example.test', phone: suffix ? '(24) 99999-7777' : '(24) 99999-8888',
  website: 'https://example.test', instagram: '@cafedovale', address_mode: 'public_address', postal_code: '27700-000',
  street: 'Rua de Teste', street_number: '100', complement: '', neighborhood: 'Centro', city: 'Vassouras', state: 'RJ',
  service_area: '', google_place_id: '', latitude: '', longitude: '', marketing_opt_in: false, privacy_accepted: true,
  privacy_notice_version: 'test-2026.01', 'cf-turnstile-response': 'mock-token', company_website: '',
});

const createRequest = (body: unknown, key = crypto.randomUUID(), ip = '192.0.2.10'): Request => new Request(`${origin}/api/pre-registrations`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'Idempotency-Key': key, 'CF-Connecting-IP': ip },
  body: JSON.stringify(body),
});

const resendRequest = (body: unknown): Request => new Request(`${origin}/api/pre-registrations/resend`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'CF-Connecting-IP': '192.0.2.20' }, body: JSON.stringify(body),
});

const context = (): { execution: ExecutionContext; pending: Promise<unknown>[] } => {
  const pending: Promise<unknown>[] = [];
  return {
    pending,
    execution: { waitUntil: (promise: Promise<unknown>) => { pending.push(promise); }, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext,
  };
};

let harness: TestHarness;
let env: Env;

beforeAll(async () => {
  harness = createTestHarness({
    workers: [{
      configPath: new URL('../wrangler.jsonc', import.meta.url),
      vars: baseVars,
      secrets: {
        TURNSTILE_SECRET_KEY: 'test-only-turnstile-secret',
        DATA_HMAC_PEPPER: 'test-pepper-with-at-least-thirty-two-characters',
        DATA_ENCRYPTION_KEY: encryptionKey,
        RESEND_API_KEY: '',
      },
    }],
  });
  await harness.listen();
  const worker = harness.getWorker<Env>();
  await worker.applyD1Migrations('DB');
  env = await worker.getEnv();
}, 30_000);

beforeEach(async () => {
  vi.unstubAllGlobals();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM pre_registration_media'),
    env.DB.prepare('DELETE FROM media_upload_sessions'),
    env.DB.prepare('DELETE FROM email_outbox_messages'),
    env.DB.prepare('DELETE FROM email_confirmation_tokens'),
    env.DB.prepare('DELETE FROM pre_registration_status_histories'),
    env.DB.prepare('DELETE FROM pre_registrations'),
    env.DB.prepare('DELETE FROM idempotency_keys'),
    env.DB.prepare('DELETE FROM rate_limits'),
    env.DB.prepare('DELETE FROM resend_daily_quotas'),
    env.DB.prepare("DELETE FROM privacy_notices WHERE id = 'test-notice'"),
  ]);
  await env.DB.prepare(`INSERT INTO privacy_notices (id, version, title, content, controller_name, contact_email, purpose, legal_basis, retention_days, is_current, status, published_at)
    VALUES ('test-notice','test-2026.01','Aviso homologado','Conteúdo de teste','ROTTA','privacy@example.test','Homologação','Consentimento',30,1,'published',CURRENT_TIMESTAMP)`).run();
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await harness.close();
});

describe('D1 critical flows', () => {
  it('uploads private media separately and attaches it atomically to the registration', async () => {
    const objects = new Map<string, Uint8Array>();
    const bucket = {
      put: async (key: string, value: Uint8Array) => { objects.set(key, value.slice()); return {} as R2Object; },
      delete: async (key: string) => { objects.delete(key); },
    } as unknown as R2Bucket;
    const mediaEnv = { ...env, MEDIA_UPLOAD_ENABLED: 'true', MEDIA_BUCKET: bucket };
    const headers = { Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'CF-Connecting-IP': '192.0.2.90' };
    const session = await handleCreateMediaSession(new Request(`${origin}/api/media/session`, { method: 'POST', headers }), mediaEnv);
    expect(session.status).toBe(201);
    const cookie = session.headers.get('Set-Cookie')?.split(';')[0] ?? '';
    expect(cookie).toContain('rotta_media_session=');
    const binary = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='), (character) => character.charCodeAt(0));
    const invalidSlot = await handleMediaUpload(new Request(`${origin}/api/media/uploads?kind=gallery&position=6`, {
      method: 'PUT', headers: { ...headers, Cookie: cookie }, body: binary,
    }), mediaEnv);
    expect(invalidSlot.status).toBe(422);
    const invalidContent = await handleMediaUpload(new Request(`${origin}/api/media/uploads?kind=gallery&position=1`, {
      method: 'PUT', headers: { ...headers, Cookie: cookie }, body: '<svg onload="alert(1)"></svg>',
    }), mediaEnv);
    expect(invalidContent.status).toBe(422);
    const uploaded = await handleMediaUpload(new Request(`${origin}/api/media/uploads?kind=logo&position=0`, {
      method: 'PUT', headers: { ...headers, Cookie: cookie, 'Content-Type': 'image/jpeg' }, body: binary,
    }), mediaEnv);
    expect(uploaded.status).toBe(201);
    expect(objects.size).toBe(1);

    const registrationRequest = createRequest(payload(), crypto.randomUUID(), '192.0.2.91');
    registrationRequest.headers.set('Cookie', cookie);
    expect((await testHandlers.handleCreate(registrationRequest, mediaEnv, context().execution, async () => true)).status).toBe(202);
    const row = await env.DB.prepare("SELECT pre_registration_id, status, content_type FROM pre_registration_media LIMIT 1").first<{ pre_registration_id: string; status: string; content_type: string }>();
    expect(row).toMatchObject({ status: 'attached', content_type: 'image/png' });
    expect(row?.pre_registration_id).toMatch(/^[0-9a-f-]{36}$/);

    const adminEnv = { ...mediaEnv, STAGING_AUTH_ENABLED: 'true', STAGING_AUTH_USERNAME: 'rotta-hml', STAGING_AUTH_PASSWORD: 'admin-test-password', ADMIN_AUTH_MODE: 'staging_basic' };
    const mediaList = await handleAdminMediaList(new Request(`${origin}/api/admin/pre-registrations/${row?.pre_registration_id}/media`, {
      headers: { Authorization: `Basic ${btoa('rotta-hml:admin-test-password')}` },
    }), adminEnv, row!.pre_registration_id);
    expect(mediaList.status).toBe(200);
    expect(await mediaList.json()).toMatchObject({ data: [{ kind: 'logo', content_type: 'image/png' }] });
  });

  it('completes synthetic registration, mocked email, confirmation and protected admin listing', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const mailEnv = { ...env, EMAIL_DELIVERY_ENABLED: 'true', RESEND_API_KEY: 'test-only', RESEND_FROM: 'ROTTA <controlled@example.test>' };
    const run = context();
    const created = await testHandlers.handleCreate(createRequest(payload()), mailEnv, run.execution, async () => true);
    expect(created.status).toBe(202);
    await Promise.all(run.pending);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const outbox = await env.DB.prepare('SELECT id, status, confirmation_token_encrypted FROM email_outbox_messages').first<{ id: string; status: string; confirmation_token_encrypted: string }>();
    expect(outbox?.status).toBe('sent');
    const token = await decryptString(outbox!.confirmation_token_encrypted, encryptionKey, `outbox:${outbox!.id}:confirmation-token`);
    expect((await testHandlers.handleConfirm(token, mailEnv)).status).toBe(200);

    const adminEnv = { ...mailEnv, STAGING_AUTH_ENABLED: 'true', STAGING_AUTH_USERNAME: 'rotta-hml', STAGING_AUTH_PASSWORD: 'admin-test-password', ADMIN_AUTH_MODE: 'staging_basic' };
    const list = await handleAdminList(new Request(`${origin}/api/admin/pre-registrations?status=under_review`, {
      headers: { Authorization: `Basic ${btoa('rotta-hml:admin-test-password')}` },
    }), adminEnv);
    expect(list.status).toBe(200);
    const payloadResult = await list.json() as { data: Array<{ business_name: string; status: string }>; pagination: { total: number; per_page: number } };
    expect(payloadResult.pagination).toMatchObject({ total: 1, per_page: 25 });
    expect(payloadResult.data[0]).toMatchObject({ business_name: 'Café do Vale', status: 'under_review' });
  });

  it('lists, filters and decrypts details only after backend admin authorization', async () => {
    await testHandlers.handleCreate(createRequest(payload()), env, context().execution, async () => true);
    await testHandlers.handleCreate(createRequest(payload('-2'), crypto.randomUUID(), '192.0.2.30'), env, context().execution, async () => true);
    const adminEnv = { ...env, STAGING_AUTH_ENABLED: 'true', STAGING_AUTH_USERNAME: 'rotta-hml', STAGING_AUTH_PASSWORD: 'admin-test-password', ADMIN_AUTH_MODE: 'staging_basic' };
    const authorization = `Basic ${btoa('rotta-hml:admin-test-password')}`;
    const denied = await handleAdminList(new Request(`${origin}/api/admin/pre-registrations`), adminEnv);
    expect(denied.status).toBe(401);

    const list = await handleAdminList(new Request(`${origin}/api/admin/pre-registrations?status=pending_email_confirmation&city=Vassouras&category=Gastronomia&sort=business_name&direction=asc&page=1&per_page=1`, { headers: { Authorization: authorization } }), adminEnv);
    expect(list.status).toBe(200);
    const listPayload = await list.json() as { data: Array<Record<string, unknown>>; pagination: { total: number; total_pages: number } };
    expect(listPayload.pagination).toMatchObject({ total: 2, total_pages: 2 });
    expect(listPayload.data).toHaveLength(1);
    expect(listPayload.data[0]).toMatchObject({ business_name: 'Café do Vale', document_last_four: '0181' });
    expect(JSON.stringify(listPayload)).not.toContain('encrypted');
    expect(JSON.stringify(listPayload)).not.toContain('contato@example.test');

    const id = String(listPayload.data[0]?.id);
    const detail = await handleAdminDetail(new Request(`${origin}/api/admin/pre-registrations/${id}`, { headers: { Authorization: authorization } }), adminEnv, id);
    expect(detail.status).toBe(200);
    const detailPayload = await detail.json() as { data: Record<string, unknown> };
    expect(detailPayload.data).toMatchObject({ document: '11222333000181', responsible_name: 'Maria de Teste', email: 'contato@example.test', phone: '24999998888' });
    expect(JSON.stringify(detailPayload)).not.toContain('_encrypted');
    expect(JSON.stringify(detailPayload)).not.toContain('document_hash');
  });

  it('persists the complete flow atomically and authenticates each encrypted field context', async () => {
    const run = context();
    const response = await testHandlers.handleCreate(createRequest(payload()), env, run.execution, async () => true);
    expect(response.status).toBe(202);
    await Promise.all(run.pending);

    const registration = await env.DB.prepare('SELECT id, email_encrypted, status, privacy_notice_version FROM pre_registrations').first<{ id: string; email_encrypted: string; status: string; privacy_notice_version: string }>();
    expect(registration).toMatchObject({ status: 'pending_email_confirmation', privacy_notice_version: 'test-2026.01' });
    expect(await decryptString(registration!.email_encrypted, encryptionKey, `registration:${registration!.id}:email`)).toBe('contato@example.test');
    await expect(decryptString(registration!.email_encrypted, encryptionKey, `registration:${registration!.id}:phone`)).rejects.toThrow();
    expect((await env.DB.prepare('SELECT COUNT(*) AS count FROM pre_registration_status_histories').first<{ count: number }>())?.count).toBe(1);
    expect((await env.DB.prepare('SELECT COUNT(*) AS count FROM email_confirmation_tokens').first<{ count: number }>())?.count).toBe(1);
    expect((await env.DB.prepare('SELECT COUNT(*) AS count FROM email_outbox_messages').first<{ count: number }>())?.count).toBe(1);
  });

  it('prepares the first synthetic D1 registration without external email delivery', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const safeEnv = {
      ...env,
      EMAIL_DELIVERY_ENABLED: 'false',
      RESEND_API_KEY: 'credential-present-but-explicitly-disabled',
      RESEND_FROM: 'ROTTA <controlled@example.test>',
    };
    const run = context();
    const response = await testHandlers.handleCreate(createRequest(payload()), safeEnv, run.execution, async () => true);
    expect(response.status).toBe(202);
    await Promise.all(run.pending);
    expect(fetchMock).not.toHaveBeenCalled();

    const registration = await env.DB.prepare(`SELECT id, document_encrypted, document_hash_v2, email_encrypted,
      email_hash_v2, phone_encrypted, phone_hash_v2, business_name, city, state, status,
      privacy_notice_version, source FROM pre_registrations LIMIT 1`).first<{
        id: string; document_encrypted: string; document_hash_v2: string; email_encrypted: string;
        email_hash_v2: string; phone_encrypted: string; phone_hash_v2: string; business_name: string;
        city: string; state: string; status: string; privacy_notice_version: string; source: string;
      }>();
    expect(registration).toMatchObject({
      business_name: 'Café do Vale', city: 'Vassouras', state: 'RJ',
      status: 'pending_email_confirmation', privacy_notice_version: 'test-2026.01',
      source: 'cloudflare_prelaunch_web',
    });
    expect(registration?.document_encrypted).toMatch(/^v2\./);
    expect(registration?.email_encrypted).toMatch(/^v2\./);
    expect(registration?.phone_encrypted).toMatch(/^v2\./);
    expect(registration?.document_encrypted).not.toContain('11222333000181');
    expect(registration?.email_encrypted).not.toContain('contato@example.test');
    expect(registration?.phone_encrypted).not.toContain('24999998888');
    expect(registration?.document_hash_v2).toMatch(/^[0-9a-f]{64}$/);
    expect(registration?.email_hash_v2).toMatch(/^[0-9a-f]{64}$/);
    expect(registration?.phone_hash_v2).toMatch(/^[0-9a-f]{64}$/);

    const [history, token, outbox, quota] = await Promise.all([
      env.DB.prepare('SELECT from_status, to_status FROM pre_registration_status_histories WHERE pre_registration_id = ?1').bind(registration!.id).first<{ from_status: string | null; to_status: string }>(),
      env.DB.prepare('SELECT token_hash, is_active, used_at FROM email_confirmation_tokens WHERE pre_registration_id = ?1').bind(registration!.id).first<{ token_hash: string; is_active: number; used_at: string | null }>(),
      env.DB.prepare('SELECT status, attempts, email_encrypted, confirmation_token_encrypted FROM email_outbox_messages WHERE pre_registration_id = ?1').bind(registration!.id).first<{ status: string; attempts: number; email_encrypted: string; confirmation_token_encrypted: string }>(),
      env.DB.prepare('SELECT COUNT(*) AS count FROM resend_daily_quotas').first<{ count: number }>(),
    ]);
    expect(history).toEqual({ from_status: null, to_status: 'pending_email_confirmation' });
    expect(token).toMatchObject({ is_active: 1, used_at: null });
    expect(token?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(outbox).toMatchObject({ status: 'pending', attempts: 0 });
    expect(outbox?.email_encrypted).toMatch(/^v2\./);
    expect(outbox?.confirmation_token_encrypted).toMatch(/^v2\./);
    expect(quota?.count).toBe(0);

    const adminEnv = { ...safeEnv, STAGING_AUTH_ENABLED: 'true', STAGING_AUTH_USERNAME: 'rotta-hml', STAGING_AUTH_PASSWORD: 'admin-test-password', ADMIN_AUTH_MODE: 'staging_basic' };
    const authorization = `Basic ${btoa('rotta-hml:admin-test-password')}`;
    const listResponse = await handleAdminList(new Request(`${origin}/api/admin/pre-registrations`, { headers: { Authorization: authorization } }), adminEnv);
    const listPayload = await listResponse.json() as { data: Array<Record<string, unknown>>; pagination: { total: number } };
    expect(listResponse.status).toBe(200);
    expect(listPayload.pagination.total).toBe(1);
    expect(listPayload.data[0]).toMatchObject({ business_name: 'Café do Vale', city: 'Vassouras', state: 'RJ', status: 'pending_email_confirmation' });
    expect(JSON.stringify(listPayload)).not.toContain('contato@example.test');

    const detailResponse = await handleAdminDetail(new Request(`${origin}/api/admin/pre-registrations/${registration!.id}`, { headers: { Authorization: authorization } }), adminEnv, registration!.id);
    expect(detailResponse.status).toBe(200);
    expect(await detailResponse.json()).toMatchObject({ data: {
      business_name: 'Café do Vale', responsible_name: 'Maria de Teste', email: 'contato@example.test',
      phone: '24999998888', city: 'Vassouras', state: 'RJ',
    } });
  });

  it('binds an idempotency key to the exact payload', async () => {
    const key = crypto.randomUUID();
    const first = await testHandlers.handleCreate(createRequest(payload(), key), env, context().execution, async () => true);
    const replay = await testHandlers.handleCreate(createRequest(payload(), key), env, context().execution, async () => true);
    const changed = await testHandlers.handleCreate(createRequest({ ...payload(), business_name: 'Outro nome' }, key), env, context().execution, async () => true);
    expect([first.status, replay.status, changed.status]).toEqual([202, 202, 409]);
    expect((await env.DB.prepare('SELECT COUNT(*) AS count FROM pre_registrations').first<{ count: number }>())?.count).toBe(1);
  });

  it('deduplicates concurrent submissions with distinct idempotency keys', async () => {
    const [first, second] = await Promise.all([
      testHandlers.handleCreate(createRequest(payload(), crypto.randomUUID(), '192.0.2.11'), env, context().execution, async () => true),
      testHandlers.handleCreate(createRequest(payload(), crypto.randomUUID(), '192.0.2.12'), env, context().execution, async () => true),
    ]);
    expect(first.status).toBe(202);
    expect(second.status).toBe(202);
    expect((await env.DB.prepare('SELECT COUNT(*) AS count FROM pre_registrations').first<{ count: number }>())?.count).toBe(1);
  }, 15_000);

  it('fails Turnstile closed without creating partial records', async () => {
    const response = await testHandlers.handleCreate(createRequest(payload()), env, context().execution, async () => false);
    expect(response.status).toBe(422);
    expect((await env.DB.prepare('SELECT COUNT(*) AS count FROM pre_registrations').first<{ count: number }>())?.count).toBe(0);
  });

  it('blocks untrusted origins and a draft-only privacy state before persistence', async () => {
    const hostile = createRequest(payload());
    hostile.headers.set('Origin', 'https://attacker.invalid');
    hostile.headers.set('Sec-Fetch-Site', 'cross-site');
    expect((await testHandlers.handleCreate(hostile, env, context().execution, async () => true)).status).toBe(403);
    await env.DB.prepare("DELETE FROM privacy_notices WHERE id = 'test-notice'").run();
    expect((await testHandlers.handleCreate(createRequest(payload()), env, context().execution, async () => true)).status).toBe(503);
    expect((await env.DB.prepare('SELECT COUNT(*) AS count FROM pre_registrations').first<{ count: number }>())?.count).toBe(0);
  });

  it('rolls back the whole batch and returns 503 on a real D1 failure', async () => {
    await env.DB.prepare("CREATE TRIGGER force_registration_failure BEFORE INSERT ON pre_registrations BEGIN SELECT RAISE(ABORT, 'forced'); END").run();
    try {
      const response = await testHandlers.handleCreate(createRequest(payload()), env, context().execution, async () => true);
      expect(response.status).toBe(503);
      const counts = await env.DB.batch([
        env.DB.prepare('SELECT COUNT(*) AS count FROM pre_registrations'),
        env.DB.prepare('SELECT COUNT(*) AS count FROM email_confirmation_tokens'),
        env.DB.prepare('SELECT COUNT(*) AS count FROM idempotency_keys'),
      ]);
      expect(counts.map((result) => (result.results[0] as { count: number }).count)).toEqual([0, 0, 0]);
    } finally {
      await env.DB.prepare('DROP TRIGGER force_registration_failure').run();
    }
  });

  it('confirms a valid token once and rejects reuse and expiry', async () => {
    await testHandlers.handleCreate(createRequest(payload()), env, context().execution, async () => true);
    const outbox = await env.DB.prepare('SELECT id, confirmation_token_encrypted FROM email_outbox_messages').first<{ id: string; confirmation_token_encrypted: string }>();
    const token = await decryptString(outbox!.confirmation_token_encrypted, encryptionKey, `outbox:${outbox!.id}:confirmation-token`);
    expect((await testHandlers.handleConfirm(token, env)).status).toBe(200);
    expect((await testHandlers.handleConfirm(token, env)).status).toBe(410);
    expect((await env.DB.prepare('SELECT status FROM pre_registrations').first<{ status: string }>())?.status).toBe('under_review');

    await testHandlers.handleCreate(createRequest(payload('-2'), crypto.randomUUID(), '192.0.2.13'), env, context().execution, async () => true);
    const expired = await env.DB.prepare("SELECT o.id, o.confirmation_token_encrypted, t.id AS token_id FROM email_outbox_messages o JOIN email_confirmation_tokens t ON t.id = o.email_confirmation_token_id WHERE o.business_name LIKE '%-2'").first<{ id: string; confirmation_token_encrypted: string; token_id: string }>();
    await env.DB.prepare("UPDATE email_confirmation_tokens SET expires_at = datetime(CURRENT_TIMESTAMP, '-1 minute') WHERE id = ?1").bind(expired!.token_id).run();
    const expiredToken = await decryptString(expired!.confirmation_token_encrypted, encryptionKey, `outbox:${expired!.id}:confirmation-token`);
    expect((await testHandlers.handleConfirm(expiredToken, env)).status).toBe(410);
  });

  it('resends neutrally while rotating to exactly one active confirmation token', async () => {
    await testHandlers.handleCreate(createRequest(payload()), env, context().execution, async () => true);
    const response = await testHandlers.handleResend(resendRequest({
      applicant_type: 'company', document: '11.222.333/0001-81', email: 'contato@example.test', 'cf-turnstile-response': 'mock-token',
    }), env, context().execution, async () => true);
    expect(response.status).toBe(202);
    expect((await env.DB.prepare('SELECT COUNT(*) AS count FROM email_confirmation_tokens').first<{ count: number }>())?.count).toBe(2);
    expect((await env.DB.prepare('SELECT COUNT(*) AS count FROM email_confirmation_tokens WHERE is_active = 1').first<{ count: number }>())?.count).toBe(1);
    expect((await env.DB.prepare('SELECT COUNT(*) AS count FROM email_outbox_messages').first<{ count: number }>())?.count).toBe(2);
  });

  it('retries temporary Resend failures, prevents concurrent sends and enforces the daily cap', async () => {
    await testHandlers.handleCreate(createRequest(payload()), env, context().execution, async () => true);
    const outbox = await env.DB.prepare('SELECT id FROM email_outbox_messages').first<{ id: string }>();
    const mailEnv = { ...env, EMAIL_DELIVERY_ENABLED: 'true', RESEND_API_KEY: 'test-only', RESEND_FROM: 'ROTTA <test@example.test>', RESEND_DAILY_LIMIT: '2' };
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response('temporary', { status: 503 })).mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await deliverOutboxMessage(mailEnv, outbox!.id);
    expect((await env.DB.prepare('SELECT status, attempts, last_error_code FROM email_outbox_messages WHERE id = ?1').bind(outbox!.id).first<{ status: string; attempts: number; last_error_code: string }>())).toMatchObject({ status: 'pending', attempts: 1, last_error_code: 'resend_http_503' });
    await env.DB.prepare('UPDATE email_outbox_messages SET available_at = CURRENT_TIMESTAMP WHERE id = ?1').bind(outbox!.id).run();
    await Promise.all([deliverOutboxMessage(mailEnv, outbox!.id), deliverOutboxMessage(mailEnv, outbox!.id)]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((await env.DB.prepare('SELECT status, attempts FROM email_outbox_messages WHERE id = ?1').bind(outbox!.id).first<{ status: string; attempts: number }>())).toMatchObject({ status: 'sent', attempts: 2 });
    expect((await env.DB.prepare('SELECT reserved_count FROM resend_daily_quotas').first<{ reserved_count: number }>())?.reserved_count).toBe(2);
    await testHandlers.handleCreate(createRequest(payload('-2'), crypto.randomUUID(), '192.0.2.14'), env, context().execution, async () => true);
    const capped = await env.DB.prepare("SELECT id FROM email_outbox_messages WHERE business_name LIKE '%-2'").first<{ id: string }>();
    await deliverOutboxMessage(mailEnv, capped!.id);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((await env.DB.prepare('SELECT status FROM email_outbox_messages WHERE id = ?1').bind(capped!.id).first<{ status: string }>())?.status).toBe('pending');
  });
});
