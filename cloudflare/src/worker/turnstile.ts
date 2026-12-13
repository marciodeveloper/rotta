import type { Env, TurnstileResult } from './types';

export const verifyTurnstile = async (token: string, request: Request, env: Env): Promise<boolean> => {
  if (!env.TURNSTILE_SECRET_KEY || !token || token.length > 2048) return false;
  const form = new FormData();
  form.set('secret', env.TURNSTILE_SECRET_KEY);
  form.set('response', token);
  form.set('idempotency_key', crypto.randomUUID());
  const remoteIp = request.headers.get('CF-Connecting-IP');
  if (remoteIp) form.set('remoteip', remoteIp);

  let response: Response;
  try {
    response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form, signal: AbortSignal.timeout(5_000) });
  } catch {
    return false;
  }
  if (!response.ok) return false;
  let result: TurnstileResult;
  try { result = await response.json<TurnstileResult>(); }
  catch { return false; }
  const challengedAt = result.challenge_ts ? Date.parse(result.challenge_ts) : Number.NaN;
  const age = Date.now() - challengedAt;

  return result.success === true
    && result.hostname === env.TURNSTILE_EXPECTED_HOSTNAME
    && result.action === env.TURNSTILE_EXPECTED_ACTION
    && Number.isFinite(challengedAt)
    && age >= -30_000
    && age <= 300_000;
};
