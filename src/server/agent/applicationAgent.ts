import { hasEligibilityConflict } from '../pipeline/eligibility';
import { profileReader } from '../pipeline/subscriptions';
import type Database from 'better-sqlite3';
import type {
  ApplicationQuestion,
  ApplicationStatus,
  ApplicationStepLog,
  AtsProvider,
  JobApplicationRecord,
} from '../../shared/types';
import { sanitizeHrefUrl } from '../auth/security';
import { realtimeHub } from '../realtime/events';
import { dispatchJobNotification } from '../pipeline/notifications';
import {
  applyAnswersToDossierIfMapped,
  getCandidateDossier,
  getCustomAnswers,
  resolveAnswerFromDossier,
} from './dossier';
import { inspectJobApplicationForm } from './formInspector';
import { tailorResumeForJob } from './resumeTailor';

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function hydrateApplicationRow(row: Record<string, unknown>): JobApplicationRecord {
  return {
    id: Number(row.id),
    userId: Number(row.user_id),
    jobId: Number(row.job_id),
    subscriptionId: row.subscription_id ? Number(row.subscription_id) : null,
    status: String(row.status) as ApplicationStatus,
    triggerType: String(row.trigger_type) === 'auto' ? 'auto' : 'manual',
    matchScore: row.match_score !== null && row.match_score !== undefined ? Number(row.match_score) : null,
    tailoringMode: row.tailoring_mode
      ? (String(row.tailoring_mode) as 'gemini_ai' | 'deterministic_template')
      : null,
    atsScore: row.ats_score !== null && row.ats_score !== undefined ? Number(row.ats_score) : null,
    tailoredResumeText: String(row.tailored_resume_text ?? ''),
    tailoredSummary: String(row.tailored_summary ?? ''),
    coverNote: String(row.cover_note ?? ''),
    matchedSkills: safeParseJson<string[]>(String(row.matched_skills_json ?? '[]'), []),
    missingSkills: safeParseJson<string[]>(String(row.missing_skills_json ?? '[]'), []),
    changesApplied: safeParseJson<string[]>(String(row.changes_applied_json ?? '[]'), []),
    formSource: String(row.form_source ?? 'standard_profile') as JobApplicationRecord['formSource'],
    questions: safeParseJson<ApplicationQuestion[]>(String(row.questions_json ?? '[]'), []),
    missingQuestions: safeParseJson<ApplicationQuestion[]>(String(row.missing_questions_json ?? '[]'), []),
    answers: safeParseJson<Record<string, string>>(String(row.answers_json ?? '{}'), {}),
    stepsLog: safeParseJson<ApplicationStepLog[]>(String(row.steps_log_json ?? '[]'), []),
    submissionMode: row.submission_mode
      ? (String(row.submission_mode) as JobApplicationRecord['submissionMode'])
      : null,
    submissionReceipt: row.submission_receipt ? String(row.submission_receipt) : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    submittedAt: row.submitted_at ? String(row.submitted_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    jobTitle: String(row.job_title ?? ''),
    companyName: String(row.company_name ?? ''),
    location: String(row.location ?? ''),
    atsProvider: String(row.ats_provider ?? 'custom') as AtsProvider,
    applicationUrl: sanitizeHrefUrl(String(row.application_url ?? '')),
  };
}

export function getApplicationById(
  db: Database.Database,
  applicationId: number,
  userId?: number,
): JobApplicationRecord | null {
  const row = db
    .prepare(
      `SELECT ja.*, j.title AS job_title, j.location, j.application_url, c.name AS company_name, c.ats_provider
       FROM job_applications ja
       JOIN jobs j ON j.id = ja.job_id
       JOIN companies c ON c.id = j.company_id
       WHERE ja.id = ? ${userId ? 'AND ja.user_id = ?' : ''}`,
    )
    .get(...(userId ? [applicationId, userId] : [applicationId])) as Record<string, unknown> | undefined;
  return row ? hydrateApplicationRow(row) : null;
}

export function listUserApplications(db: Database.Database, userId: number): JobApplicationRecord[] {
  const rows = db
    .prepare(
      `SELECT ja.*, j.title AS job_title, j.location, j.application_url, c.name AS company_name, c.ats_provider
       FROM job_applications ja
       JOIN jobs j ON j.id = ja.job_id
       JOIN companies c ON c.id = j.company_id
       WHERE ja.user_id = ?
       ORDER BY ja.updated_at DESC
       LIMIT 100`,
    )
    .all(userId) as Array<Record<string, unknown>>;
  return rows.map(hydrateApplicationRow);
}

export function countSubmittedToday(db: Database.Database, userId: number): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS c FROM job_applications
       WHERE user_id = ?
         AND status IN ('submitted', 'handoff_required')
         AND updated_at >= strftime('%Y-%m-%dT00:00:00.000Z', 'now')`,
    )
    .get(userId) as { c: number };
  return row.c;
}

function appendStep(
  db: Database.Database,
  applicationId: number,
  steps: ApplicationStepLog[],
  entry: Omit<ApplicationStepLog, 'timestamp'>,
): ApplicationStepLog[] {
  const next: ApplicationStepLog[] = [...steps, { ...entry, timestamp: new Date().toISOString() }];
  db.prepare(`UPDATE job_applications SET steps_log_json = ?, updated_at = ? WHERE id = ?`).run(
    JSON.stringify(next),
    new Date().toISOString(),
    applicationId,
  );
  return next;
}

function emitAppUpdate(db: Database.Database, userId: number, applicationId: number): void {
  const app = getApplicationById(db, applicationId, userId);
  if (app) {
    realtimeHub.emitToUser(userId, 'application_updated', {
      applicationId: app.id,
      jobId: app.jobId,
      status: app.status,
      jobTitle: app.jobTitle,
      companyName: app.companyName,
      missingCount: app.missingQuestions.length,
    });
  }
}

export async function enqueueAndRunApplicationAgent(
  db: Database.Database,
  params: {
    userId: number;
    jobId: number;
    subscriptionId?: number | null;
    matchScore?: number | null;
    triggerType: 'auto' | 'manual';
  },
): Promise<JobApplicationRecord> {
  const nowIso = new Date().toISOString();

  // Check if an application record already exists for this user + job
  const existing = db
    .prepare(`SELECT id, status FROM job_applications WHERE user_id = ? AND job_id = ?`)
    .get(params.userId, params.jobId) as { id: number; status: string } | undefined;

  let applicationId: number;
  if (existing) {
    applicationId = existing.id;
    // If already submitted in auto mode, skip re-running
    if (params.triggerType === 'auto' && ['submitted', 'handoff_required', 'awaiting_user_input', 'ready_to_submit'].includes(existing.status)) {
      return getApplicationById(db, applicationId, params.userId)!;
    }
  } else {
    const initialLog: ApplicationStepLog[] = [
      {
        step: 'Queued by Agent',
        status: 'ok',
        detail:
          params.triggerType === 'auto'
            ? `Auto-triggered on real-time match (${params.matchScore ?? 'N/A'}% fit)`
            : 'Started manually by candidate',
        timestamp: nowIso,
      },
    ];
    const ins = db
      .prepare(
        `INSERT INTO job_applications (
          user_id, job_id, subscription_id, status, trigger_type, match_score, steps_log_json, created_at, updated_at
        ) VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, ?)`,
      )
      .run(
        params.userId,
        params.jobId,
        params.subscriptionId ?? null,
        params.triggerType,
        params.matchScore ?? null,
        JSON.stringify(initialLog),
        nowIso,
        nowIso,
      );
    applicationId = Number(ins.lastInsertRowid);
  }

  emitAppUpdate(db, params.userId, applicationId);
  return processApplicationAgent(db, applicationId, params.userId);
}

export async function processApplicationAgent(
  db: Database.Database,
  applicationId: number,
  userId: number,
): Promise<JobApplicationRecord> {
  const row = db
    .prepare(
      `SELECT ja.*, j.title AS job_title, j.description, j.requirements, j.external_job_id,
              j.application_url, c.name AS company_name, c.ats_provider, c.ats_identifier
       FROM job_applications ja
       JOIN jobs j ON j.id = ja.job_id
       JOIN companies c ON c.id = j.company_id
       WHERE ja.id = ? AND ja.user_id = ?`,
    )
    .get(applicationId, userId) as Record<string, unknown> | undefined;

  if (!row) {
    throw new Error('Application record not found.');
  }

  const jobId = Number(row.job_id);
  const jobTitle = String(row.job_title);
  const companyName = String(row.company_name);
  const atsProvider = String(row.ats_provider) as AtsProvider;
  const atsIdentifier = String(row.ats_identifier);
  const externalJobId = String(row.external_job_id);
  const jobDescription = String(row.description ?? '');
  const jobRequirements = String(row.requirements ?? '');
  const existingAnswers = safeParseJson<Record<string, string>>(String(row.answers_json ?? '{}'), {});
  let steps = safeParseJson<ApplicationStepLog[]>(String(row.steps_log_json ?? '[]'), []);

  const dossier = getCandidateDossier(db, userId);
  const customAnswers = getCustomAnswers(db, userId);

  try {
    // STEP 1: Inspect live ATS form schema or infer required fields
    db.prepare(`UPDATE job_applications SET status = 'inspecting_form', error_message = NULL, updated_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      applicationId,
    );
    emitAppUpdate(db, userId, applicationId);

    const inspected = await inspectJobApplicationForm({
      atsProvider,
      atsIdentifier,
      externalJobId,
      title: jobTitle,
      description: jobDescription,
      requirements: jobRequirements,
    });

    const sourceLabel =
      inspected.formSource === 'ats_live_form'
        ? 'Live ATS form questions fetched'
        : 'Inferred from job description & standard profile';
    steps = appendStep(db, applicationId, steps, {
      step: 'Form Inspection',
      status: 'ok',
      detail: `${sourceLabel} (${inspected.questions.length} fields identified)`,
    });

    // STEP 2: Tailor resume & draft cover note
    let tailoredResumeText = String(row.tailored_resume_text ?? '');
    let tailoredSummary = String(row.tailored_summary ?? '');
    let coverNote = String(row.cover_note ?? '');
    let tailoringMode = row.tailoring_mode ? String(row.tailoring_mode) : null;
    let atsScore = row.ats_score !== null && row.ats_score !== undefined ? Number(row.ats_score) : null;
    let matchedSkills = safeParseJson<string[]>(String(row.matched_skills_json ?? '[]'), []);
    let missingSkills = safeParseJson<string[]>(String(row.missing_skills_json ?? '[]'), []);
    let changesApplied = safeParseJson<string[]>(String(row.changes_applied_json ?? '[]'), []);

    if (dossier.autoTailorResume || !tailoredResumeText) {
      db.prepare(`UPDATE job_applications SET status = 'tailoring_resume', updated_at = ? WHERE id = ?`).run(
        new Date().toISOString(),
        applicationId,
      );
      emitAppUpdate(db, userId, applicationId);

      const jobSkills = (
        db.prepare(`SELECT skill FROM job_skills WHERE job_id = ?`).all(jobId) as Array<{ skill: string }>
      ).map((r) => r.skill);

      const tailored = await tailorResumeForJob({
        dossier,
        jobTitle,
        companyName,
        jobDescription,
        jobRequirements,
        jobSkills,
      });

      tailoredResumeText = tailored.tailoredText;
      tailoredSummary = tailored.summary;
      coverNote = tailored.coverNote;
      tailoringMode = tailored.mode;
      atsScore = tailored.atsScore;
      matchedSkills = tailored.highlightedSkills;
      missingSkills = tailored.missingSkills;
      changesApplied = tailored.changesApplied;

      db.prepare(
        `INSERT INTO tailored_resumes (user_id, job_id, application_id, mode, ats_score, tailored_text, cover_note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        userId,
        jobId,
        applicationId,
        tailored.mode,
        tailored.atsScore,
        tailored.tailoredText,
        tailored.coverNote,
        new Date().toISOString(),
      );

      steps = appendStep(db, applicationId, steps, {
        step: 'Resume Tailoring',
        status: 'ok',
        detail: `${
          tailored.mode === 'gemini_ai' ? 'Gemini AI tailored' : 'Rule-based template tailored'
        } resume (${tailored.atsScore}% ATS keyword alignment)`,
      });
    }

    // STEP 3: Auto-fill answers from Candidate Dossier + Q&A Memory Bank
    const resolvedAnswers: Record<string, string> = { ...existingAnswers };
    const missingQuestions: ApplicationQuestion[] = [];
    const hydratedQuestions: ApplicationQuestion[] = inspected.questions.map((q) => {
      const value = resolveAnswerFromDossier(q, dossier, customAnswers, resolvedAnswers);
      if (value) {
        resolvedAnswers[q.key] = value;
      } else if (q.required) {
        missingQuestions.push(q);
      }
      return { ...q, value };
    });

    // Prompt user if required answers are missing
    if (missingQuestions.length > 0 && dossier.pauseForMissingInfo) {
      steps = appendStep(db, applicationId, steps, {
        step: 'Missing Information Check',
        status: 'waiting',
        detail: `Paused — needs ${missingQuestions.length} required detail(s): ${missingQuestions
          .slice(0, 4)
          .map((q) => q.label)
          .join(', ')}`,
      });

      db.prepare(
        `UPDATE job_applications SET
          status = 'awaiting_user_input',
          tailoring_mode = ?, ats_score = ?, tailored_resume_text = ?, tailored_summary = ?,
          cover_note = ?, matched_skills_json = ?, missing_skills_json = ?, changes_applied_json = ?,
          form_source = ?, questions_json = ?, missing_questions_json = ?, answers_json = ?,
          updated_at = ?
         WHERE id = ?`,
      ).run(
        tailoringMode,
        atsScore,
        tailoredResumeText,
        tailoredSummary,
        coverNote,
        JSON.stringify(matchedSkills),
        JSON.stringify(missingSkills),
        JSON.stringify(changesApplied),
        inspected.formSource,
        JSON.stringify(hydratedQuestions),
        JSON.stringify(missingQuestions),
        JSON.stringify(resolvedAnswers),
        new Date().toISOString(),
        applicationId,
      );

      await dispatchJobNotification(db, {
        userId,
        userEmail: dossier.email,
        jobId,
        jobVersionId: null,
        subscriptionId: row.subscription_id ? Number(row.subscription_id) : null,
        eventType: 'agent_action_required',
        title: `Agent needs ${missingQuestions.length} detail(s) for ${jobTitle} at ${companyName}`,
        message: `Please provide: ${missingQuestions.map((q) => q.label).join(', ')} to complete your tailored application packet.`,
        matchScore: row.match_score !== null ? Number(row.match_score) : null,
        channels: { inApp: true, email: false, browserPush: false },
        repeatNotifications: false,
      });

      emitAppUpdate(db, userId, applicationId);
      return getApplicationById(db, applicationId, userId)!;
    }

    // STEP 4: All required info resolved — either hold for review or execute auto-submit / handoff
    const nextStatus: ApplicationStatus =
      dossier.submitMode === 'review_first' ? 'ready_to_submit' : 'handoff_required';

    const finalDetail =
      nextStatus === 'ready_to_submit'
        ? 'All fields populated and resume tailored. Ready for your 1-click approval.'
        : 'All required fields populated and tailored resume packet finalized. Official ATS requires browser CAPTCHA/portal confirmation to transmit.';

    steps = appendStep(db, applicationId, steps, {
      step: nextStatus === 'ready_to_submit' ? 'Ready for Review' : 'Portal Packet Finalized',
      status: 'ok',
      detail: finalDetail,
    });

    const submissionMode = nextStatus === 'handoff_required' ? 'official_portal_handoff' : null;
    const submissionReceipt =
      nextStatus === 'handoff_required'
        ? `PKT-${applicationId}-${Date.now().toString(36).toUpperCase()}`
        : null;

    db.prepare(
      `UPDATE job_applications SET
        status = ?,
        tailoring_mode = ?, ats_score = ?, tailored_resume_text = ?, tailored_summary = ?,
        cover_note = ?, matched_skills_json = ?, missing_skills_json = ?, changes_applied_json = ?,
        form_source = ?, questions_json = ?, missing_questions_json = '[]', answers_json = ?,
        submission_mode = ?, submission_receipt = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      nextStatus,
      tailoringMode,
      atsScore,
      tailoredResumeText,
      tailoredSummary,
      coverNote,
      JSON.stringify(matchedSkills),
      JSON.stringify(missingSkills),
      JSON.stringify(changesApplied),
      inspected.formSource,
      JSON.stringify(hydratedQuestions),
      JSON.stringify(resolvedAnswers),
      submissionMode,
      submissionReceipt,
      new Date().toISOString(),
      applicationId,
    );

    await dispatchJobNotification(db, {
      userId,
      userEmail: dossier.email,
      jobId,
      jobVersionId: null,
      subscriptionId: row.subscription_id ? Number(row.subscription_id) : null,
      eventType: 'agent_ready',
      title: `Application packet ready: ${jobTitle} at ${companyName}`,
      message: `Tailored resume (${atsScore ?? 0}% ATS score) and all ${hydratedQuestions.length} form fields are prepared.`,
      matchScore: row.match_score !== null ? Number(row.match_score) : null,
      channels: { inApp: true, email: false, browserPush: false },
      repeatNotifications: false,
    });

    emitAppUpdate(db, userId, applicationId);
    return getApplicationById(db, applicationId, userId)!;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Agent processing error';
    steps = appendStep(db, applicationId, steps, {
      step: 'Agent Error',
      status: 'error',
      detail: message,
    });
    db.prepare(
      `UPDATE job_applications SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?`,
    ).run(message, new Date().toISOString(), applicationId);
    emitAppUpdate(db, userId, applicationId);
    return getApplicationById(db, applicationId, userId)!;
  }
}

