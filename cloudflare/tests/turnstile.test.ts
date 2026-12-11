import { afterEach, describe, expect, it, vi } from 'vitest';
import { verifyTurnstile } from '../src/worker/turnstile';
import type { Env } from '../src/worker/types';

const env = {
  TURNSTILE_SECRET_KEY: 'test-secret', TURNSTILE_EXPECTED_HOSTNAME: 'example.test', TURNSTILE_EXPECTED_ACTION: 'pre_registration',
} as Env;
const request = new Request('https://example.test/api/pre-registrations', { headers: { 'CF-Connecting-IP': '192.0.2.1' } });
const result = (overrides: Record<string, unknown> = {}): Response => Response.json({
  success: true, hostname: 'example.test', action: 'pre_registration', challenge_ts: new Date().toISOString(), ...overrides,
});

afterEach(() => vi.unstubAllGlobals());

describe('Turnstile backend verification', () => {
  it('accepts only a fresh matching backend result', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(result()));
    expect(await verifyTurnstile('opaque-token', request, env)).toBe(true);
  });

  it.each([
    ['provider rejection', { success: false }],
    ['hostname mismatch', { hostname: 'attacker.invalid' }],
    ['action mismatch', { action: 'other' }],
    ['expired challenge', { challenge_ts: new Date(Date.now() - 301_000).toISOString() }],
  ])('fails closed for %s', async (_label, overrides) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(result(overrides)));
    expect(await verifyTurnstile('opaque-token', request, env)).toBe(false);
  });

  it('fails closed on network errors and oversized tokens', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);
    expect(await verifyTurnstile('opaque-token', request, env)).toBe(false);
    expect(await verifyTurnstile('x'.repeat(2049), request, env)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
