import { describe, expect, it, vi } from 'vitest';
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
const base64Url = (value: Uint8Array | string): string => {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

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

  it('fails the admin API closed before touching D1 when authorization is unavailable', async () => {
    const response = await worker.fetch(new Request('https://preview.example.test/api/admin/pre-registrations'), closedEnv, context);
    expect(response.status).toBe(503);
    const page = await worker.fetch(new Request('https://preview.example.test/admin'), closedEnv, context);
    expect(page.status).toBe(503);
  });

  it('rejects forged Access headers on direct workers.dev and preview URLs', async () => {
    const accessEnv = { ...closedEnv, ADMIN_AUTH_MODE: 'access', ADMIN_ACCESS_TEAM_DOMAIN: 'rotta.cloudflareaccess.com', ADMIN_ACCESS_AUD: 'test-audience' };
    for (const hostname of ['rotta.example.workers.dev', 'preview-rotta.example.workers.dev']) {
      const response = await worker.fetch(new Request(`https://${hostname}/api/admin/pre-registrations`, { headers: { 'Cf-Access-Jwt-Assertion': 'forged.token.value' } }), accessEnv, context);
      expect(response.status).toBe(403);
      const page = await worker.fetch(new Request(`https://${hostname}/admin`, { headers: { 'Cf-Access-Jwt-Assertion': 'forged.token.value' } }), accessEnv, context);
      expect(page.status).toBe(403);
    }
  });

  it('accepts only a cryptographically valid Access JWT with the configured audience', async () => {
    const keys = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey) as JsonWebKey & { kid?: string; alg?: string; use?: string };
    jwk.kid = 'local-test-key'; jwk.alg = 'RS256'; jwk.use = 'sig';
    const header = base64Url(JSON.stringify({ alg: 'RS256', kid: jwk.kid }));
    const payload = base64Url(JSON.stringify({ aud: ['test-audience'], iss: 'https://local-test.cloudflareaccess.com', exp: Math.floor(Date.now() / 1000) + 300, email: 'admin@example.test' }));
    const signed = `${header}.${payload}`;
    const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keys.privateKey, new TextEncoder().encode(signed)));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ keys: [jwk] }), { headers: { 'Content-Type': 'application/json' } })));
    try {
      const accessEnv = {
        ...closedEnv, ADMIN_AUTH_MODE: 'access', ADMIN_ACCESS_TEAM_DOMAIN: 'local-test.cloudflareaccess.com', ADMIN_ACCESS_AUD: 'test-audience',
        DB: {
          prepare: () => ({ bind: () => ({}) }),
          batch: () => Promise.resolve([{ results: [{ total: 0 }] }, { results: [] }]),
        } as unknown as D1Database,
      };
      const response = await worker.fetch(new Request('https://direct.example.workers.dev/api/admin/pre-registrations', {
        headers: { 'Cf-Access-Jwt-Assertion': `${signed}.${base64Url(signature)}` },
      }), accessEnv, context);
      expect(response.status).toBe(200);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rejects an otherwise valid Access JWT without an authorized identity claim', async () => {
    const keys = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey) as JsonWebKey & { kid?: string; alg?: string; use?: string };
    jwk.kid = 'identity-test-key'; jwk.alg = 'RS256'; jwk.use = 'sig';
    const header = base64Url(JSON.stringify({ alg: 'RS256', kid: jwk.kid }));
    const payload = base64Url(JSON.stringify({ aud: ['test-audience'], iss: 'https://identity-test.cloudflareaccess.com', exp: Math.floor(Date.now() / 1000) + 300 }));
    const signed = `${header}.${payload}`;
    const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keys.privateKey, new TextEncoder().encode(signed)));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ keys: [jwk] }), { headers: { 'Content-Type': 'application/json' } })));
    try {
      const response = await worker.fetch(new Request('https://direct.example.workers.dev/api/admin/pre-registrations', {
        headers: { 'Cf-Access-Jwt-Assertion': `${signed}.${base64Url(signature)}` },
      }), { ...closedEnv, ADMIN_AUTH_MODE: 'access', ADMIN_ACCESS_TEAM_DOMAIN: 'identity-test.cloudflareaccess.com', ADMIN_ACCESS_AUD: 'test-audience' }, context);
      expect(response.status).toBe(403);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('protects admin listing with the staging backend credential on every hostname', async () => {
    let batchCalls = 0;
    const protectedEnv = {
      ...closedEnv,
      STAGING_AUTH_ENABLED: 'true', STAGING_AUTH_USERNAME: 'rotta-hml', STAGING_AUTH_PASSWORD: 'test-password', ADMIN_AUTH_MODE: 'staging_basic',
      DB: {
        prepare: () => ({ bind: () => ({}) }),
        batch: () => { batchCalls += 1; return Promise.resolve([{ results: [{ total: 0 }] }, { results: [] }]); },
      } as unknown as D1Database,
    };
    const denied = await worker.fetch(new Request('https://direct.example.workers.dev/api/admin/pre-registrations'), protectedEnv, context);
    expect(denied.status).toBe(401);
    expect(batchCalls).toBe(0);
    const accepted = await worker.fetch(new Request('https://direct.example.workers.dev/api/admin/pre-registrations', {
      headers: { Authorization: `Basic ${btoa('rotta-hml:test-password')}` },
    }), protectedEnv, context);
    expect(accepted.status).toBe(200);
    expect(batchCalls).toBe(1);
  });

  it('keeps the CEP proxy closed when its independent feature flag is disabled', async () => {
    const response = await worker.fetch(new Request('https://example.test/api/cep?postal_code=27700000'), closedEnv, context);
    expect(response.status).toBe(503);
  });

  it('allows same-origin CEP GET without Origin while collection remains closed', async () => {
    const cepEnv = {
      ...closedEnv, APP_ORIGIN: 'https://example.test', CEP_LOOKUP_ENABLED: 'true', DATA_HMAC_PEPPER: 'test-pepper-with-at-least-thirty-two-characters',
      DB: { prepare: () => ({ bind: () => ({ first: () => Promise.resolve({ request_count: 1 }) }) }) } as unknown as D1Database,
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ logradouro: 'Rua de Teste', bairro: 'Centro', localidade: 'Vassouras', uf: 'RJ' }), { headers: { 'Content-Type': 'application/json' } })));
    try {
      const response = await testHandlers.handleCep(new Request('https://example.test/api/cep?postal_code=27700000', {
        headers: { 'Sec-Fetch-Site': 'same-origin', Referer: 'https://example.test/' },
      }), cepEnv);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ data: { postal_code: '27700000', city: 'Vassouras', state: 'RJ' } });
    } finally { vi.unstubAllGlobals(); }
  });

  it('falls back to BrasilAPI after ViaCEP HTTP 523 and normalizes the response', async () => {
    const cepEnv = {
      ...closedEnv, APP_ORIGIN: 'https://example.test', CEP_LOOKUP_ENABLED: 'true', DATA_HMAC_PEPPER: 'test-pepper-with-at-least-thirty-two-characters',
      DB: { prepare: () => ({ bind: () => ({ first: () => Promise.resolve({ request_count: 1 }) }) }) } as unknown as D1Database,
    };
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const provider = vi.fn()
      .mockResolvedValueOnce(new Response('', { status: 523 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ cep: '01001-000', street: 'Praça da Sé', neighborhood: 'Sé', city: 'São Paulo', state: 'SP' }), { headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', provider);
    try {
      const response = await testHandlers.handleCep(new Request('https://example.test/api/cep?postal_code=01001000', { headers: { 'Sec-Fetch-Site': 'same-origin' } }), cepEnv);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ data: { postal_code: '01001000', street: 'Praça da Sé', neighborhood: 'Sé', city: 'São Paulo', state: 'SP' } });
      expect(provider).toHaveBeenCalledTimes(2);
      expect(String(provider.mock.calls[0]?.[0])).toContain('viacep.com.br');
      expect(String(provider.mock.calls[1]?.[0])).toContain('brasilapi.com.br/api/cep/v1/01001000');
      const diagnostics = warning.mock.calls.flat().join(' ');
      expect(diagnostics).toContain('"provider":"viacep"');
      expect(diagnostics).toContain('"provider_status":523');
      expect(diagnostics).toContain('"reason":"fallback_succeeded"');
      expect(diagnostics).not.toContain('01001000');
    } finally { warning.mockRestore(); vi.unstubAllGlobals(); }
  });

  it('falls back to BrasilAPI after a ViaCEP timeout', async () => {
    const cepEnv = {
      ...closedEnv, APP_ORIGIN: 'https://example.test', CEP_LOOKUP_ENABLED: 'true', DATA_HMAC_PEPPER: 'test-pepper-with-at-least-thirty-two-characters',
      DB: { prepare: () => ({ bind: () => ({ first: () => Promise.resolve({ request_count: 1 }) }) }) } as unknown as D1Database,
    };
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const provider = vi.fn()
      .mockRejectedValueOnce(new DOMException('Timeout', 'TimeoutError'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ cep: '20040002', street: 'Avenida Rio Branco', neighborhood: 'Centro', city: 'Rio de Janeiro', state: 'RJ' }), { headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', provider);
    try {
      const response = await testHandlers.handleCep(new Request('https://example.test/api/cep?postal_code=20040002', { headers: { 'Sec-Fetch-Site': 'same-origin' } }), cepEnv);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ data: { city: 'Rio de Janeiro', state: 'RJ' } });
      expect(provider).toHaveBeenCalledTimes(2);
      const diagnostics = warning.mock.calls.flat().join(' ');
      expect(diagnostics).toContain('"reason":"timeout"');
      expect(diagnostics).toContain('"provider":"viacep"');
      expect(diagnostics).toContain('"provider":"brasilapi"');
      expect(diagnostics).not.toContain('20040002');
    } finally { warning.mockRestore(); vi.unstubAllGlobals(); }
  });

  it('falls back to BrasilAPI after invalid ViaCEP JSON', async () => {
    const cepEnv = {
      ...closedEnv, APP_ORIGIN: 'https://example.test', CEP_LOOKUP_ENABLED: 'true', DATA_HMAC_PEPPER: 'test-pepper-with-at-least-thirty-two-characters',
      DB: { prepare: () => ({ bind: () => ({ first: () => Promise.resolve({ request_count: 1 }) }) }) } as unknown as D1Database,
    };
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const provider = vi.fn()
      .mockResolvedValueOnce(new Response('{not-json', { headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ cep: '26900000', street: '', neighborhood: '', city: 'Miguel Pereira', state: 'RJ' }), { headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', provider);
    try {
      const response = await testHandlers.handleCep(new Request('https://example.test/api/cep?postal_code=26900000', { headers: { 'Sec-Fetch-Site': 'same-origin' } }), cepEnv);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ data: { postal_code: '26900000', street: '', neighborhood: '', city: 'Miguel Pereira', state: 'RJ' } });
      expect(provider).toHaveBeenCalledTimes(2);
      expect(warning.mock.calls.flat().join(' ')).toContain('"reason":"provider_invalid_json"');
    } finally { warning.mockRestore(); vi.unstubAllGlobals(); }
  });

  it('rejects cross-site CEP calls before D1 and handles provider timeout', async () => {
    const base = { ...closedEnv, APP_ORIGIN: 'https://example.test', CEP_LOOKUP_ENABLED: 'true', DATA_HMAC_PEPPER: 'test-pepper-with-at-least-thirty-two-characters' };
    const crossSite = await testHandlers.handleCep(new Request('https://example.test/api/cep?postal_code=27700000', {
      headers: { Origin: 'https://attacker.invalid', 'Sec-Fetch-Site': 'cross-site' },
    }), base);
    expect(crossSite.status).toBe(403);

    const timeoutEnv = { ...base, DB: { prepare: () => ({ bind: () => ({ first: () => Promise.resolve({ request_count: 1 }) }) }) } as unknown as D1Database };
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new DOMException('Timeout', 'TimeoutError')));
    try {
      const timedOut = await testHandlers.handleCep(new Request('https://example.test/api/cep?postal_code=27700000', {
        headers: { 'Sec-Fetch-Site': 'same-origin' },
      }), timeoutEnv);
      expect(timedOut.status).toBe(503);
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('"reason":"timeout"'));
      expect(warning.mock.calls.flat().join(' ')).not.toContain('27700000');
    } finally { warning.mockRestore(); vi.unstubAllGlobals(); }
  });

  it.each([
    { label: 'boolean', providerError: true },
    { label: 'string', providerError: 'true' },
  ])('returns a manual-entry response for a nonexistent CEP with $label erro', async ({ providerError }) => {
    const cepEnv = {
      ...closedEnv, APP_ORIGIN: 'https://example.test', CEP_LOOKUP_ENABLED: 'true', DATA_HMAC_PEPPER: 'test-pepper-with-at-least-thirty-two-characters',
      DB: { prepare: () => ({ bind: () => ({ first: () => Promise.resolve({ request_count: 1 }) }) }) } as unknown as D1Database,
    };
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const provider = vi.fn().mockResolvedValue(new Response(JSON.stringify({ erro: providerError }), { headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', provider);
    try {
      const response = await testHandlers.handleCep(new Request('https://example.test/api/cep?postal_code=00000000', { headers: { 'Sec-Fetch-Site': 'same-origin' } }), cepEnv);
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ message: expect.stringContaining('manualmente') });
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('"reason":"not_found"'));
      expect(provider).toHaveBeenCalledTimes(1);
    } finally { warning.mockRestore(); vi.unstubAllGlobals(); }
  });

  it('returns 404 when BrasilAPI confirms not found after a technical primary failure', async () => {
    const cepEnv = {
      ...closedEnv, APP_ORIGIN: 'https://example.test', CEP_LOOKUP_ENABLED: 'true', DATA_HMAC_PEPPER: 'test-pepper-with-at-least-thirty-two-characters',
      DB: { prepare: () => ({ bind: () => ({ first: () => Promise.resolve({ request_count: 1 }) }) }) } as unknown as D1Database,
    };
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const provider = vi.fn()
      .mockResolvedValueOnce(new Response('', { status: 523 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: 'not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', provider);
    try {
      const response = await testHandlers.handleCep(new Request('https://example.test/api/cep?postal_code=00000000', { headers: { 'Sec-Fetch-Site': 'same-origin' } }), cepEnv);
      expect(response.status).toBe(404);
      expect(provider).toHaveBeenCalledTimes(2);
      const diagnostics = warning.mock.calls.flat().join(' ');
      expect(diagnostics).toContain('"provider":"brasilapi"');
      expect(diagnostics).toContain('"reason":"not_found"');
      expect(diagnostics).toContain('"result":"not_found"');
      expect(diagnostics).not.toContain('00000000');
    } finally { warning.mockRestore(); vi.unstubAllGlobals(); }
  });

  it('distinguishes a provider network failure without exposing request data', async () => {
    const cepEnv = {
      ...closedEnv, APP_ORIGIN: 'https://example.test', CEP_LOOKUP_ENABLED: 'true', DATA_HMAC_PEPPER: 'test-pepper-with-at-least-thirty-two-characters',
      DB: { prepare: () => ({ bind: () => ({ first: () => Promise.resolve({ request_count: 1 }) }) }) } as unknown as D1Database,
    };
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('synthetic network failure')));
    try {
      const response = await testHandlers.handleCep(new Request('https://example.test/api/cep?postal_code=26900000', { headers: { 'Sec-Fetch-Site': 'same-origin' } }), cepEnv);
      expect(response.status).toBe(503);
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('"reason":"provider_network"'));
      expect(warning.mock.calls.flat().join(' ')).not.toContain('26900000');
    } finally { warning.mockRestore(); vi.unstubAllGlobals(); }
  });

  it('returns 503 with safe final diagnostics when both providers are unavailable', async () => {
    const cepEnv = {
      ...closedEnv, APP_ORIGIN: 'https://example.test', CEP_LOOKUP_ENABLED: 'true', DATA_HMAC_PEPPER: 'test-pepper-with-at-least-thirty-two-characters',
      DB: { prepare: () => ({ bind: () => ({ first: () => Promise.resolve({ request_count: 1 }) }) }) } as unknown as D1Database,
    };
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const provider = vi.fn()
      .mockResolvedValueOnce(new Response('', { status: 523 }))
      .mockResolvedValueOnce(new Response('', { status: 503 }));
    vi.stubGlobal('fetch', provider);
    try {
      const response = await testHandlers.handleCep(new Request('https://example.test/api/cep?postal_code=01001000', { headers: { 'Sec-Fetch-Site': 'same-origin' } }), cepEnv);
      expect(response.status).toBe(503);
      expect(provider).toHaveBeenCalledTimes(2);
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('"reason":"provider_http"'));
      const diagnostics = warning.mock.calls.flat().join(' ');
      expect(diagnostics).toContain('"provider_status":523');
      expect(diagnostics).toContain('"provider_status":503');
      expect(diagnostics).toContain('"reason":"lookup_unavailable"');
      expect(diagnostics).toContain('"result":"unavailable"');
      expect(diagnostics).not.toContain('01001000');
    } finally { warning.mockRestore(); vi.unstubAllGlobals(); }
  });

  it('distinguishes an invalid provider response', async () => {
    const cepEnv = {
      ...closedEnv, APP_ORIGIN: 'https://example.test', CEP_LOOKUP_ENABLED: 'true', DATA_HMAC_PEPPER: 'test-pepper-with-at-least-thirty-two-characters',
      DB: { prepare: () => ({ bind: () => ({ first: () => Promise.resolve({ request_count: 1 }) }) }) } as unknown as D1Database,
    };
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ localidade: '', uf: 'RJ' }), { headers: { 'Content-Type': 'application/json' } })));
    try {
      const response = await testHandlers.handleCep(new Request('https://example.test/api/cep?postal_code=22041001', { headers: { 'Sec-Fetch-Site': 'same-origin' } }), cepEnv);
      expect(response.status).toBe(503);
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('"reason":"provider_invalid_response"'));
    } finally { warning.mockRestore(); vi.unstubAllGlobals(); }
  });

  it('distinguishes malformed provider JSON', async () => {
    const cepEnv = {
      ...closedEnv, APP_ORIGIN: 'https://example.test', CEP_LOOKUP_ENABLED: 'true', DATA_HMAC_PEPPER: 'test-pepper-with-at-least-thirty-two-characters',
      DB: { prepare: () => ({ bind: () => ({ first: () => Promise.resolve({ request_count: 1 }) }) }) } as unknown as D1Database,
    };
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{not-json', { headers: { 'Content-Type': 'application/json' } })));
    try {
      const response = await testHandlers.handleCep(new Request('https://example.test/api/cep?postal_code=22041001', { headers: { 'Sec-Fetch-Site': 'same-origin' } }), cepEnv);
      expect(response.status).toBe(503);
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('"reason":"provider_invalid_json"'));
    } finally { warning.mockRestore(); vi.unstubAllGlobals(); }
  });

  it('coalesces simultaneous requests for the same CEP', async () => {
    const cepEnv = {
      ...closedEnv, APP_ORIGIN: 'https://example.test', CEP_LOOKUP_ENABLED: 'true', DATA_HMAC_PEPPER: 'test-pepper-with-at-least-thirty-two-characters',
      DB: { prepare: () => ({ bind: () => ({ first: () => Promise.resolve({ request_count: 1 }) }) }) } as unknown as D1Database,
    };
    let releaseFallback: ((response: Response) => void) | undefined;
    const provider = vi.fn()
      .mockResolvedValueOnce(new Response('', { status: 523 }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { releaseFallback = resolve; }));
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', provider);
    try {
      const request = (): Request => new Request('https://example.test/api/cep?postal_code=20040002', { headers: { 'Sec-Fetch-Site': 'same-origin' } });
      const first = testHandlers.handleCep(request(), cepEnv);
      const second = testHandlers.handleCep(request(), cepEnv);
      await vi.waitFor(() => expect(provider).toHaveBeenCalledTimes(2));
      releaseFallback?.(new Response(JSON.stringify({ cep: '20040002', street: 'Avenida Rio Branco', neighborhood: 'Centro', city: 'Rio de Janeiro', state: 'RJ' }), { headers: { 'Content-Type': 'application/json' } }));
      expect((await first).status).toBe(200);
      expect((await second).status).toBe(200);
      expect(provider).toHaveBeenCalledTimes(2);
      expect(warning.mock.calls.flat().join(' ')).toContain('"reason":"fallback_succeeded"');
    } finally { warning.mockRestore(); vi.unstubAllGlobals(); }
  });

  it('serves repeated valid CEPs from the temporary cache', async () => {
    const cepEnv = {
      ...closedEnv, APP_ORIGIN: 'https://example.test', CEP_LOOKUP_ENABLED: 'true', DATA_HMAC_PEPPER: 'test-pepper-with-at-least-thirty-two-characters',
      DB: { prepare: () => ({ bind: () => ({ first: () => Promise.resolve({ request_count: 1 }) }) }) } as unknown as D1Database,
    };
    const entries = new Map<string, Response>();
    vi.stubGlobal('caches', { default: {
      match: (request: Request) => Promise.resolve(entries.get(request.url)?.clone()),
      put: (request: Request, response: Response) => { entries.set(request.url, response.clone()); return Promise.resolve(); },
    } });
    const provider = vi.fn().mockResolvedValue(new Response(JSON.stringify({ logradouro: 'Praça da Sé', bairro: 'Sé', localidade: 'São Paulo', uf: 'SP' }), { headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', provider);
    try {
      const request = (): Request => new Request('https://example.test/api/cep?postal_code=01001000', { headers: { 'Sec-Fetch-Site': 'same-origin' } });
      expect((await testHandlers.handleCep(request(), cepEnv)).status).toBe(200);
      expect((await testHandlers.handleCep(request(), cepEnv)).status).toBe(200);
      expect(provider).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });

  it('falls back to the provider when the cache is unavailable', async () => {
    const cepEnv = {
      ...closedEnv, APP_ORIGIN: 'https://example.test', CEP_LOOKUP_ENABLED: 'true', DATA_HMAC_PEPPER: 'test-pepper-with-at-least-thirty-two-characters',
      DB: { prepare: () => ({ bind: () => ({ first: () => Promise.resolve({ request_count: 1 }) }) }) } as unknown as D1Database,
    };
    vi.stubGlobal('caches', { default: {
      match: () => Promise.reject(new Error('synthetic cache failure')),
      put: () => Promise.resolve(),
    } });
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const provider = vi.fn().mockResolvedValue(new Response(JSON.stringify({ logradouro: 'Rua de Teste', bairro: 'Centro', localidade: 'Paracambi', uf: 'RJ' }), { headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', provider);
    try {
      const response = await testHandlers.handleCep(new Request('https://example.test/api/cep?postal_code=26900000', { headers: { 'Sec-Fetch-Site': 'same-origin' } }), cepEnv);
      expect(response.status).toBe(200);
      expect(provider).toHaveBeenCalledTimes(1);
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('"reason":"cache_read"'));
      expect(warning.mock.calls.flat().join(' ')).not.toContain('26900000');
    } finally { warning.mockRestore(); vi.unstubAllGlobals(); }
  });

  it('returns a clear rate-limit response before consulting the provider', async () => {
    const cepEnv = {
      ...closedEnv, APP_ORIGIN: 'https://example.test', CEP_LOOKUP_ENABLED: 'true', DATA_HMAC_PEPPER: 'test-pepper-with-at-least-thirty-two-characters',
      DB: { prepare: () => ({ bind: () => ({ first: () => Promise.resolve({ request_count: 21 }) }) }) } as unknown as D1Database,
    };
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const provider = vi.fn();
    vi.stubGlobal('fetch', provider);
    try {
      const response = await testHandlers.handleCep(new Request('https://example.test/api/cep?postal_code=01001000', { headers: { 'Sec-Fetch-Site': 'same-origin' } }), cepEnv);
      expect(response.status).toBe(429);
      expect(response.headers.get('Retry-After')).toBe('60');
      expect(provider).not.toHaveBeenCalled();
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('"reason":"rate_limited"'));
      expect(warning.mock.calls.flat().join(' ')).not.toContain('01001000');
    } finally { warning.mockRestore(); vi.unstubAllGlobals(); }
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

  it('does not inspect or deliver the outbox when external email is explicitly disabled', async () => {
    await expect(dispatchPendingOutbox({
      ...closedEnv,
      COLLECTION_ENABLED: 'true',
      EMAIL_DELIVERY_ENABLED: 'false',
      RESEND_API_KEY: 'credential-present-but-disabled',
      RESEND_FROM: 'ROTTA <controlled@example.test>',
    })).resolves.toBeUndefined();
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