export async function submitUserAnswersAndResume(
  db: Database.Database,
  params: {
    userId: number;
    applicationId: number;
    answers: Record<string, string>;
    saveToDossier: boolean;
  },
): Promise<JobApplicationRecord> {
  const existing = getApplicationById(db, params.applicationId, params.userId);
  if (!existing) {
    throw new Error('Application not found.');
  }

  const mergedAnswers: Record<string, string> = { ...existing.answers };
  for (const [k, v] of Object.entries(params.answers)) {
    if (typeof v === 'string' && v.trim()) {
      mergedAnswers[k] = v.trim();
    }
  }

  if (params.saveToDossier) {
    applyAnswersToDossierIfMapped(db, params.userId, existing.questions, params.answers, true);
  }

  const nextSteps = appendStep(db, existing.id, existing.stepsLog, {
    step: 'Candidate Provided Answers',
    status: 'ok',
    detail: `Saved ${Object.keys(params.answers).length} response(s)${
      params.saveToDossier ? ' and remembered in Candidate Vault' : ''
    }`,
  });

  db.prepare(
    `UPDATE job_applications SET answers_json = ?, steps_log_json = ?, updated_at = ? WHERE id = ?`,
  ).run(JSON.stringify(mergedAnswers), JSON.stringify(nextSteps), new Date().toISOString(), existing.id);

  return processApplicationAgent(db, existing.id, params.userId);
}

