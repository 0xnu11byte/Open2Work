import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import Database from 'better-sqlite3';
import { createDatabase, runMigrations } from '../db/database';
import { MAJOR_COMPANIES_CATALOG } from '../db/companyCatalog';
import { hashPassword, verifyPassword, signAccessToken, verifyAccessToken, validateSafeExternalUrl } from '../auth/security';
import { parseGreenhouseJob, parseLeverJob, parseAshbyJob, canonicalizeUrl } from './normalizer';
import { classifyJobDeterministic } from './classifier';
import { computeSubscriptionMatch } from './matcher';
import { evaluateDeduplication, evaluateMissingJobsForClosure } from './deduplicator';
import { dispatchJobNotification } from './notifications';
import { runCrawlForSource } from '../crawler/engine';
import {
  confirmManualPortalSubmit,
  enqueueAndRunApplicationAgent,
  submitUserAnswersAndResume,
} from '../agent/applicationAgent';
import { extractTextFromPdfBuffer } from '../agent/pdfResumeParser';
import type { Subscription } from '../../shared/types';

test('ATS adapters normalize Greenhouse, Lever, and Ashby payloads consistently', () => {
  const now = '2026-11-24T12:00:00.000Z';
  const ctx = { companyId: 1, companyName: 'Stripe', sourceUrl: 'https://boards-api.greenhouse.io/v1/boards/stripe/jobs' };

  const ghJob = parseGreenhouseJob(
    {
      id: 9001,
      title: 'Software Development Engineer I',
      location: { name: 'Seattle, WA (Hybrid)' },
      departments: [{ name: 'Core Infrastructure' }],
      content: '<p>Build distributed systems in Go and PostgreSQL.</p><p>Requirements: 0-2 years experience with TypeScript or Go.</p>',
      absolute_url: 'https://boards.greenhouse.io/stripe/jobs/9001?utm_source=linkedin',
      updated_at: '2026-11-24T10:00:00Z',
    },
    ctx,
    now,
  );
  assert.equal(ghJob.externalJobId, '9001');
  assert.equal(ghJob.workplaceType, 'hybrid');
  assert.equal(ghJob.experienceLevel, 'entry');
  assert.equal(canonicalizeUrl(ghJob.applicationUrl), 'https://boards.greenhouse.io/stripe/jobs/9001');

  const leverJob = parseLeverJob(
    {
      id: 'lev-42',
      text: 'Security Engineer — Detection & Response',
      categories: { location: 'Remote - US', commitment: 'Full-time', team: 'Security' },
      descriptionPlain: 'Build SIEM pipelines and Python automation on AWS.',
      hostedUrl: 'https://jobs.lever.co/palantir/lev-42',
      createdAt: 1732449600000,
    },
    { companyId: 2, companyName: 'Palantir', sourceUrl: 'https://api.lever.co/v0/postings/palantir' },
    now,
  );
  assert.equal(leverJob.workplaceType, 'remote');
  assert.equal(leverJob.employmentType, 'full_time');
  assert.ok(leverJob.postedAt?.startsWith('2024-11-24'));

  const ashbyJob = parseAshbyJob(
    {
      id: 'ash-77',
      title: 'Backend Engineer',
      location: 'San Francisco, CA',
      isRemote: true,
      employmentType: 'FullTime',
      descriptionPlain: 'Work on Node.js, Redis, and GraphQL APIs.',
      applyUrl: 'https://jobs.ashbyhq.com/linear/ash-77',
      publishedAt: '2026-11-23T08:00:00Z',
    },
    { companyId: 3, companyName: 'Linear', sourceUrl: 'https://api.ashbyhq.com/posting-api/job-board/linear' },
    now,
  );
  assert.equal(ashbyJob.workplaceType, 'remote');
  assert.equal(ashbyJob.externalJobId, 'ash-77');
});

