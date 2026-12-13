import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { sha256 } from '../src/worker/crypto';
import { runPreRegistrationRetention } from '../src/worker/retention';
import type { Env } from '../src/worker/types';

const fixedNow = new Date('2026-12-13T12:00:00.000Z');
const noticeId = '88888888-8888-4888-8888-888888888888';

let harness: TestHarness;
let env: Env;

const insertRegistration = async (ageDays: number, label: string): Promise<string> => {
  const id = crypto.randomUUID();
  const hashes = await Promise.all(['document', 'document-v2', 'email', 'email-v2', 'phone', 'phone-v2'].map((field) => sha256(`${id}:${field}`)));
  await env.DB.prepare(`INSERT INTO pre_registrations (
    id, applicant_type, document_encrypted, document_hash, document_hash_v2, document_last_four,
    business_name, category, short_description, responsible_name_encrypted, email_encrypted,
    email_hash, email_hash_v2, phone_encrypted, phone_hash, phone_hash_v2, address_mode,
    city, state, marketing_opt_in, privacy_notice_id, privacy_notice_version, status, created_at, updated_at
  ) VALUES (?1,'company','v2.synthetic.document',?2,?3,'0001',?4,'Outros',
    'Descrição comercial inteiramente sintética.','v2.synthetic.responsible','v2.synthetic.email',
    ?5,?6,'v2.synthetic.phone',?7,?8,'public_address','Vassouras','RJ',0,?9,
    'privacy-2026.01','pending_email_confirmation',datetime(?10, '-' || ?11 || ' days'),datetime(?10, '-' || ?11 || ' days'))`)
    .bind(id, hashes[0], hashes[1], `Empresa sintética ${label}`, hashes[2], hashes[3], hashes[4], hashes[5], noticeId, fixedNow.toISOString(), ageDays).run();

  const tokenId = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO pre_registration_status_histories
      (id, pre_registration_id, from_status, to_status) VALUES (?1,?2,NULL,'pending_email_confirmation')`).bind(crypto.randomUUID(), id),
    env.DB.prepare(`INSERT INTO email_confirmation_tokens
      (id, pre_registration_id, token_hash, expires_at, is_active) VALUES (?1,?2,?3,datetime(?4,'+1 hour'),1)`)
      .bind(tokenId, id, await sha256(`${id}:token`), fixedNow.toISOString()),
    env.DB.prepare(`INSERT INTO email_outbox_messages
      (id, pre_registration_id, email_confirmation_token_id, email_encrypted, business_name, confirmation_token_encrypted, status, available_at)
      VALUES (?1,?2,?3,'v2.synthetic.email',?4,'v2.synthetic.token','pending',?5)`)
      .bind(crypto.randomUUID(), id, tokenId, `Empresa sintética ${label}`, fixedNow.toISOString()),
  ]);
  return id;
};

beforeAll(async () => {
  harness = createTestHarness({
    workers: [{
      configPath: new URL('../wrangler.jsonc', import.meta.url),
      vars: {
        APP_ORIGIN: 'https://example.test', COLLECTION_ENABLED: 'false', EMAIL_DELIVERY_ENABLED: 'false',
        MEDIA_UPLOAD_ENABLED: 'false', RETENTION_CLEANUP_ENABLED: 'true', PRE_REGISTRATION_RETENTION_DAYS: '180',
        TURNSTILE_SITE_KEY: '', TURNSTILE_EXPECTED_ACTION: 'pre_registration', TURNSTILE_EXPECTED_HOSTNAME: 'example.test',
        CONFIRMATION_TTL_MINUTES: '60', DATA_HMAC_KEY_VERSION: 'test-v2', DATA_ENCRYPTION_KEY_VERSION: 'test-v2',
        RESEND_DAILY_LIMIT: '90', RESEND_FROM: '',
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

beforeEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM email_outbox_messages'),
    env.DB.prepare('DELETE FROM email_confirmation_tokens'),
    env.DB.prepare('DELETE FROM pre_registration_status_histories'),
    env.DB.prepare('DELETE FROM pre_registration_retention_holds'),
    env.DB.prepare('DELETE FROM pre_registrations'),
    env.DB.prepare('DELETE FROM pre_registration_retention_runs'),
    env.DB.prepare("DELETE FROM privacy_notices WHERE id = ?1").bind(noticeId),
  ]);
  await env.DB.prepare(`INSERT INTO privacy_notices
    (id, version, title, content, controller_name, contact_email, purpose, legal_basis, retention_days, is_current, status, published_at)
    VALUES (?1,'privacy-2026.01','Aviso','Conteúdo','Serra Dev','privacy@example.test','Pré-cadastro','Art. 7º, V',180,1,'published',?2)`)
    .bind(noticeId, fixedNow.toISOString()).run();
});

afterAll(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await harness.close();
});

describe('retenção automática de pré-cadastros', () => {
  it('preserva 179 dias, elimina 180/181 dias com cascata e respeita legal hold', async () => {
    const at179 = await insertRegistration(179, '179 dias');
    const at180 = await insertRegistration(180, '180 dias');
    const at181 = await insertRegistration(181, '181 dias');
    const held = await insertRegistration(181, 'sob retenção legal');
    await env.DB.prepare(`INSERT INTO pre_registration_retention_holds
      (pre_registration_id, reason_code) VALUES (?1,'legal_obligation')`).bind(held).run();

    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const result = await runPreRegistrationRetention(env, fixedNow);

    expect(result).toEqual({ status: 'completed', deletedCount: 2 });
    const remaining = await env.DB.prepare('SELECT id FROM pre_registrations ORDER BY id').all<{ id: string }>();
    expect(remaining.results.map((row) => row.id).sort()).toEqual([at179, held].sort());
    for (const deletedId of [at180, at181]) {
      const related = await env.DB.batch([
        env.DB.prepare('SELECT COUNT(*) AS count FROM pre_registration_status_histories WHERE pre_registration_id = ?1').bind(deletedId),
        env.DB.prepare('SELECT COUNT(*) AS count FROM email_confirmation_tokens WHERE pre_registration_id = ?1').bind(deletedId),
        env.DB.prepare('SELECT COUNT(*) AS count FROM email_outbox_messages WHERE pre_registration_id = ?1').bind(deletedId),
      ]);
      expect(related.map((entry) => (entry.results[0] as { count: number }).count)).toEqual([0, 0, 0]);
    }
    expect(await env.DB.prepare('SELECT version, is_current FROM privacy_notices WHERE id = ?1').bind(noticeId).first()).toMatchObject({ version: 'privacy-2026.01', is_current: 1 });
    expect((await env.DB.prepare('SELECT COUNT(*) AS count FROM privacy_notices').first<{ count: number }>())?.count).toBe(2);
    expect(await env.DB.prepare('SELECT status, deleted_count, error_code FROM pre_registration_retention_runs WHERE run_day = ?1').bind('2026-12-13').first()).toMatchObject({ status: 'completed', deleted_count: 2, error_code: null });
    expect(info).toHaveBeenCalledWith(JSON.stringify({ event: 'pre_registration_retention', status: 'completed', run_day: '2026-12-13', deleted_count: 2 }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(env.COLLECTION_ENABLED).toBe('false');
    expect(env.EMAIL_DELIVERY_ENABLED).toBe('false');

    await expect(runPreRegistrationRetention(env, fixedNow)).resolves.toEqual({ status: 'already_processed', deletedCount: 0 });
    expect((await env.DB.prepare('SELECT COUNT(*) AS count FROM pre_registrations').first<{ count: number }>())?.count).toBe(2);
  });

  it('não exclui nada quando configuração e aviso estão inconsistentes', async () => {
    await insertRegistration(181, 'configuração divergente');
    const result = await runPreRegistrationRetention({ ...env, PRE_REGISTRATION_RETENTION_DAYS: '179' }, fixedNow);
    expect(result).toMatchObject({ status: 'skipped', deletedCount: 0, errorCode: 'invalid_retention_configuration' });
    expect((await env.DB.prepare('SELECT COUNT(*) AS count FROM pre_registrations').first<{ count: number }>())?.count).toBe(1);
  });

  it('mantém a exclusão atômica e diagnostica falha sem dados pessoais', async () => {
    const id = await insertRegistration(181, 'falha controlada');
    await env.DB.prepare(`CREATE TRIGGER force_retention_failure BEFORE DELETE ON pre_registrations
      BEGIN SELECT RAISE(ABORT, 'forced retention failure'); END`).run();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const result = await runPreRegistrationRetention(env, fixedNow);
      expect(result).toMatchObject({ status: 'failed', deletedCount: 0, errorCode: 'retention_delete_failed' });
      expect(await env.DB.prepare('SELECT id FROM pre_registrations WHERE id = ?1').bind(id).first()).toBeTruthy();
      const related = await env.DB.batch([
        env.DB.prepare('SELECT COUNT(*) AS count FROM pre_registration_status_histories WHERE pre_registration_id = ?1').bind(id),
        env.DB.prepare('SELECT COUNT(*) AS count FROM email_confirmation_tokens WHERE pre_registration_id = ?1').bind(id),
        env.DB.prepare('SELECT COUNT(*) AS count FROM email_outbox_messages WHERE pre_registration_id = ?1').bind(id),
      ]);
      expect(related.map((entry) => (entry.results[0] as { count: number }).count)).toEqual([1, 1, 1]);
      expect(await env.DB.prepare('SELECT status, deleted_count, error_code FROM pre_registration_retention_runs WHERE run_day = ?1').bind('2026-12-13').first()).toMatchObject({ status: 'failed', deleted_count: 0, error_code: 'retention_delete_failed' });
      const logs = error.mock.calls.flat().join(' ');
      expect(logs).toContain('retention_delete_failed');
      expect(logs).not.toContain(id);
      expect(logs).not.toContain('Empresa sintética');
      expect(logs).not.toContain('example.test');
    } finally {
      await env.DB.prepare('DROP TRIGGER force_retention_failure').run();
    }
  });
});
