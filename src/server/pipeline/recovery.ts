import type Database from 'better-sqlite3';
import type { ExistingJobSnapshot } from './deduplicator';
import { dispatchJobNotification } from './notifications';

import { minimumYears } from './experience';
import { hasEligibilityConflict } from './eligibility';

export { minimumYears } from './experience';

export async function notifyRecovery(db: Database.Database, previous: ExistingJobSnapshot,
  current: { jobVersionId: number; job: { title: string; companyName: string; location: string; description: string; externalJobId: string } }) {
  // A title/location deduplication match alone is not proof of a reopening.
  if (previous.externalJobId !== current.job.externalJobId) return;
  const watches = db.prepare(`
    SELECT s.user_id, s.watch_years, d.address_country, d.degree_year, d.years_of_experience, d.requires_sponsorship
    FROM user_saved_jobs s
    LEFT JOIN candidate_dossier d ON d.user_id = s.user_id
    LEFT JOIN notification_preferences p ON p.user_id = s.user_id
    WHERE s.job_id = ? AND s.watch_years IS NOT NULL
      AND COALESCE(p.in_app_enabled, 1) = 1 AND COALESCE(p.scope, 'new_and_updated') != 'new_only'
  `).all(previous.id) as Array<{ user_id: number; watch_years: number; address_country: string | null; degree_year: string | null; years_of_experience: string | null; requires_sponsorship: number | null }>;
  if (!watches.length) return;
  const before = minimumYears(previous.description);
  const after = minimumYears(current.job.description);
  for (const watch of watches) {
    const reasons: string[] = [];
    if (previous.status === 'closed') reasons.push('The employer listed this role again.');
    if (before !== null && after !== null && before > watch.watch_years && after <= watch.watch_years) {
      reasons.push(`The listed experience minimum dropped from ${before} to ${after} years, within your target of ${watch.watch_years}.`);
    }
    if (!reasons.length || hasEligibilityConflict(current.job, {
      address_country: watch.address_country ?? '', degree_year: watch.degree_year ?? '',
      years_of_experience: watch.years_of_experience ?? '', requires_sponsorship: watch.requires_sponsorship,
    })) continue;
    await dispatchJobNotification(db, {
      userId: watch.user_id, userEmail: '', jobId: previous.id, jobVersionId: current.jobVersionId,
      subscriptionId: null, eventType: 'opportunity_recovery', matchScore: null,
      title: `${current.job.title} at ${current.job.companyName}`,
      message: [...reasons, 'Review the full requirements before applying.'].join(' '),
      channels: { inApp: true, email: false, browserPush: false },
    });
  }
}
