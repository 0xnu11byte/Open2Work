import type Database from 'better-sqlite3';
import type { ExistingJobSnapshot } from './deduplicator';
import { dispatchJobNotification } from './notifications';

// Extract only explicit English minimums. Ignore ranges without a requirement
// marker, alternatives, preferred qualifications and conflicting numbers.
export function minimumYears(description: string): number | null {
  return experienceRequirement(description)?.years ?? null;
}

export function experienceRequirement(description: string) {
  const lines = description.replace(/&lt;\/?(?:p|li|br|div)\b.*?&gt;/gi, '\n')
    .replace(/&lt;.*?&gt;/g, ' ').split(/[\n;!?]|\.(?=\s|$)/);
  const values = new Map<number, string>();
  let preferred = false;
  for (const line of lines) {
    const text = line.trim().toLowerCase();
    if (/^(preferred|nice to have|bonus|desirable)/.test(text)) preferred = true;
    if (/^(minimum|required|basic|mandatory|essential|requirements)/.test(text)) preferred = false;
    if (!/\byears?\b/.test(text) || !/\bexperience\b/.test(text)) continue;
    if (preferred || /\b(preferred|optional|desirable|bonus|ideally)\b|nice to have/.test(text)) continue;
    if (/\b(or|not|no|equivalent|up to|maximum|less than)\b|\d\.\d/.test(text)) return null;
    const match = text.match(/\b(\d{1,2})(\+|\s*[-–]\s*\d{1,2})?\s*years?['’]?\s+(?:of\s+)?(?:(?:relevant|professional|work|industry|software|development|engineering|commercial)\s+)*experience\b/);
    if (!match || (text.match(/\byears?\b/g) ?? []).length !== 1) return null;
    if (match[2] !== '+' && !/\b(minimum|at least|require[ds]?|must|mandatory)\b/.test(text)) return null;
    values.set(Number(match[1]), line.trim());
  }
  if (values.size !== 1) return null;
  const [[years, evidence]] = values;
  return { years, evidence };
}

export async function notifyRecovery(db: Database.Database, previous: ExistingJobSnapshot,
  current: { jobVersionId: number; job: { title: string; companyName: string; description: string; externalJobId: string } }) {
  // A title/location deduplication match alone is not proof of a reopening.
  if (previous.externalJobId !== current.job.externalJobId) return;
  const watches = db.prepare(`
    SELECT s.user_id, s.watch_years
    FROM user_saved_jobs s
    LEFT JOIN notification_preferences p ON p.user_id = s.user_id
    WHERE s.job_id = ? AND s.watch_years IS NOT NULL
      AND COALESCE(p.in_app_enabled, 1) = 1 AND COALESCE(p.scope, 'new_and_updated') != 'new_only'
  `).all(previous.id) as Array<{ user_id: number; watch_years: number }>;
  if (!watches.length) return;
  const before = minimumYears(previous.description);
  const after = minimumYears(current.job.description);
  for (const watch of watches) {
    const reasons: string[] = [];
    if (previous.status === 'closed') reasons.push('The employer listed this role again.');
    if (before !== null && after !== null && before > watch.watch_years && after <= watch.watch_years) {
      reasons.push(`The listed experience minimum dropped from ${before} to ${after} years, within your target of ${watch.watch_years}.`);
    }
    if (!reasons.length) continue;
    await dispatchJobNotification(db, {
      userId: watch.user_id, userEmail: '', jobId: previous.id, jobVersionId: current.jobVersionId,
      subscriptionId: null, eventType: 'opportunity_recovery', matchScore: null,
      title: `${current.job.title} at ${current.job.companyName}`,
      message: [...reasons, 'Review the full requirements before applying.'].join(' '),
      channels: { inApp: true, email: false, browserPush: false },
    });
  }
}
