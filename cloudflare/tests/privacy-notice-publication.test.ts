import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import worker from '../src/worker';
import type { Env } from '../src/worker/types';

let harness: TestHarness;
let env: Env;

beforeAll(async () => {
  harness = createTestHarness({
    workers: [{
      configPath: new URL('../wrangler.jsonc', import.meta.url),
      vars: {
        APP_ORIGIN: 'https://example.test', COLLECTION_ENABLED: 'false', CEP_LOOKUP_ENABLED: 'false',
        MEDIA_UPLOAD_ENABLED: 'false', EMAIL_DELIVERY_ENABLED: 'false', TURNSTILE_SITE_KEY: '',
        TURNSTILE_EXPECTED_ACTION: 'pre_registration', TURNSTILE_EXPECTED_HOSTNAME: 'example.test',
        CONFIRMATION_TTL_MINUTES: '60', DATA_HMAC_KEY_VERSION: 'test-v2',
        DATA_ENCRYPTION_KEY_VERSION: 'test-v2', RESEND_DAILY_LIMIT: '90', RESEND_FROM: '',
      },
      secrets: {
        TURNSTILE_SECRET_KEY: '', DATA_HMAC_PEPPER: 'test-pepper-with-at-least-thirty-two-characters',
        DATA_ENCRYPTION_KEY: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8', RESEND_API_KEY: '',
      },
    }],
  });
  await harness.listen();
  const localWorker = harness.getWorker<Env>();
  await localWorker.applyD1Migrations('DB');
  env = await localWorker.getEnv();
}, 30_000);

afterAll(async () => harness.close());

describe('publicação local do aviso privacy-2026.01', () => {
  it('preserva o rascunho, cria um único aviso vigente e mantém a coleta fechada', async () => {
    const sql = await readFile(join(dirname(fileURLToPath(import.meta.url)), '../queries/publish-privacy-notice-privacy-2026.01.sql'), 'utf8');
    const insert = sql.match(/INSERT INTO privacy_notices[\s\S]+?privacy-2026\.01'\);/)?.[0];
    expect(insert).toBeTruthy();
    await env.DB.prepare(insert!).run();

    const notices = await env.DB.prepare('SELECT version, status, is_current, retention_days, content FROM privacy_notices ORDER BY created_at').all<{
      version: string; status: string; is_current: number; retention_days: number | null; content: string;
    }>();
    expect(notices.results).toHaveLength(2);
    expect(notices.results).toEqual(expect.arrayContaining([
      expect.objectContaining({ version: 'draft-cloudflare-2026.01', status: 'draft', is_current: 0 }),
      expect.objectContaining({ version: 'privacy-2026.01', status: 'published', is_current: 1, retention_days: 180 }),
    ]));
    const published = notices.results.find((notice) => notice.version === 'privacy-2026.01');
    expect(published?.content).toContain('O upload permanece desabilitado.');
    expect(published?.content).toContain('a entrega externa de e-mails permanece desabilitada');
    expect(published?.content).not.toContain('Logotipo, capa e fotografias enviados voluntariamente');

    const response = await worker.fetch(new Request('https://example.test/api/config'), env, {
      waitUntil: () => undefined, passThroughOnException: () => undefined, props: {},
    } as unknown as ExecutionContext);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ registrationOpen: false, emailDeliveryEnabled: false, blockedReason: 'collection_disabled' });

    const enabledResponse = await worker.fetch(new Request('https://example.test/api/config'), {
      ...env,
      EMAIL_DELIVERY_ENABLED: 'true',
      RESEND_API_KEY: 'test-only',
      RESEND_FROM: 'ROTTA <controlled@example.test>',
    }, {
      waitUntil: () => undefined, passThroughOnException: () => undefined, props: {},
    } as unknown as ExecutionContext);
    expect(await enabledResponse.json()).toMatchObject({ emailDeliveryEnabled: true });
  });

  it('rejeita um segundo aviso vigente e publicação sem retenção positiva', async () => {
    await expect(env.DB.prepare(`INSERT INTO privacy_notices
      (id, version, title, content, controller_name, contact_email, purpose, legal_basis, retention_days, is_current, status, published_at)
      VALUES (?1,?2,'Teste','Teste','Controlador','privacy@example.test','Finalidade','Base legal',30,1,'published',CURRENT_TIMESTAMP)`)
      .bind(crypto.randomUUID(), 'privacy-conflict').run()).rejects.toThrow();

    await expect(env.DB.prepare(`INSERT INTO privacy_notices
      (id, version, title, content, controller_name, contact_email, purpose, legal_basis, retention_days, is_current, status, published_at)
      VALUES (?1,?2,'Teste','Teste','Controlador','privacy@example.test','Finalidade','Base legal',0,0,'published',CURRENT_TIMESTAMP)`)
      .bind(crypto.randomUUID(), 'privacy-invalid-retention').run()).rejects.toThrow();
  });
});