export function confirmManualPortalSubmit(
  db: Database.Database,
  userId: number,
  applicationId: number,
  receiptNote?: string,
): JobApplicationRecord {
  const existing = getApplicationById(db, applicationId, userId);
  if (!existing) {
    throw new Error('Application not found.');
  }
  const nowIso = new Date().toISOString();
  const receipt =
    receiptNote?.trim() || existing.submissionReceipt || `CONF-${applicationId}-${Date.now().toString(36).toUpperCase()}`;
  const steps = appendStep(db, applicationId, existing.stepsLog, {
    step: 'Application Submitted',
    status: 'ok',
    detail: `Confirmed submitted on official ${existing.companyName} portal (Receipt: ${receipt})`,
  });

  db.prepare(
    `UPDATE job_applications
     SET status = 'submitted', submission_mode = 'manual_confirmed', submission_receipt = ?,
         submitted_at = ?, steps_log_json = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`,
  ).run(receipt, nowIso, JSON.stringify(steps), nowIso, applicationId, userId);

  emitAppUpdate(db, userId, applicationId);
  return getApplicationById(db, applicationId, userId)!;
}

export async function triggerAutoApplyIfEligible(
  db: Database.Database,
  params: {
    userId: number;
    jobId: number;
    subscriptionId: number;
    matchScore: number;
  },
): Promise<boolean> {
  const dossier = getCandidateDossier(db, params.userId);
  if (!dossier.autoApplyEnabled) return false;
  // The profile may have changed while a notification was being delivered.
  const job = db.prepare("SELECT description, location FROM jobs WHERE id = ? AND status != 'closed'")
    .get(params.jobId) as { description: string; location: string } | undefined;
  if (!job || hasEligibilityConflict(job, profileReader(db)(params.userId))) return false;
  if (params.matchScore < dossier.autoApplyMinScore) return false;
  if (countSubmittedToday(db, params.userId) >= dossier.dailyApplicationCap) return false;

  const already = db
    .prepare(`SELECT id FROM job_applications WHERE user_id = ? AND job_id = ?`)
    .get(params.userId, params.jobId);
  if (already) return false;

  // Fire-and-forget so crawler stays fast
  enqueueAndRunApplicationAgent(db, {
    userId: params.userId,
    jobId: params.jobId,
    subscriptionId: params.subscriptionId,
    matchScore: params.matchScore,
    triggerType: 'auto',
  }).catch(() => {});

  return true;
}
