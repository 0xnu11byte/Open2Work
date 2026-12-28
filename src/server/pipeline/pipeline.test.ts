import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from '../db/database';
import { hashPassword, verifyPassword, signAccessToken, verifyAccessToken, validateSafeExternalUrl } from '../auth/security';
import { parseGreenhouseJob, parseLeverJob, parseAshbyJob, canonicalizeUrl } from './normalizer';
import { classifyJobDeterministic } from './classifier';
import { computeSubscriptionMatch } from './matcher';
import { evaluateDeduplication, evaluateMissingJobsForClosure } from './deduplicator';
import { dispatchJobNotification } from './notifications';
import { runCrawlForSource } from '../crawler/engine';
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