test('Hybrid deterministic classifier classifies roles, respects exclusions, and extracts skills', () => {
  const sde1 = classifyJobDeterministic({
    title: 'Software Development Engineer I',
    description: 'Write backend services in Python, FastAPI, PostgreSQL, Docker, and Kubernetes.',
  });
  assert.ok(sde1.categories.some((c) => c.name === 'SDE I'));
  assert.equal(sde1.experienceLevel, 'entry');
  assert.ok(sde1.skills.includes('Python'));
  assert.ok(sde1.skills.includes('PostgreSQL'));

  const senior = classifyJobDeterministic({
    title: 'Senior Software Engineer',
    description: 'Lead backend microservices architecture.',
  });
  assert.equal(senior.categories.some((c) => c.name === 'SDE I'), false);
  assert.equal(senior.experienceLevel, 'senior');

  const sec = classifyJobDeterministic({
    title: 'Application Security Engineer',
    description: 'Conduct OWASP threat modeling and secure code reviews.',
  });
  assert.ok(sec.categories.some((c) => c.name === 'Application Security Engineer'));
  assert.ok(sec.skills.includes('OWASP'));
});

test('Subscription matcher scores relevant roles accurately and enforces exclusions', () => {
  const sub: Subscription = {
    id: 1,
    userId: 1,
    roleTitle: 'Software Development Engineer I',
    altTitleKeywords: ['SDE I', 'Software Engineer I', 'Junior Software Engineer', 'Backend Engineer I'],
    includeKeywords: ['Python', 'PostgreSQL', 'Distributed Systems'],
    excludeKeywords: ['Senior', 'Staff', 'Principal', 'Engineering Manager'],
    preferredLocations: ['Seattle', 'San Francisco'],
    workplacePreference: 'hybrid',
    experienceLevel: 'entry',
    preferredCompanies: ['Stripe'],
    excludedCompanies: ['BlockedCorp'],
    employmentType: 'full_time',
    minMatchScore: 55,
    notifyChannels: { inApp: true, email: true, browserPush: false },
    notifyFrequency: 'instant',
    notifyScope: 'new_and_updated',
    isActive: true,
    createdAt: '2026-11-24T00:00:00Z',
    updatedAt: '2026-11-24T00:00:00Z',
  };

  const goodMatch = computeSubscriptionMatch(
    {
      title: 'Software Engineer I - Backend',
      companyName: 'Stripe',
      location: 'Seattle, WA',
      department: 'Payments',
      description: 'Entry-level Python and PostgreSQL distributed systems role.',
      requirements: 'BS in CS',
      workplaceType: 'hybrid',
      employmentType: 'full_time',
      experienceLevel: 'entry',
      categories: ['SDE I', 'Backend Engineer'],
      skills: ['Python', 'PostgreSQL', 'Distributed Systems'],
    },
    sub,
  );
  assert.equal(goodMatch.matched, true);
  assert.ok(goodMatch.score >= 80, `Expected >= 80, got ${goodMatch.score}`);

  const excludedSenior = computeSubscriptionMatch(
    {
      title: 'Senior Software Engineer',
      companyName: 'Stripe',
      location: 'Seattle, WA',
      department: 'Payments',
      description: 'Python and PostgreSQL.',
      requirements: '',
      workplaceType: 'hybrid',
      employmentType: 'full_time',
      experienceLevel: 'senior',
      categories: ['Backend Engineer'],
      skills: ['Python'],
    },
    sub,
  );
  assert.equal(excludedSenior.matched, false);
  assert.equal(excludedSenior.score, 0);
  assert.ok(excludedSenior.excludedBy?.includes('Senior'));
});

