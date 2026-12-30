import type Database from 'better-sqlite3';
import type { NormalizedJob, Subscription } from '../../shared/types';
import type { EligibilityProfile } from './eligibility';
import { computeSubscriptionMatch } from './matcher';

export function profileReader(db: Database.Database) {
  const stmt = db.prepare(`SELECT address_country, degree_year, years_of_experience, requires_sponsorship
    FROM candidate_dossier WHERE user_id = ?`);
  return (userId: number) => stmt.get(userId) as EligibilityProfile | undefined;
}

export interface RawSubscriptionRow {
  id: number;
  user_id: number;
  user_email: string;
  role_title: string;
  alt_title_keywords_json: string;
  include_keywords_json: string;
  exclude_keywords_json: string;
  preferred_locations_json: string;
  workplace_preference: Subscription['workplacePreference'];
  experience_level: Subscription['experienceLevel'];
  preferred_companies_json: string;
  excluded_companies_json: string;
  employment_type: Subscription['employmentType'];
  min_match_score: number;
  notify_in_app: number;
  notify_email: number;
  notify_browser_push: number;
  notify_frequency: Subscription['notifyFrequency'];
  notify_scope: Subscription['notifyScope'];
  is_active: number;
  repeat_notifications: number | null;
  created_at: string;
  updated_at: string;
}

function safeParseArray(json: string | null | undefined): string[] {
  try {
    const parsed = JSON.parse(json || '[]');
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export function hydrateSubscriptionRow(row: RawSubscriptionRow): Subscription & {
  userEmail: string;
  repeatNotifications: boolean;
} {
  return {
    id: row.id,
    userId: row.user_id,
    userEmail: row.user_email,
    roleTitle: row.role_title,
    altTitleKeywords: safeParseArray(row.alt_title_keywords_json),
    includeKeywords: safeParseArray(row.include_keywords_json),
    excludeKeywords: safeParseArray(row.exclude_keywords_json),
    preferredLocations: safeParseArray(row.preferred_locations_json),
    workplacePreference: row.workplace_preference,
    experienceLevel: row.experience_level,
    preferredCompanies: safeParseArray(row.preferred_companies_json),
    excludedCompanies: safeParseArray(row.excluded_companies_json),
    employmentType: row.employment_type,
    minMatchScore: row.min_match_score,
    notifyChannels: {
      inApp: Boolean(row.notify_in_app),
      email: Boolean(row.notify_email),
      browserPush: Boolean(row.notify_browser_push),
    },
    notifyFrequency: row.notify_frequency,
    notifyScope: row.notify_scope,
    isActive: Boolean(row.is_active),
    repeatNotifications: Boolean(row.repeat_notifications),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function recomputeMatchesForSubscription(db: Database.Database, subscriptionId: number) {
  return db.transaction(() => rebuild(db, subscriptionId))();
}

function rebuild(
  db: Database.Database,
  subscriptionId: number,
): { matchedCount: number } {
  const row = db
    .prepare(
      `SELECT s.*, u.email AS user_email, np.repeat_notifications
       FROM subscriptions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN notification_preferences np ON np.user_id = s.user_id
       WHERE s.id = ?`,
    )
    .get(subscriptionId) as RawSubscriptionRow | undefined;

  db.prepare('DELETE FROM user_job_matches WHERE subscription_id = ?').run(subscriptionId);
  if (!row || !row.is_active) {
    return { matchedCount: 0 };
  }

  const sub = hydrateSubscriptionRow(row);
  const profile = profileReader(db)(sub.userId);
  const readPage = db
    .prepare(
      `SELECT j.id, j.title, j.location, j.department, j.description, j.requirements,
              j.workplace_type, j.employment_type, j.experience_level, c.name AS company_name,
              (SELECT MAX(id) FROM job_versions jv WHERE jv.job_id = j.id) AS latest_version_id
       FROM jobs j
       JOIN companies c ON c.id = j.company_id
       WHERE j.status != 'closed' AND j.id > ? ORDER BY j.id LIMIT 250`,
    );
  type ActiveJob = {
    id: number;
    title: string;
    location: string;
    department: string;
    description: string;
    requirements: string;
    workplace_type: NormalizedJob['workplaceType'];
    employment_type: NormalizedJob['employmentType'];
    experience_level: NormalizedJob['experienceLevel'];
    company_name: string;
    latest_version_id: number | null;
  };
  // Finish each SQLite read before writing on the same connection.
  function* activeJobs() {
    let cursor = 0;
    while (true) {
      const page = readPage.all(cursor) as ActiveJob[];
      if (!page.length) return;
      yield* page;
      cursor = page[page.length - 1].id;
    }
  }

  const getCats = db.prepare(
    `SELECT jc.name FROM job_category_mappings jcm JOIN job_categories jc ON jc.id = jcm.category_id WHERE jcm.job_id = ?`,
  );
  const getSkills = db.prepare(`SELECT skill FROM job_skills WHERE job_id = ?`);


  const upsertMatch = db.prepare(
    `INSERT INTO user_job_matches (user_id, subscription_id, job_id, job_version_id, match_score, match_reasons_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, subscription_id, job_id) DO UPDATE SET
       job_version_id = excluded.job_version_id,
       match_score = excluded.match_score,
       match_reasons_json = excluded.match_reasons_json,
       updated_at = excluded.updated_at`,
  );

  const nowIso = new Date().toISOString();
  let matchedCount = 0;

  for (const job of activeJobs()) {
    const categories = (getCats.all(job.id) as Array<{ name: string }>).map((r) => r.name);
    const skills = (getSkills.all(job.id) as Array<{ skill: string }>).map((r) => r.skill);
    const evaluation = computeSubscriptionMatch(
      {
        title: job.title,
        companyName: job.company_name,
        location: job.location,
        department: job.department,
        description: job.description,
        requirements: job.requirements,
        workplaceType: job.workplace_type,
        employmentType: job.employment_type,
        experienceLevel: job.experience_level,
        categories,
        skills,
      },
      sub,
      profile,
    );

    if (evaluation.matched) {
      matchedCount += 1;
      upsertMatch.run(
        sub.userId,
        sub.id,
        job.id,
        job.latest_version_id,
        evaluation.score,
        JSON.stringify(evaluation.reasons),
        nowIso,
      );
    }
  }

  return { matchedCount };
}

// Rebuild without dispatching notifications for historical postings.
export function refreshUserMatches(db: Database.Database, userId: number) {
  db.transaction(() => {
    const ids = db.prepare('SELECT id FROM subscriptions WHERE user_id = ?').pluck().all(userId) as number[];
    for (const id of ids) rebuild(db, id);
  })();
}

export function upgradeEligibilityMatches(db: Database.Database) {
  db.transaction(() => {
    const marker = 'eligibility_matches_v1';
    if (db.prepare('SELECT 1 FROM app_config WHERE key = ?').get(marker)) return;
    const users = db.prepare(`SELECT DISTINCT s.user_id FROM subscriptions s
      JOIN candidate_dossier d ON d.user_id = s.user_id`).pluck().all() as number[];
    for (const id of users) refreshUserMatches(db, id);
    db.prepare('INSERT INTO app_config (key, value) VALUES (?, ?)').run(marker, '1');
  })();
}
