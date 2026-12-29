import type Database from 'better-sqlite3';
import type { AtsProvider, NormalizedJob, Subscription } from '../../shared/types';
import { classifyJobDeterministic } from '../pipeline/classifier';
import {
  evaluateDeduplication,
  evaluateMissingJobsForClosure,
  type ExistingJobSnapshot,
} from '../pipeline/deduplicator';
import { computeSubscriptionMatch } from '../pipeline/matcher';
import { canonicalizeUrl, normalizeLocation, normalizeTitle } from '../pipeline/normalizer';
import { notifyRecovery } from '../pipeline/recovery';
import { dispatchJobNotification } from '../pipeline/notifications';
import { triggerAutoApplyIfEligible } from '../agent/applicationAgent';
import { checkpointDatabase } from '../db/database';
import { realtimeHub } from '../realtime/events';
import { getJobSourceAdapter, type SourceConfig } from './adapters';

const activeCrawlSources = new Set<number>();
let schedulerTimer: NodeJS.Timeout | null = null;
let startupTimer: NodeJS.Timeout | null = null;
let scheduledBatchRunning = false;

export function isCrawlerBusy(): boolean {
  return activeCrawlSources.size > 0;
}

interface RawSubscriptionRow {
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

function hydrateSubscriptionRow(row: RawSubscriptionRow): Subscription & {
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

export async function recomputeMatchesForSubscription(
  db: Database.Database,
  subscriptionId: number,
): Promise<{ matchedCount: number }> {
  const row = db
    .prepare(
      `SELECT s.*, u.email AS user_email, np.repeat_notifications
       FROM subscriptions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN notification_preferences np ON np.user_id = s.user_id
       WHERE s.id = ?`,
    )
    .get(subscriptionId) as RawSubscriptionRow | undefined;

  if (!row || !row.is_active) {
    return { matchedCount: 0 };
  }

  const sub = hydrateSubscriptionRow(row);
  const activeJobs = db
    .prepare(
      `SELECT j.id, j.title, j.location, j.department, j.description, j.requirements,
              j.workplace_type, j.employment_type, j.experience_level, c.name AS company_name,
              (SELECT MAX(id) FROM job_versions jv WHERE jv.job_id = j.id) AS latest_version_id
       FROM jobs j
       JOIN companies c ON c.id = j.company_id
       WHERE j.status != 'closed'
       ORDER BY j.first_seen_at DESC
       LIMIT 400`,
    )
    .all() as Array<{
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
  }>;

  const getCats = db.prepare(
    `SELECT jc.name FROM job_category_mappings jcm JOIN job_categories jc ON jc.id = jcm.category_id WHERE jcm.job_id = ?`,
  );
  const getSkills = db.prepare(`SELECT skill FROM job_skills WHERE job_id = ?`);

  db.prepare(`DELETE FROM user_job_matches WHERE subscription_id = ?`).run(subscriptionId);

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

  for (const job of activeJobs) {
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

export async function runCrawlForSource(
  db: Database.Database,
  sourceId: number,
  options?: { injectedRawJobs?: Record<string, unknown>[] },
): Promise<{
  crawlRunId: number;
  status: 'completed' | 'failed';
  jobsFetched: number;
  jobsNew: number;
  jobsUpdated: number;
  jobsClosed: number;
  persisted: boolean;
  persistedJobCount: number;
  errorMessage?: string;
}> {
  if (activeCrawlSources.has(sourceId)) {
    throw new Error('A scan is already running for this source.');
  }

  const sourceRow = db
    .prepare(
      `SELECT js.id AS source_id, js.company_id, js.ats_provider, js.ats_identifier, js.source_url,
              c.name AS company_name
       FROM job_sources js
       JOIN companies c ON c.id = js.company_id
       WHERE js.id = ?`,
    )
    .get(sourceId) as
    | {
        source_id: number;
        company_id: number;
        ats_provider: AtsProvider;
        ats_identifier: string;
        source_url: string;
        company_name: string;
      }
    | undefined;

  if (!sourceRow) {
    throw new Error(`Job source ${sourceId} not found.`);
  }

  activeCrawlSources.add(sourceId);
  const startedMs = Date.now();
  const startedIso = new Date().toISOString();
  const runInsert = db
    .prepare(`INSERT INTO crawl_runs (source_id, status, started_at) VALUES (?, 'running', ?)`)
    .run(sourceId, startedIso);
  const crawlRunId = Number(runInsert.lastInsertRowid);

  try {
    const adapter = getJobSourceAdapter(sourceRow.ats_provider);
    const config: SourceConfig = {
      sourceId: sourceRow.source_id,
      companyId: sourceRow.company_id,
      companyName: sourceRow.company_name,
      atsProvider: sourceRow.ats_provider,
      atsIdentifier: sourceRow.ats_identifier,
      sourceUrl: sourceRow.source_url,
    };

    const rawJobs = options?.injectedRawJobs ?? (await adapter.fetchJobs(config));
    const nowIso = new Date().toISOString();

    const normalizedJobs: NormalizedJob[] = [];
    for (const raw of rawJobs) {
      const parsed = adapter.normalizeJob(
        adapter.parseJob(
          raw,
          {
            companyId: config.companyId,
            companyName: config.companyName,
            sourceUrl: config.sourceUrl,
          },
          nowIso,
        ),
      );
      if (parsed.externalJobId && parsed.title) {
        normalizedJobs.push(parsed);
      }
    }

    const existingRows = db
      .prepare(
        `SELECT id, source_id, company_id, external_job_id, title, normalized_title, location,
                normalized_location, canonical_application_url, description, requirements,
                content_hash, status, missed_scans_count
         FROM jobs WHERE company_id = ?`,
      )
      .all(config.companyId) as Array<{
      id: number;
      source_id: number;
      company_id: number;
      external_job_id: string;
      title: string;
      normalized_title: string;
      location: string;
      normalized_location: string;
      canonical_application_url: string;
      description: string;
      requirements: string;
      content_hash: string;
      status: string;
      missed_scans_count: number;
    }>;

    const existingSnapshots: ExistingJobSnapshot[] = existingRows.map((r) => ({
      id: r.id,
      sourceId: r.source_id,
      companyId: r.company_id,
      externalJobId: r.external_job_id,
      title: r.title,
      normalizedTitle: r.normalized_title,
      location: r.location,
      normalizedLocation: r.normalized_location,
      canonicalApplicationUrl: r.canonical_application_url,
      description: r.description,
      requirements: r.requirements,
      contentHash: r.content_hash,
      status: r.status,
      missedScansCount: r.missed_scans_count,
    }));

    const categoryMap = new Map<string, number>(
      (db.prepare(`SELECT id, name FROM job_categories`).all() as Array<{ id: number; name: string }>).map((c) => [
        c.name,
        c.id,
      ]),
    );

    const seenJobIds = new Set<number>();
    const changedJobs: Array<{
      jobId: number;
      jobVersionId: number;
      eventType: 'new_match' | 'job_updated';
      job: NormalizedJob;
      categories: string[];
      skills: string[];
      changes?: string[];
    }> = [];

    let jobsNew = 0;
    let jobsUpdated = 0;

    const insertJobStmt = db.prepare(
      `INSERT INTO jobs (
        source_id, company_id, external_job_id, title, normalized_title, location, normalized_location,
        department, employment_type, workplace_type, description, requirements, salary_min, salary_max,
        currency, experience_level, application_url, canonical_application_url, source_url,
        posted_at, first_seen_at, last_seen_at, last_modified_at, content_hash, status, missed_scans_count
      ) VALUES (
        @sourceId, @companyId, @externalJobId, @title, @normalizedTitle, @location, @normalizedLocation,
        @department, @employmentType, @workplaceType, @description, @requirements, @salaryMin, @salaryMax,
        @currency, @experienceLevel, @applicationUrl, @canonicalApplicationUrl, @sourceUrl,
        @postedAt, @firstSeenAt, @lastSeenAt, @lastModifiedAt, @contentHash, 'active', 0
      )`,
    );

    const updateJobStmt = db.prepare(
      `UPDATE jobs SET
        title = @title,
        normalized_title = @normalizedTitle,
        location = @location,
        normalized_location = @normalizedLocation,
        department = @department,
        employment_type = @employmentType,
        workplace_type = @workplaceType,
        description = @description,
        requirements = @requirements,
        salary_min = COALESCE(@salaryMin, salary_min),
        salary_max = COALESCE(@salaryMax, salary_max),
        currency = COALESCE(@currency, currency),
        experience_level = @experienceLevel,
        application_url = @applicationUrl,
        canonical_application_url = @canonicalApplicationUrl,
        source_url = @sourceUrl,
        posted_at = COALESCE(@postedAt, posted_at),
        last_seen_at = @lastSeenAt,
        last_modified_at = @lastModifiedAt,
        content_hash = @contentHash,
        status = 'updated',
        missed_scans_count = 0,
        updated_at = @nowIso
       WHERE id = @id`,
    );

    const touchJobStmt = db.prepare(
      `UPDATE jobs
       SET last_seen_at = ?,
           missed_scans_count = 0,
           status = CASE WHEN status = 'closed' THEN 'active' ELSE status END,
           updated_at = CASE WHEN status = 'closed' THEN ? ELSE updated_at END
       WHERE id = ?`,
    );

    const insertVersionStmt = db.prepare(
      `INSERT INTO job_versions (job_id, version_number, content_hash, change_summary, snapshot_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );

    const getMaxVersionStmt = db.prepare(
      `SELECT COALESCE(MAX(version_number), 0) AS max_ver FROM job_versions WHERE job_id = ?`,
    );

    const insertCatMapStmt = db.prepare(
      `INSERT OR REPLACE INTO job_category_mappings (job_id, category_id, confidence, classifier_layer)
       VALUES (?, ?, ?, 'deterministic')`,
    );

    const insertSkillStmt = db.prepare(`INSERT OR IGNORE INTO job_skills (job_id, skill) VALUES (?, ?)`);

    const ingestTx = db.transaction(() => {
      for (const job of normalizedJobs) {
        const action = evaluateDeduplication(job, sourceId, existingSnapshots);

        if (action.type === 'unchanged') {
          seenJobIds.add(action.existingId);
          touchJobStmt.run(nowIso, nowIso, action.existingId);
          continue;
        }

        const classified = classifyJobDeterministic({
          title: job.title,
          department: job.department,
          description: job.description,
          requirements: job.requirements,
        });
        const experienceLevel =
          job.experienceLevel === 'unspecified' ? classified.experienceLevel : job.experienceLevel;

        if (action.type === 'insert') {
          const res = insertJobStmt.run({
            sourceId,
            companyId: job.companyId,
            externalJobId: job.externalJobId,
            title: job.title,
            normalizedTitle: normalizeTitle(job.title),
            location: job.location,
            normalizedLocation: normalizeLocation(job.location),
            department: job.department,
            employmentType: job.employmentType,
            workplaceType: job.workplaceType,
            description: job.description,
            requirements: job.requirements,
            salaryMin: job.salaryMin,
            salaryMax: job.salaryMax,
            currency: job.currency,
            experienceLevel,
            applicationUrl: job.applicationUrl,
            canonicalApplicationUrl: canonicalizeUrl(job.applicationUrl),
            sourceUrl: job.sourceUrl,
            postedAt: job.postedAt,
            firstSeenAt: nowIso,
            lastSeenAt: nowIso,
            lastModifiedAt: job.lastModifiedAt,
            contentHash: job.contentHash,
          });
          const jobId = Number(res.lastInsertRowid);
          seenJobIds.add(jobId);
          jobsNew += 1;

          // Track inside in-memory list so duplicate items in the same API payload don't double insert
          existingSnapshots.push({
            id: jobId,
            sourceId,
            companyId: job.companyId,
            externalJobId: job.externalJobId,
            title: job.title,
            normalizedTitle: normalizeTitle(job.title),
            location: job.location,
            normalizedLocation: normalizeLocation(job.location),
            canonicalApplicationUrl: canonicalizeUrl(job.applicationUrl),
            description: job.description,
            requirements: job.requirements,
            contentHash: job.contentHash,
            status: 'active',
            missedScansCount: 0,
          });

          const verRes = insertVersionStmt.run(
            jobId,
            1,
            job.contentHash,
            'Initial discovery',
            JSON.stringify({ title: job.title, location: job.location, experienceLevel }),
            nowIso,
          );
          const jobVersionId = Number(verRes.lastInsertRowid);

          for (const cat of classified.categories) {
            const catId = categoryMap.get(cat.name);
            if (catId) insertCatMapStmt.run(jobId, catId, cat.confidence);
          }
          for (const skill of classified.skills) {
            insertSkillStmt.run(jobId, skill);
          }

          changedJobs.push({
            jobId,
            jobVersionId,
            eventType: 'new_match',
            job: { ...job, experienceLevel },
            categories: classified.categories.map((c) => c.name),
            skills: classified.skills,
          });
        } else if (action.type === 'update') {
          seenJobIds.add(action.existingId);
          jobsUpdated += 1;

          updateJobStmt.run({
            id: action.existingId,
            title: job.title,
            normalizedTitle: normalizeTitle(job.title),
            location: job.location,
            normalizedLocation: normalizeLocation(job.location),
            department: job.department,
            employmentType: job.employmentType,
            workplaceType: job.workplaceType,
            description: job.description,
            requirements: job.requirements,
            salaryMin: job.salaryMin,
            salaryMax: job.salaryMax,
            currency: job.currency,
            experienceLevel,
            applicationUrl: job.applicationUrl,
            canonicalApplicationUrl: canonicalizeUrl(job.applicationUrl),
            sourceUrl: job.sourceUrl,
            postedAt: job.postedAt,
            lastSeenAt: nowIso,
            lastModifiedAt: nowIso,
            contentHash: job.contentHash,
            nowIso,
          });

          const prev = getMaxVersionStmt.get(action.existingId) as { max_ver: number };
          const verRes = insertVersionStmt.run(
            action.existingId,
            prev.max_ver + 1,
            job.contentHash,
            `Updated: ${action.changes.join(', ')}`,
            JSON.stringify({ title: job.title, location: job.location, changes: action.changes }),
            nowIso,
          );
          const jobVersionId = Number(verRes.lastInsertRowid);

          db.prepare(`DELETE FROM job_category_mappings WHERE job_id = ? AND classifier_layer = 'deterministic'`).run(
            action.existingId,
          );
          for (const cat of classified.categories) {
            const catId = categoryMap.get(cat.name);
            if (catId) insertCatMapStmt.run(action.existingId, catId, cat.confidence);
          }
          for (const skill of classified.skills) {
            insertSkillStmt.run(action.existingId, skill);
          }

          changedJobs.push({
            jobId: action.existingId,
            jobVersionId,
            eventType: 'job_updated',
            job: { ...job, experienceLevel },
            categories: classified.categories.map((c) => c.name),
            skills: classified.skills,
            changes: action.changes,
          });
        }
      }
    });

    ingestTx();

    // Closure detection (only when fetch returned non-empty payload to prevent false closures on transient empty responses)
    let jobsClosed = 0;
    if (normalizedJobs.length > 0) {
      const sourceActiveJobs = db
        .prepare(`SELECT id, missed_scans_count, status FROM jobs WHERE source_id = ? AND status != 'closed'`)
        .all(sourceId) as Array<{ id: number; missed_scans_count: number; status: string }>;

      const { incrementMissedIds, closeJobIds } = evaluateMissingJobsForClosure(
        sourceActiveJobs.map((j) => ({
          id: j.id,
          missedScansCount: j.missed_scans_count,
          status: j.status,
        })),
        seenJobIds,
      );

      const incStmt = db.prepare(`UPDATE jobs SET missed_scans_count = missed_scans_count + 1 WHERE id = ?`);
      const closeStmt = db.prepare(
        `UPDATE jobs SET status = 'closed', missed_scans_count = missed_scans_count + 1, updated_at = ? WHERE id = ?`,
      );
      const closeTx = db.transaction(() => {
        for (const id of incrementMissedIds) incStmt.run(id);
        for (const id of closeJobIds) {
          closeStmt.run(nowIso, id);
          jobsClosed += 1;
        }
      });
      closeTx();
    }

    // Matching & Notification distribution for newly discovered / updated jobs
    if (changedJobs.length > 0) {
      const activeSubRows = db
        .prepare(
          `SELECT s.*, u.email AS user_email, np.repeat_notifications
           FROM subscriptions s
           JOIN users u ON u.id = s.user_id
           LEFT JOIN notification_preferences np ON np.user_id = s.user_id
           WHERE s.is_active = 1`,
        )
        .all() as RawSubscriptionRow[];

      const activeSubs = activeSubRows.map(hydrateSubscriptionRow);
      const upsertMatch = db.prepare(
        `INSERT INTO user_job_matches (user_id, subscription_id, job_id, job_version_id, match_score, match_reasons_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, subscription_id, job_id) DO UPDATE SET
           job_version_id = excluded.job_version_id,
           match_score = excluded.match_score,
           match_reasons_json = excluded.match_reasons_json,
           updated_at = excluded.updated_at`,
      );

      const previousById = new Map(existingSnapshots.map(row => [row.id, row]));
      for (const item of changedJobs) {
        const prior = previousById.get(item.jobId);
        if (item.eventType === 'job_updated' && prior?.sourceId === sourceId) {
          await notifyRecovery(db, prior, item);
        }
        for (const sub of activeSubs) {
          if (item.eventType === 'job_updated' && sub.notifyScope === 'new_only') {
            continue;
          }
          const evaluation = computeSubscriptionMatch(
            {
              title: item.job.title,
              companyName: item.job.companyName,
              location: item.job.location,
              department: item.job.department,
              description: item.job.description,
              requirements: item.job.requirements,
              workplaceType: item.job.workplaceType,
              employmentType: item.job.employmentType,
              experienceLevel: item.job.experienceLevel,
              categories: item.categories,
              skills: item.skills,
            },
            sub,
          );

          if (evaluation.matched) {
            upsertMatch.run(
              sub.userId,
              sub.id,
              item.jobId,
              item.jobVersionId,
              evaluation.score,
              JSON.stringify(evaluation.reasons),
              nowIso,
            );

            const eventType =
              item.eventType === 'job_updated'
                ? 'job_updated'
                : evaluation.score >= 85
                  ? 'high_match'
                  : 'new_match';

            const notifTitle =
              eventType === 'job_updated'
                ? `Updated role: ${item.job.title} at ${item.job.companyName}`
                : eventType === 'high_match'
                  ? `High match (${evaluation.score}%): ${item.job.title} at ${item.job.companyName}`
                  : `New match: ${item.job.title} at ${item.job.companyName}`;

            const notifMsg = `${item.job.location} · Matched subscription "${sub.roleTitle}" (${evaluation.score}% match). ${
              item.changes?.length ? `Changed fields: ${item.changes.join(', ')}.` : 'Discovered directly from official ATS.'
            }`;

            await dispatchJobNotification(db, {
              userId: sub.userId,
              userEmail: sub.userEmail,
              jobId: item.jobId,
              jobVersionId: item.jobVersionId,
              subscriptionId: sub.id,
              eventType,
              title: notifTitle,
              message: notifMsg,
              matchScore: evaluation.score,
              channels: sub.notifyChannels,
              repeatNotifications: sub.repeatNotifications,
            });

            // Auto-trigger agentic application pipeline for new matching jobs if candidate enabled it
            if (eventType === 'new_match' || eventType === 'high_match') {
              triggerAutoApplyIfEligible(db, {
                userId: sub.userId,
                jobId: item.jobId,
                subscriptionId: sub.id,
                matchScore: evaluation.score,
              }).catch(() => {});
            }
          }
        }
      }
    }

    const durationMs = Date.now() - startedMs;
    const completedIso = new Date().toISOString();

    db.prepare(
      `UPDATE crawl_runs
       SET status = 'completed', jobs_fetched = ?, jobs_new = ?, jobs_updated = ?, jobs_closed = ?,
           duration_ms = ?, completed_at = ?
       WHERE id = ?`,
    ).run(normalizedJobs.length, jobsNew, jobsUpdated, jobsClosed, durationMs, completedIso, crawlRunId);

    db.prepare(
      `UPDATE job_sources
       SET scan_health = 'healthy',
           consecutive_failures = 0,
           last_successful_scan_at = ?,
           last_discovered_job_at = CASE WHEN ? > 0 THEN ? ELSE last_discovered_job_at END,
           updated_at = ?
       WHERE id = ?`,
    ).run(completedIso, jobsNew, completedIso, completedIso, sourceId);

    const persistedJobCount = (
      db
        .prepare(`SELECT COUNT(*) AS c FROM jobs WHERE status != 'closed'`)
        .get() as { c: number }
    ).c;

    const upsertConfig = db.prepare(
      `INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    );
    upsertConfig.run('last_persisted_scan_at', completedIso, completedIso);
    upsertConfig.run('last_persisted_jobs_count', String(persistedJobCount), completedIso);
    upsertConfig.run('last_persisted_source_id', String(sourceId), completedIso);

    // Flush committed WAL frames into the main SQLite file so refreshed jobs survive restarts
    checkpointDatabase(db, 'PASSIVE');

    realtimeHub.broadcast('crawler_status', {
      sourceId,
      companyName: sourceRow.company_name,
      jobsFetched: normalizedJobs.length,
      jobsNew,
      jobsUpdated,
      jobsClosed,
      persisted: true,
      persistedJobCount,
    });

    return {
      crawlRunId,
      status: 'completed',
      jobsFetched: normalizedJobs.length,
      jobsNew,
      jobsUpdated,
      jobsClosed,
      persisted: true,
      persistedJobCount,
    };
  } catch (err) {
    const durationMs = Date.now() - startedMs;
    const completedIso = new Date().toISOString();
    const message = err instanceof Error ? err.message : 'Unexpected crawl error';

    db.prepare(
      `UPDATE crawl_runs SET status = 'failed', duration_ms = ?, error_message = ?, completed_at = ? WHERE id = ?`,
    ).run(durationMs, message, completedIso, crawlRunId);

    db.prepare(
      `INSERT INTO crawl_errors (source_id, crawl_run_id, error_type, message, created_at)
       VALUES (?, ?, 'fetch_error', ?, ?)`,
    ).run(sourceId, crawlRunId, message, completedIso);

    const prev = db
      .prepare(`SELECT consecutive_failures FROM job_sources WHERE id = ?`)
      .get(sourceId) as { consecutive_failures: number } | undefined;
    const failures = (prev?.consecutive_failures ?? 0) + 1;
    const health = failures >= 3 ? 'error' : 'degraded';

    db.prepare(
      `UPDATE job_sources SET scan_health = ?, consecutive_failures = ?, updated_at = ? WHERE id = ?`,
    ).run(health, failures, completedIso, sourceId);

    return {
      crawlRunId,
      status: 'failed',
      jobsFetched: 0,
      jobsNew: 0,
      jobsUpdated: 0,
      jobsClosed: 0,
      persisted: false,
      persistedJobCount: 0,
      errorMessage: message,
    };
  } finally {
    activeCrawlSources.delete(sourceId);
  }
}

export async function runCrawlBatch(
  db: Database.Database,
  sourceIds: number[],
  concurrency = 2,
): Promise<
  Array<{
    sourceId: number;
    status: string;
    jobsFetched: number;
    jobsNew: number;
    jobsUpdated: number;
    jobsClosed: number;
    persisted: boolean;
    errorMessage?: string;
  }>
> {
  const results: Array<{
    sourceId: number;
    status: string;
    jobsFetched: number;
    jobsNew: number;
    jobsUpdated: number;
    jobsClosed: number;
    persisted: boolean;
    errorMessage?: string;
  }> = [];
  const queue = [...sourceIds];

  async function worker() {
    while (queue.length > 0) {
      const id = queue.shift();
      if (id === undefined) break;
      try {
        const res = await runCrawlForSource(db, id);
        results.push({
          sourceId: id,
          status: res.status,
          jobsFetched: res.jobsFetched,
          jobsNew: res.jobsNew,
          jobsUpdated: res.jobsUpdated,
          jobsClosed: res.jobsClosed,
          persisted: res.persisted,
          errorMessage: res.errorMessage,
        });
      } catch (err) {
        results.push({
          sourceId: id,
          status: 'skipped',
          jobsFetched: 0,
          jobsNew: 0,
          jobsUpdated: 0,
          jobsClosed: 0,
          persisted: false,
          errorMessage: err instanceof Error ? err.message : 'Skipped',
        });
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, () => worker());
  await Promise.all(workers);

  const completedIso = new Date().toISOString();
  const persistedJobCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM jobs WHERE status != 'closed'`).get() as { c: number }
  ).c;
  const upsertConfig = db.prepare(
    `INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  );
  upsertConfig.run('last_persisted_scan_at', completedIso, completedIso);
  upsertConfig.run('last_persisted_jobs_count', String(persistedJobCount), completedIso);
  checkpointDatabase(db, 'TRUNCATE');

  return results;
}

export function stopBackgroundScheduler(): void {
  if (startupTimer) clearTimeout(startupTimer);
  if (schedulerTimer) clearInterval(schedulerTimer);
  startupTimer = null;
  schedulerTimer = null;
}

export function startBackgroundScheduler(db: Database.Database): void {
  if (schedulerTimer) return;
  const minutes = Number(process.env.CRAWL_INTERVAL_MINUTES || 15);
  const intervalMs = Number.isFinite(minutes) && minutes <= 2147483647 / 60000
    ? Math.max(5, minutes) * 60000
    : 15 * 60000;

  async function scanDueSources() {
    if (scheduledBatchRunning) return;
    scheduledBatchRunning = true;
    try {
      const due = db.prepare(
        `SELECT js.id
         FROM job_sources js
         JOIN companies c ON c.id = js.company_id
         WHERE js.is_active = 1 AND c.is_active = 1
           AND (js.last_successful_scan_at IS NULL
                OR (julianday('now') - julianday(js.last_successful_scan_at)) * 1440 >= c.monitoring_frequency_minutes)
         ORDER BY js.last_successful_scan_at ASC NULLS FIRST, js.id ASC`,
      ).all() as Array<{ id: number }>;

      // Limit parallel requests, not the number of sources served per cycle.
      if (due.length) await runCrawlBatch(db, due.map(source => source.id), 2);
    } catch (error) {
      console.error('Scheduled ATS crawl failed', error);
    } finally {
      scheduledBatchRunning = false;
    }
  }

  startupTimer = setTimeout(scanDueSources, 1500);
  schedulerTimer = setInterval(scanDueSources, intervalMs);
}