test('Deduplication detects duplicates, updates, distinct locations, and multi-scan closure grace period', () => {
  const now = '2026-11-24T12:00:00Z';
  const ctx = { companyId: 1, companyName: 'Cloudflare', sourceUrl: 'https://boards-api.greenhouse.io/v1/boards/cloudflare/jobs' };

  const jobA = parseGreenhouseJob(
    { id: 101, title: 'Backend Engineer', location: { name: 'Austin, TX' }, content: 'Go and Redis', absolute_url: 'https://boards.greenhouse.io/cloudflare/jobs/101' },
    ctx,
    now,
  );
  const jobADifferentOffice = parseGreenhouseJob(
    { id: 102, title: 'Backend Engineer', location: { name: 'London, UK' }, content: 'Go and Redis', absolute_url: 'https://boards.greenhouse.io/cloudflare/jobs/102' },
    ctx,
    now,
  );
  const jobAUpdated = parseGreenhouseJob(
    { id: 101, title: 'Backend Engineer', location: { name: 'Austin, TX' }, content: 'Go, Redis, and Rust microservices', absolute_url: 'https://boards.greenhouse.io/cloudflare/jobs/101' },
    ctx,
    now,
  );

  const existing = [
    {
      id: 1,
      sourceId: 10,
      companyId: 1,
      externalJobId: '101',
      title: jobA.title,
      normalizedTitle: 'backend engineer',
      location: jobA.location,
      normalizedLocation: 'austin, tx',
      canonicalApplicationUrl: canonicalizeUrl(jobA.applicationUrl),
      description: jobA.description,
      requirements: jobA.requirements,
      contentHash: jobA.contentHash,
      status: 'active',
      missedScansCount: 0,
    },
  ];

  assert.equal(evaluateDeduplication(jobA, 10, existing).type, 'unchanged');
  assert.equal(evaluateDeduplication(jobADifferentOffice, 10, existing).type, 'insert');
  const upd = evaluateDeduplication(jobAUpdated, 10, existing);
  assert.equal(upd.type, 'update');
  if (upd.type === 'update') {
    assert.ok(upd.changes.includes('description'));
  }

  // Missing once -> increment missed count, DO NOT close yet
  const firstMiss = evaluateMissingJobsForClosure([{ id: 1, missedScansCount: 0, status: 'active' }], new Set());
  assert.deepEqual(firstMiss.incrementMissedIds, [1]);
  assert.deepEqual(firstMiss.closeJobIds, []);

  // Missing twice -> mark closed
  const secondMiss = evaluateMissingJobsForClosure([{ id: 1, missedScansCount: 1, status: 'active' }], new Set());
  assert.deepEqual(secondMiss.closeJobIds, [1]);
});

