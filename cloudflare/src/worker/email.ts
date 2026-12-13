import { decryptString } from './crypto';
import type { Env } from './types';

interface OutboxRow {
  id: string;
  pre_registration_id: string;
  email_encrypted: string;
  business_name: string;
  confirmation_token_encrypted: string;
  attempts: number;
}

const emailHtml = (businessName: string, confirmationUrl: string): string => `<!doctype html><html lang="pt-BR"><body style="font-family:Arial,sans-serif;color:#23241f"><h1>Confirme seu e-mail</h1><p>Recebemos uma manifestação de interesse para <strong>${businessName.replace(/[&<>"']/g, '')}</strong>.</p><p><a href="${confirmationUrl}">Confirmar meu e-mail</a></p><p>Se você não iniciou este pré-cadastro, ignore esta mensagem. O envio não garante aprovação ou publicação imediata.</p><p>Equipe ROTTA</p></body></html>`;

export const deliverOutboxMessage = async (env: Env, outboxId: string): Promise<void> => {
  // A entrega externa exige habilitação explícita além das credenciais. Isso
  // permite homologar persistência/outbox sem risco de envio acidental.
  if (env.EMAIL_DELIVERY_ENABLED !== 'true' || !env.RESEND_API_KEY || !env.RESEND_FROM) return;
  const dailyLimit = Math.max(1, Math.min(100, Number(env.RESEND_DAILY_LIMIT) || 90));
  const quotaDay = new Date().toISOString().slice(0, 10);
  const reservation = await env.DB.prepare(`
    INSERT INTO resend_daily_quotas (quota_day, reserved_count) VALUES (?1, 1)
    ON CONFLICT(quota_day) DO UPDATE SET reserved_count = reserved_count + 1
    WHERE reserved_count < ?2
    RETURNING reserved_count
  `).bind(quotaDay, dailyLimit).first<{ reserved_count: number }>();
  if (!reservation) return;
  const claimed = await env.DB.prepare(`
    UPDATE email_outbox_messages
    SET status = 'processing', attempts = attempts + 1, claimed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?1
      AND (status IN ('pending', 'failed') OR (status = 'processing' AND claimed_at < datetime(CURRENT_TIMESTAMP, '-10 minutes')))
      AND available_at <= CURRENT_TIMESTAMP
    RETURNING id, pre_registration_id, email_encrypted, business_name, confirmation_token_encrypted, attempts
  `).bind(outboxId).first<OutboxRow>();
  if (!claimed) {
    await env.DB.prepare('UPDATE resend_daily_quotas SET reserved_count = max(0, reserved_count - 1) WHERE quota_day = ?1').bind(quotaDay).run();
    return;
  }

  try {
    const [email, token] = await Promise.all([
      decryptString(claimed.email_encrypted, env.DATA_ENCRYPTION_KEY, `registration:${claimed.pre_registration_id}:email`),
      decryptString(claimed.confirmation_token_encrypted, env.DATA_ENCRYPTION_KEY, `outbox:${claimed.id}:confirmation-token`),
    ]);
    const confirmationUrl = `${env.APP_ORIGIN.replace(/\/$/, '')}/confirmar-email/${encodeURIComponent(token)}`;
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `confirmation/${claimed.id}`,
      },
      body: JSON.stringify({ from: env.RESEND_FROM, to: [email], subject: 'Confirme seu pré-cadastro na ROTTA', html: emailHtml(claimed.business_name, confirmationUrl) }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) throw new Error(`resend_http_${response.status}`);
    await env.DB.prepare("UPDATE email_outbox_messages SET status = 'sent', sent_at = CURRENT_TIMESTAMP, claimed_at = NULL, last_error_code = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?1").bind(claimed.id).run();
  } catch (error) {
    const errorCode = error instanceof Error && /^resend_http_\d+$/.test(error.message) ? error.message : 'delivery_failed';
    const delayMinutes = Math.min(60, 2 ** Math.min(claimed.attempts, 5));
    await env.DB.prepare(`UPDATE email_outbox_messages SET status = CASE WHEN attempts >= 5 THEN 'failed' ELSE 'pending' END, available_at = datetime(CURRENT_TIMESTAMP, ?2), claimed_at = NULL, last_error_code = ?3, updated_at = CURRENT_TIMESTAMP WHERE id = ?1`)
      .bind(claimed.id, `+${delayMinutes} minutes`, errorCode).run();
  }
};

export const dispatchPendingOutbox = async (env: Env): Promise<void> => {
  // A coleta fechada também suspende qualquer entrega anteriormente enfileirada.
  // A guarda permanece aqui, além do agendador, para proteger chamadas futuras.
  if (env.COLLECTION_ENABLED !== 'true' || env.EMAIL_DELIVERY_ENABLED !== 'true') return;
  // One delivery consumes at most three D1 calls. Five items plus this SELECT
  // stay well below the Workers Free limit of 50 D1 queries per invocation.
  const pending = await env.DB.prepare("SELECT id FROM email_outbox_messages WHERE (status IN ('pending', 'failed') OR (status = 'processing' AND claimed_at < datetime(CURRENT_TIMESTAMP, '-10 minutes'))) AND attempts < 5 AND available_at <= CURRENT_TIMESTAMP ORDER BY available_at LIMIT 5").all<{ id: string }>();
  for (const row of pending.results) await deliverOutboxMessage(env, row.id);
};
