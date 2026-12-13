import type { Env } from './types';

const REQUIRED_RETENTION_DAYS = 180;

export type RetentionCleanupStatus = 'disabled' | 'already_processed' | 'completed' | 'skipped' | 'failed';
export interface RetentionCleanupResult {
  status: RetentionCleanupStatus;
  deletedCount: number;
  errorCode?: string;
}

const operationalLog = (level: 'info' | 'warn' | 'error', body: Record<string, string | number>): void => {
  const message = JSON.stringify({ event: 'pre_registration_retention', ...body });
  if (level === 'info') console.info(message);
  else if (level === 'warn') console.warn(message);
  else console.error(message);
};

const completeRun = async (
  env: Env,
  runDay: string,
  status: Extract<RetentionCleanupStatus, 'completed' | 'skipped' | 'failed'>,
  deletedCount: number,
  errorCode: string | null,
): Promise<void> => {
  await env.DB.prepare(`UPDATE pre_registration_retention_runs
    SET status = ?2, deleted_count = ?3, error_code = ?4, completed_at = CURRENT_TIMESTAMP
    WHERE run_day = ?1 AND status = 'processing'`)
    .bind(runDay, status, deletedCount, errorCode).run();
};

export const runPreRegistrationRetention = async (env: Env, now = new Date()): Promise<RetentionCleanupResult> => {
  if (env.RETENTION_CLEANUP_ENABLED !== 'true') return { status: 'disabled', deletedCount: 0 };

  const runDay = now.toISOString().slice(0, 10);
  const configuredDays = Number(env.PRE_REGISTRATION_RETENTION_DAYS);
  const retentionDays = Number.isInteger(configuredDays) ? configuredDays : 0;
  const cutoffAt = retentionDays === REQUIRED_RETENTION_DAYS
    ? new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1_000).toISOString()
    : null;

  let claimed: { run_day: string } | null;
  try {
    claimed = await env.DB.prepare(`INSERT INTO pre_registration_retention_runs
      (run_day, status, retention_days, cutoff_at, started_at)
      VALUES (?1, 'processing', ?2, ?3, CURRENT_TIMESTAMP)
      ON CONFLICT(run_day) DO NOTHING
      RETURNING run_day`).bind(runDay, retentionDays, cutoffAt).first<{ run_day: string }>();
  } catch {
    operationalLog('error', { status: 'failed', error_code: 'retention_audit_unavailable' });
    return { status: 'failed', deletedCount: 0, errorCode: 'retention_audit_unavailable' };
  }

  if (!claimed) return { status: 'already_processed', deletedCount: 0 };

  const skip = async (errorCode: string): Promise<RetentionCleanupResult> => {
    await completeRun(env, runDay, 'skipped', 0, errorCode);
    operationalLog('warn', { status: 'skipped', run_day: runDay, error_code: errorCode });
    return { status: 'skipped', deletedCount: 0, errorCode };
  };

  if (retentionDays !== REQUIRED_RETENTION_DAYS) return skip('invalid_retention_configuration');
  if (env.MEDIA_UPLOAD_ENABLED === 'true' || env.MEDIA_BUCKET) return skip('media_retention_not_supported');

  try {
    const notice = await env.DB.prepare(`SELECT retention_days FROM privacy_notices
      WHERE is_current = 1 AND status = 'published' LIMIT 1`).first<{ retention_days: number | null }>();
    if (!notice || notice.retention_days !== retentionDays) return skip('privacy_notice_retention_mismatch');

    const batch = await env.DB.batch([
      env.DB.prepare(`DELETE FROM pre_registrations
        WHERE created_at <= datetime(?1, '-' || ?2 || ' days')
          AND NOT EXISTS (
            SELECT 1 FROM pre_registration_retention_holds hold
            WHERE hold.pre_registration_id = pre_registrations.id
              AND hold.released_at IS NULL
              AND (hold.expires_at IS NULL OR datetime(hold.expires_at) > datetime(?1))
          )`).bind(now.toISOString(), retentionDays),
      // changes() considera somente as linhas-pai da instrução anterior, sem
      // somar as exclusões auxiliares feitas pelas cascatas de chave estrangeira.
      env.DB.prepare(`UPDATE pre_registration_retention_runs
        SET status = 'completed', deleted_count = changes(), error_code = NULL,
            completed_at = CURRENT_TIMESTAMP
        WHERE run_day = ?1 AND status = 'processing'
        RETURNING deleted_count`).bind(runDay),
    ]);
    const completedRun = batch[1]?.results[0] as { deleted_count?: number } | undefined;
    if (typeof completedRun?.deleted_count !== 'number') throw new Error('retention_audit_completion_failed');
    const deletedCount = completedRun.deleted_count;
    operationalLog('info', { status: 'completed', run_day: runDay, deleted_count: deletedCount });
    return { status: 'completed', deletedCount };
  } catch {
    try { await completeRun(env, runDay, 'failed', 0, 'retention_delete_failed'); } catch { /* O log ainda registra a falha sem PII. */ }
    operationalLog('error', { status: 'failed', run_day: runDay, error_code: 'retention_delete_failed' });
    return { status: 'failed', deletedCount: 0, errorCode: 'retention_delete_failed' };
  }
};