test('End-to-end ingestion, matching, notification idempotency, and security checks', async () => {
  // Security primitives
  const hash = hashPassword('Str0ngPass!123');
  assert.equal(verifyPassword('Str0ngPass!123', hash), true);
  assert.equal(verifyPassword('WrongPass', hash), false);

  const token = signAccessToken({ id: 7, email: 'eng@open2work.ai', isAdmin: true });
  const verified = verifyAccessToken(token);
  assert.equal(verified?.sub, 7);
  assert.equal(verified?.isAdmin, true);

  assert.equal(validateSafeExternalUrl('http://127.0.0.1:8080/admin').ok, false);
  assert.equal(validateSafeExternalUrl('http://169.254.169.254/latest/meta-data').ok, false);
  assert.equal(validateSafeExternalUrl('javascript:alert(1)').ok, false);
  assert.equal(validateSafeExternalUrl('https://boards-api.greenhouse.io/v1/boards/stripe/jobs').ok, true);

  // In-memory DB full pipeline test
  const db = createDatabase(':memory:');
  const userId = Number(
    db
      .prepare(`INSERT INTO users (email, password_hash, full_name, email_verified, onboarding_completed) VALUES (?, ?, ?, 1, 1)`)
      .run('candidate@example.com', hash, 'Avery Chen').lastInsertRowid,
  );
  const subId = Number(
    db
      .prepare(
        `INSERT INTO subscriptions (user_id, role_title, alt_title_keywords_json, include_keywords_json, exclude_keywords_json, min_match_score)
         VALUES (?, 'Software Development Engineer I', '["SDE I","Backend Engineer"]', '["Go","PostgreSQL"]', '["Senior","Staff"]', 45)`,
      )
      .run(userId).lastInsertRowid,
  );

  const firstSource = db.prepare(`SELECT id FROM job_sources ORDER BY id ASC LIMIT 1`).get() as { id: number };

  const scan1 = await runCrawlForSource(db, firstSource.id, {
    injectedRawJobs: [
      {
        id: 5001,
        title: 'Software Development Engineer I',
        location: { name: 'Remote - US' },
        content: '<p>Build Go and PostgreSQL APIs.</p>',
        absolute_url: 'https://boards.greenhouse.io/stripe/jobs/5001',
      },
      {
        id: 5002,
        title: 'Senior Staff Engineering Manager',
        location: { name: 'New York, NY' },
        content: '<p>Lead orgs.</p>',
        absolute_url: 'https://boards.greenhouse.io/stripe/jobs/5002',
      },
    ],
  });
  assert.equal(scan1.status, 'completed');
  assert.equal(scan1.jobsNew, 2);

  // Check only the SDE I job matched and triggered 1 notification
  const notifCount1 = (db.prepare(`SELECT COUNT(*) AS c FROM notifications WHERE user_id = ?`).get(userId) as { c: number }).c;
  assert.equal(notifCount1, 1);

  // Re-run identical scan -> 0 new, 0 duplicate notifications
  const scan2 = await runCrawlForSource(db, firstSource.id, {
    injectedRawJobs: [
      {
        id: 5001,
        title: 'Software Development Engineer I',
        location: { name: 'Remote - US' },
        content: '<p>Build Go and PostgreSQL APIs.</p>',
        absolute_url: 'https://boards.greenhouse.io/stripe/jobs/5001',
      },
      {
        id: 5002,
        title: 'Senior Staff Engineering Manager',
        location: { name: 'New York, NY' },
        content: '<p>Lead orgs.</p>',
        absolute_url: 'https://boards.greenhouse.io/stripe/jobs/5002',
      },
    ],
  });
  assert.equal(scan2.jobsNew, 0);
  assert.equal(scan2.jobsUpdated, 0);

  // Direct idempotency check on notification dispatcher
  const jobRow = db.prepare(`SELECT id FROM jobs WHERE external_job_id = '5001'`).get() as { id: number };
  const verRow = db.prepare(`SELECT id FROM job_versions WHERE job_id = ? ORDER BY id DESC LIMIT 1`).get(jobRow.id) as { id: number };
  const dupNotif = await dispatchJobNotification(db, {
    userId,
    userEmail: 'candidate@example.com',
    jobId: jobRow.id,
    jobVersionId: verRow.id,
    subscriptionId: subId,
    eventType: 'new_match',
    title: 'Duplicate test',
    message: 'Should be deduplicated',
    matchScore: 80,
    channels: { inApp: true, email: true, browserPush: false },
  });
  assert.equal(dupNotif.created, false);
  db.close();
});

