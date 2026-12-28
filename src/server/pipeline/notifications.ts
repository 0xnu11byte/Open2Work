import type Database from 'better-sqlite3';
import type { NotificationItem } from '../../shared/types';
import { realtimeHub } from '../realtime/events';

export interface EmailPayload {
  to: string;
  subject: string;
  body: string;
}

export interface EmailProvider {
  name: string;
  send(payload: EmailPayload): Promise<{ ok: boolean; error?: string }>;
}

class LocalOutboxEmailProvider implements EmailProvider {
  name = 'local_outbox';
  async send(_payload: EmailPayload): Promise<{ ok: boolean }> {
    return { ok: true };
  }
}

class ResendEmailProvider implements EmailProvider {
  name = 'resend';
  private apiKey: string;
  private from: string;

  constructor(apiKey: string, from: string) {
    this.apiKey = apiKey;
    this.from = from;
  }

  async send(payload: EmailPayload): Promise<{ ok: boolean; error?: string }> {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: this.from,
          to: [payload.to],
          subject: payload.subject,
          text: payload.body,
        }),
      });
      if (!response.ok) {
        return { ok: false, error: `Resend API responded with HTTP ${response.status}` };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Email network error' };
    }
  }
}

export function getEmailProvider(): EmailProvider {
  const provider = (process.env.EMAIL_PROVIDER ?? 'local').toLowerCase();
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim() || 'alerts@open2work.ai';
  if (provider === 'resend' && resendKey) {
    return new ResendEmailProvider(resendKey, from);
  }
  return new LocalOutboxEmailProvider();
}

export function buildNotificationDedupKey(params: {
  userId: number;
  jobId: number;
  jobVersionId: number | null;
  subscriptionId: number | null;
  eventType: string;
}): string {
  const family =
    params.eventType === 'new_match' || params.eventType === 'high_match'
      ? 'discovery'
      : params.eventType;
  return `u${params.userId}:j${params.jobId}:v${params.jobVersionId ?? 0}:s${params.subscriptionId ?? 0}:${family}`;
}

export async function dispatchJobNotification(
  db: Database.Database,
  params: {
    userId: number;
    userEmail: string;
    jobId: number;
    jobVersionId: number | null;
    subscriptionId: number | null;
    eventType: NotificationItem['eventType'];
    title: string;
    message: string;
    matchScore: number | null;
    channels: { inApp: boolean; email: boolean; browserPush: boolean };
    repeatNotifications?: boolean;
  },
): Promise<{ created: boolean; notificationId?: number }> {
  const dedupKey = params.repeatNotifications
    ? `${buildNotificationDedupKey(params)}:${Date.now()}`
    : buildNotificationDedupKey(params);

  const existing = db
    .prepare(`SELECT id FROM notifications WHERE dedup_key = ?`)
    .get(dedupKey) as { id: number } | undefined;

  if (existing) {
    return { created: false };
  }

  const nowIso = new Date().toISOString();
  const insertResult = db
    .prepare(
      `INSERT INTO notifications (
        user_id, job_id, job_version_id, subscription_id, event_type, title, message, match_score, dedup_key, is_read, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    )
    .run(
      params.userId,
      params.jobId,
      params.jobVersionId,
      params.subscriptionId,
      params.eventType,
      params.title,
      params.message,
      params.matchScore,
      dedupKey,
      nowIso,
    );

  const notificationId = Number(insertResult.lastInsertRowid);

  if (params.channels.inApp) {
    db.prepare(
      `INSERT INTO notification_deliveries (notification_id, channel, recipient, status, retry_count, sent_at, created_at)
       VALUES (?, 'in_app', ?, 'sent', 0, ?, ?)`,
    ).run(notificationId, String(params.userId), nowIso, nowIso);
  }

  if (params.channels.email) {
    const provider = getEmailProvider();
    const delivery = await provider.send({
      to: params.userEmail,
      subject: `[Open2Work.ai] ${params.title}`,
      body: params.message,
    });
    db.prepare(
      `INSERT INTO notification_deliveries (notification_id, channel, recipient, status, retry_count, error_message, sent_at, created_at)
       VALUES (?, 'email', ?, ?, ?, ?, ?, ?)`,
    ).run(
      notificationId,
      params.userEmail,
      delivery.ok ? 'sent' : 'failed',
      delivery.ok ? 0 : 1,
      delivery.error ?? null,
      delivery.ok ? nowIso : null,
      nowIso,
    );
  }

  if (params.channels.browserPush) {
    db.prepare(
      `INSERT INTO notification_deliveries (notification_id, channel, recipient, status, retry_count, sent_at, created_at)
       VALUES (?, 'browser_push', ?, 'queued', 0, NULL, ?)`,
    ).run(notificationId, String(params.userId), nowIso);
  }

  // Emit instant real-time notification event over SSE
  realtimeHub.emitToUser(params.userId, 'notification', {
    notificationId,
    jobId: params.jobId,
    eventType: params.eventType,
    title: params.title,
    message: params.message,
    matchScore: params.matchScore,
    createdAt: nowIso,
  });

  return { created: true, notificationId };
}
