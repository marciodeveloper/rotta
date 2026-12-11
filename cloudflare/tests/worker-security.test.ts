import { describe, expect, it } from 'vitest';
import worker, { testHandlers } from '../src/worker';
import { dispatchPendingOutbox } from '../src/worker/email';
import type { Env } from '../src/worker/types';

const closedEnv = {
  COLLECTION_ENABLED: 'false', APP_ORIGIN: 'http://localhost:8787', TURNSTILE_SITE_KEY: '', TURNSTILE_SECRET_KEY: '',
  TURNSTILE_EXPECTED_ACTION: 'pre_registration', TURNSTILE_EXPECTED_HOSTNAME: 'localhost', DATA_HMAC_PEPPER: '',
  DATA_HMAC_KEY_VERSION: 'legacy-v2', DATA_ENCRYPTION_KEY: '', DATA_ENCRYPTION_KEY_VERSION: 'cloudflare-v1',
  CONFIRMATION_TTL_MINUTES: '60', RESEND_API_KEY: '', RESEND_DAILY_LIMIT: '90', RESEND_FROM: '',
  DB: new Proxy({}, { get: () => { throw new Error('D1 must not be touched while collection is disabled.'); } }) as D1Database,
  ASSETS: { fetch: () => Promise.resolve(new Response('asset')) } as unknown as Fetcher,
} satisfies Env;

const context = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;

describe('public collection gate', () => {
  it('fails before parsing or persisting a request body', async () => {
    const request = new Request('https://example.test/api/pre-registrations', { method: 'POST', body: '{contains-personal-data-but-is-not-json' });
    const response = await worker.fetch(request, closedEnv, context);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ message: 'Coleta temporariamente indisponível.' });
  });

  it('returns browser hardening headers even on failures', async () => {
    const request = new Request('https://example.test/api/pre-registrations', { method: 'POST' });
    const response = await worker.fetch(request, closedEnv, context);
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('X-Frame-Options')).toBe('DENY');
    expect(response.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
  });

  it('protects every staging route before assets or D1 and accepts only the configured credential', async () => {
    const protectedEnv = { ...closedEnv, STAGING_AUTH_ENABLED: 'true', STAGING_AUTH_USERNAME: 'rotta-hml', STAGING_AUTH_PASSWORD: 'test-password' };
    const denied = await worker.fetch(new Request('https://staging.example.test/'), protectedEnv, context);
    expect(denied.status).toBe(401);
    expect(denied.headers.get('WWW-Authenticate')).toContain('ROTTA Homologação');
    const accepted = await worker.fetch(new Request('https://staging.example.test/', {
      headers: { Authorization: `Basic ${btoa('rotta-hml:test-password')}` },
    }), protectedEnv, context);
    expect(accepted.status).toBe(200);
    expect(await accepted.text()).toBe('asset');
  });

  it('fails closed when staging authentication is enabled without its secret', async () => {
    const response = await worker.fetch(new Request('https://staging.example.test/'), { ...closedEnv, STAGING_AUTH_ENABLED: 'true', STAGING_AUTH_USERNAME: 'rotta-hml' }, context);
    expect(response.status).toBe(503);
  });

  it('does not expose unknown API routes through the asset fallback', async () => {
    const response = await worker.fetch(new Request('https://example.test/api/private'), closedEnv, context);
    expect(response.status).toBe(404);
  });

  it('keeps the CEP proxy closed without collection approval', async () => {
    const response = await worker.fetch(new Request('https://example.test/api/cep?postal_code=27700000'), closedEnv, context);
    expect(response.status).toBe(503);
  });

  it('keeps confirmation updates closed when collection is disabled', async () => {
    const token = 'a'.repeat(43);
    const request = new Request(`http://localhost:8787/api/confirm-email/${token}`, {
      method: 'POST', headers: { Origin: 'http://localhost:8787', 'Sec-Fetch-Site': 'same-origin' },
    });
    const response = await worker.fetch(request, closedEnv, context);
    expect(response.status).toBe(503);
  });

  it('does not inspect or deliver the outbox while collection is disabled', async () => {
    await expect(dispatchPendingOutbox(closedEnv)).resolves.toBeUndefined();
  });

  it('keeps safe scheduled maintenance active while suppressing outbox delivery', async () => {
    const statements: string[] = [];
    const pending: Promise<unknown>[] = [];
    const maintenanceEnv = {
      ...closedEnv,
      DB: {
        prepare: (statement: string) => {
          statements.push(statement);
          return { run: () => Promise.resolve() };
        },
      } as unknown as D1Database,
    };
    testHandlers.runScheduled(maintenanceEnv, {
      waitUntil: (promise: Promise<unknown>) => { pending.push(promise); },
      passThroughOnException: () => undefined,
      props: {},
    } as unknown as ExecutionContext);
    await Promise.all(pending);
    expect(statements).toHaveLength(3);
    expect(statements.every((statement) => statement.startsWith('DELETE FROM'))).toBe(true);
    expect(statements.some((statement) => statement.includes('email_outbox_messages'))).toBe(false);
  });

  it('enforces the JSON size cap even without Content-Length', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode(`{"value":"${'x'.repeat(24_100)}"}`)); controller.close(); },
    });
    const response = await testHandlers.readJson(new Request('https://example.test/api/test', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: stream, duplex: 'half',
    } as RequestInit & { duplex: 'half' }));
    expect(response).toBeInstanceOf(Response);
    expect((response as Response).status).toBe(413);
  });

  it('rejects cross-site confirmation attempts before touching D1', async () => {
    const token = 'a'.repeat(43);
    const request = new Request(`https://example.test/api/confirm-email/${token}`, {
      method: 'POST',
      headers: { Origin: 'https://attacker.invalid', 'Sec-Fetch-Site': 'cross-site' },
    });
    const response = await worker.fetch(request, { ...closedEnv, APP_ORIGIN: 'https://example.test' }, context);
    expect(response.status).toBe(403);
  });
});