test('Agentic application pipeline pauses for missing dossier info, learns answers into vault, and tailors resumes', async () => {
  const savedGeminiKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const db = createDatabase(':memory:');
  try {
    const userRes = db
      .prepare(`INSERT INTO users (email, password_hash, full_name, email_verified, onboarding_completed) VALUES (?, ?, ?, 1, 1)`)
      .run('agent.tester@example.com', hashPassword('SecurePass!99'), 'Riya Sharma');
    const userId = Number(userRes.lastInsertRowid);

    // Save master resume only (missing phone, address, 10th/12th CGPA, eligibility, notice period)
    db.prepare(
      `INSERT INTO candidate_dossier (user_id, master_resume_text, auto_apply_enabled, auto_tailor_resume, pause_for_missing_info, submit_mode)
       VALUES (?, ?, 1, 1, 1, 'review_first')`,
    ).run(userId, 'Backend Developer experienced in Python, FastAPI, PostgreSQL, Docker, and Distributed Systems.');

    const source = db.prepare(`SELECT id, company_id FROM job_sources WHERE ats_provider = 'ashby' LIMIT 1`).get() as {
      id: number;
      company_id: number;
    };
    const now = new Date().toISOString();
    const jobIns = db
      .prepare(
        `INSERT INTO jobs (
          source_id, company_id, external_job_id, title, normalized_title, location, normalized_location,
          description, requirements, application_url, canonical_application_url, source_url,
          first_seen_at, last_seen_at, last_modified_at, content_hash, status
        ) VALUES (?, ?, 'ag-job-1', 'SDE I - Backend Engineer', 'sde i backend engineer', 'Remote', 'remote',
          'Entry-level graduate software engineer role building Python and PostgreSQL APIs.',
          'Bachelor degree in Computer Science, strong fundamentals.',
          'https://jobs.ashbyhq.com/linear/ag-job-1', 'https://jobs.ashbyhq.com/linear/ag-job-1',
          'https://api.ashbyhq.com/posting-api/job-board/linear', ?, ?, ?, 'hash-ag-1', 'active')`,
      )
      .run(source.id, source.company_id, now, now, now);
    const jobId = Number(jobIns.lastInsertRowid);

    db.prepare(`INSERT INTO job_skills (job_id, skill) VALUES (?, 'Python'), (?, 'PostgreSQL'), (?, 'Go')`).run(
      jobId,
      jobId,
      jobId,
    );

    // Run 1: Should tailor resume & pause awaiting missing contact/address/10th/12th/eligibility
    const run1 = await enqueueAndRunApplicationAgent(db, {
      userId,
      jobId,
      matchScore: 88,
      triggerType: 'auto',
    });
    assert.equal(run1.status, 'awaiting_user_input');
    assert.ok(run1.tailoredResumeText.includes('SDE I - Backend Engineer'));
    assert.ok(run1.matchedSkills.includes('Python'));
    assert.ok(run1.missingSkills.includes('Go'));
    assert.ok(run1.missingQuestions.some((q) => q.key === 'tenth_score'));
    assert.ok(run1.missingQuestions.some((q) => q.key === 'twelfth_score'));
    assert.ok(run1.missingQuestions.some((q) => q.key === 'phone'));

    // Provide answers and save to vault memory
    const answers: Record<string, string> = {};
    for (const q of run1.missingQuestions) {
      if (q.key === 'tenth_score') answers[q.key] = '94%';
      else if (q.key === 'twelfth_score') answers[q.key] = '91%';
      else if (q.key === 'degree_score') answers[q.key] = '8.9 CGPA';
      else if (q.key === 'phone') answers[q.key] = '+91 9876543210';
      else if (q.key === 'address') answers[q.key] = '12 MG Road, Bengaluru, India';
      else if (q.key === 'linkedin_url') answers[q.key] = 'https://linkedin.com/in/riya-sharma';
      else if (q.key === 'work_authorized') answers[q.key] = 'Yes';
      else if (q.key === 'requires_sponsorship') answers[q.key] = 'No';
      else answers[q.key] = 'Immediate';
    }

    const run2 = await submitUserAnswersAndResume(db, {
      userId,
      applicationId: run1.id,
      answers,
      saveToDossier: true,
    });
    assert.equal(run2.status, 'ready_to_submit');
    assert.equal(run2.missingQuestions.length, 0);

    // Confirm submission logs receipt cleanly
    const confirmed = confirmManualPortalSubmit(db, userId, run1.id, 'ASHBY-9910');
    assert.equal(confirmed.status, 'submitted');
    assert.equal(confirmed.submissionReceipt, 'ASHBY-9910');

    // Verify answers were learned into Candidate Dossier for future auto-fill!
    const storedDossier = db
      .prepare(`SELECT phone, tenth_score, twelfth_score, degree_score FROM candidate_dossier WHERE user_id = ?`)
      .get(userId) as { phone: string; tenth_score: string; twelfth_score: string; degree_score: string };
    assert.equal(storedDossier.phone, '+91 9876543210');
    assert.equal(storedDossier.tenth_score, '94');
    assert.equal(storedDossier.twelfth_score, '91');
    assert.equal(storedDossier.degree_score, '8.9');

    // Second similar job should auto-fill EVERYTHING with zero missing questions!
    const job2Ins = db
      .prepare(
        `INSERT INTO jobs (
          source_id, company_id, external_job_id, title, normalized_title, location, normalized_location,
          description, requirements, application_url, canonical_application_url, source_url,
          first_seen_at, last_seen_at, last_modified_at, content_hash, status
        ) VALUES (?, ?, 'ag-job-2', 'Graduate Software Engineer', 'graduate software engineer', 'Remote', 'remote',
          'New grad role in Python and PostgreSQL.',
          'Bachelor degree required.',
          'https://jobs.ashbyhq.com/linear/ag-job-2', 'https://jobs.ashbyhq.com/linear/ag-job-2',
          'https://api.ashbyhq.com/posting-api/job-board/linear', ?, ?, ?, 'hash-ag-2', 'active')`,
      )
      .run(source.id, source.company_id, now, now, now);

    const job2Run = await enqueueAndRunApplicationAgent(db, {
      userId,
      jobId: Number(job2Ins.lastInsertRowid),
      matchScore: 91,
      triggerType: 'auto',
    });
    assert.equal(job2Run.status, 'ready_to_submit');
    assert.equal(job2Run.missingQuestions.length, 0);
    assert.equal(job2Run.answers.tenth_score, '94%');
    assert.equal(job2Run.answers.twelfth_score, '91%');
  } finally {
    if (savedGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = savedGeminiKey;
    db.close();
  }
});

test('PDF resume parser extracts text from FlateDecode + ToUnicode PDFs and rejects invalid/encrypted/scanned files', () => {
  // 1. FlateDecode content stream + ToUnicode CMap + kerning TJ array
  const contentStream = Buffer.from(
    'BT /F1 12 Tf 72 720 Td [(JORDAN) -200 (PARK)] TJ 0 -18 Td (Backend Software Engineer - Python & Go) Tj T* <00410042> Tj ET',
    'latin1',
  );
  const compressedContent = zlib.deflateSync(contentStream);
  const cmapStream = Buffer.from(
    'beginbfchar\n<0041> <0041>\n<0042> <0049>\nendbfchar',
    'latin1',
  );
  const compressedCmap = zlib.deflateSync(cmapStream);

  const flatePdf = Buffer.concat([
    Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>\nendobj\n4 0 obj\n<< /Filter /FlateDecode /Length ', 'latin1'),
    Buffer.from(String(compressedContent.length), 'latin1'),
    Buffer.from(' >>\nstream\n', 'latin1'),
    compressedContent,
    Buffer.from('\nendstream\nendobj\n5 0 obj\n<< /Filter /FlateDecode /Length ', 'latin1'),
    Buffer.from(String(compressedCmap.length), 'latin1'),
    Buffer.from(' >>\nstream\n', 'latin1'),
    compressedCmap,
    Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1'),
  ]);

  const parsed = extractTextFromPdfBuffer(flatePdf);
  assert.equal(parsed.pageCount, 1);
  assert.ok(parsed.text.includes('JORDAN PARK'));
  assert.ok(parsed.text.includes('Backend Software Engineer - Python & Go'));
  assert.ok(parsed.text.includes('AI'));

  // 2. Invalid non-PDF header
  assert.throws(() => extractTextFromPdfBuffer(Buffer.from('not a pdf file')), /Invalid PDF/);

  // 3. Encrypted PDF
  const encryptedPdf = Buffer.from('%PDF-1.7\n1 0 obj << /Encrypt 2 0 R >> endobj\n%%EOF', 'latin1');
  assert.throws(() => extractTextFromPdfBuffer(encryptedPdf), /password-protected|encrypted/i);

  // 4. Scanned / image-only PDF (no selectable text)
  const scannedPdf = Buffer.from(
    '%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n2 0 obj << /Subtype /Image >> stream\n\x00\x01\x02\nendstream endobj\n%%EOF',
    'latin1',
  );
  assert.throws(() => extractTextFromPdfBuffer(scannedPdf), /No selectable text/);
});

test('Company catalog seeds live ATS and portals, PDF migration upgrades legacy schema, and scan completion persists jobs to disk', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'o2w-persist-'));
  const tmpDbPath = path.join(tmpDir, 'test.db');

  try {
    // 1. Verify legacy candidate_dossier without PDF columns migrates cleanly
    const legacy = new Database(tmpDbPath);
    legacy.exec(`
      CREATE TABLE candidate_dossier (
        user_id INTEGER PRIMARY KEY,
        master_resume_text TEXT NOT NULL DEFAULT ''
      );
    `);
    runMigrations(legacy);
    const cols = new Set(
      (legacy.pragma('table_info(candidate_dossier)') as Array<{ name: string }>).map((c) => c.name),
    );
    assert.ok(cols.has('master_resume_pdf_name'));
    assert.ok(cols.has('master_resume_pdf_blob'));
    legacy.close();

    // 2. Initialize full DB (seeds SEED_COMPANIES + MAJOR_COMPANIES_CATALOG)
    const db = createDatabase(tmpDbPath);
    const totalCompanies = (db.prepare(`SELECT COUNT(*) AS c FROM companies`).get() as { c: number }).c;
    assert.ok(totalCompanies >= MAJOR_COMPANIES_CATALOG.length);

    const paytm = db
      .prepare(
        `SELECT c.name, js.ats_provider, js.is_active AS source_active
         FROM companies c JOIN job_sources js ON js.company_id = c.id
         WHERE c.slug = 'paytm'`,
      )
      .get() as { name: string; ats_provider: string; source_active: number };
    assert.equal(paytm.ats_provider, 'lever');
    assert.equal(paytm.source_active, 1);

    const groww = db
      .prepare(
        `SELECT c.name, js.ats_provider, js.is_active AS source_active
         FROM companies c JOIN job_sources js ON js.company_id = c.id
         WHERE c.slug = 'groww'`,
      )
      .get() as { name: string; ats_provider: string; source_active: number };
    assert.equal(groww.ats_provider, 'greenhouse');
    assert.equal(groww.source_active, 1);

    const google = db
      .prepare(
        `SELECT c.name, js.ats_provider, js.is_active AS source_active
         FROM companies c JOIN job_sources js ON js.company_id = c.id
         WHERE c.slug = 'google'`,
      )
      .get() as { name: string; ats_provider: string; source_active: number };
    assert.equal(google.ats_provider, 'custom');
    assert.equal(google.source_active, 0);

    // 3. Run scan, update job, close db, reopen fresh connection and assert refreshed jobs persisted
    const stripeSource = db
      .prepare(`SELECT id FROM job_sources WHERE ats_identifier = 'stripe' LIMIT 1`)
      .get() as { id: number };

    const scan1 = await runCrawlForSource(db, stripeSource.id, {
      injectedRawJobs: [
        {
          id: 10001,
          title: 'Backend Engineer',
          location: { name: 'Remote' },
          content: '<p>Build Node.js APIs.</p>',
          absolute_url: 'https://boards.greenhouse.io/stripe/jobs/10001',
          updated_at: '2026-12-01T10:00:00Z',
        },
      ],
    });
    assert.equal(scan1.status, 'completed');
    assert.equal(scan1.persisted, true);
    assert.equal(scan1.jobsNew, 1);

    const scan2 = await runCrawlForSource(db, stripeSource.id, {
      injectedRawJobs: [
        {
          id: 10001,
          title: 'Backend Engineer II',
          location: { name: 'Remote - India' },
          content: '<p>Build distributed Go and Node.js APIs.</p>',
          absolute_url: 'https://boards.greenhouse.io/stripe/jobs/10001',
          updated_at: '2026-12-02T10:00:00Z',
        },
      ],
    });
    assert.equal(scan2.status, 'completed');
    assert.equal(scan2.persisted, true);
    assert.equal(scan2.jobsUpdated, 1);
    db.close();

    // Open fresh readonly connection directly on disk file
    const reopened = new Database(tmpDbPath, { readonly: true });
    const job = reopened
      .prepare(`SELECT title, location, status FROM jobs WHERE external_job_id = '10001'`)
      .get() as { title: string; location: string; status: string };
    assert.equal(job.title, 'Backend Engineer II');
    assert.equal(job.location, 'Remote - India');
    assert.equal(job.status, 'updated');

    const persistedCount = reopened
      .prepare(`SELECT value FROM app_config WHERE key = 'last_persisted_jobs_count'`)
      .get() as { value: string };
    assert.equal(persistedCount.value, '1');
    reopened.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});


