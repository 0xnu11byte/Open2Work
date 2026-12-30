import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { createDatabase, runMigrations } from '../db/database';
import { createApiRouter } from '../routes/api';
import { signAccessToken } from '../auth/security';
import { runCrawlForSource } from '../crawler/engine';
import { minimumYears } from './recovery';

test('experience thresholds ignore preferences, ambiguity and alternatives', () => {
  assert.equal(minimumYears('Minimum 3 years of software engineering experience'), 3);
  assert.equal(minimumYears('0–2 years of experience required'), 0);
  assert.equal(minimumYears('1+ year of relevant experience'), 1);
  for (const text of ['Preferred qualifications:\n3+ years experience', '3+ years of experience or equivalent',
    '2 years of experience preferred', '3+ years experience. 5+ years experience.', 'No experience required',
    '1.5 years of experience required', 'We have 10 years of experience']) {
    assert.equal(minimumYears(text), null, text);
  }
});

test('saved role watches are private, opt-in and recover only on a crossing or reopening', async t => {
  const db = createDatabase(':memory:');
  runMigrations(db);
  const server = express().use(express.json()).use(createApiRouter(db)).listen(0, '127.0.0.1');
  t.after(() => { server.close(); db.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = 'http://127.0.0.1:' + address.port;
  function account(email: string) {
    const id = Number(db.prepare("INSERT INTO users(email,password_hash,full_name) VALUES (?, 'unused', 'Test')").run(email).lastInsertRowid);
    return { id, authorization: 'Bearer ' + signAccessToken({ id, email, isAdmin: false }) };
  }
  const a = account('a@example.com');
  const b = account('b@example.com');
  const source = db.prepare("SELECT id FROM job_sources WHERE ats_provider = 'greenhouse' LIMIT 1").pluck().get() as number;
  async function scan(content: string | null) {
    const result = await runCrawlForSource(db, source, { injectedRawJobs: [
      { id: 41, title: 'Designer', absolute_url: 'https://example.com/41' },
      ...(content === null ? [] : [{ id: 42, title: 'Engineer', content, absolute_url: 'https://example.com/42' }]),
    ] });
    assert.equal(result.status, 'completed', result.errorMessage);
  }
  await scan('4+ years of experience');
  const id = db.prepare("SELECT id FROM jobs WHERE external_job_id = '42'").pluck().get();
  const saved = base + '/saved-jobs/' + id;
  const headers = { authorization: a.authorization };
  const watch = async (years: number | null, authorization = a.authorization) =>
    (await fetch(saved + '/watch', { method: 'PATCH', headers: { authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ years }) })).status;
  assert.equal((await fetch(saved, { method: 'POST', headers })).status, 201);
  assert.equal(await watch(1, ''), 401);
  assert.equal(await watch(1, b.authorization), 404);
  assert.equal(await watch(-1), 400);
  assert.equal(await watch(1.5), 400);
  assert.equal(await watch(1), 200);
  db.prepare('INSERT INTO candidate_dossier(user_id, years_of_experience) VALUES (?, ?)').run(a.id, 'Fresher');
  const publicJob = await (await fetch(base + '/jobs/' + id)).json();
  assert.equal(publicJob.job.eligibility, undefined);
  const otherJob = await (await fetch(base + '/jobs/' + id, { headers: { authorization: b.authorization } })).json();
  assert.equal(otherJob.job.eligibility.find((item: { label: string }) => item.label === 'Experience').status, 'review');
  const list = await (await fetch(base + '/saved-jobs', { headers })).json();
  assert.equal(list.jobs[0].eligibility.find((item: { label: string }) => item.label === 'Experience').status, 'conflict');
  assert.equal(list.jobs[0].watchYears, 1);
  assert.equal(list.jobs[0].minimumYears, 4);
  db.prepare('INSERT INTO user_saved_jobs(user_id,job_id,watch_years) VALUES (?,?,0)').run(b.id, id);
  const alerts = () => db.prepare("SELECT user_id, message FROM notifications WHERE event_type='opportunity_recovery' ORDER BY id")
    .all() as Array<{user_id: number; message: string}>;
  await scan('2+ years of experience');
  assert.equal(alerts().length, 0);
  await scan('1+ year of experience');
  assert.equal(alerts().length, 0, 'watch threshold cannot override the Vault experience conflict');
  db.prepare("UPDATE candidate_dossier SET years_of_experience = '1' WHERE user_id = ?").run(a.id);
  await scan('2+ years of experience');
  await scan('1+ year of experience');
  await scan('1+ year of experience');
  assert.deepEqual(alerts().map(row => row.user_id), [a.id]);
  assert.match(alerts()[0].message, /from 2 to 1/);
  await scan(null);
  await scan(null);
  const closed = await (await fetch(base + '/notifications', { headers })).json();
  assert.equal(closed.notifications[0].applicationUrl, undefined);
  db.prepare('INSERT INTO notification_preferences(user_id,in_app_enabled) VALUES (?,0)').run(b.id);
  await scan('1+ year of experience');
  assert.deepEqual(alerts().map(row => row.user_id), [a.id, a.id]);
  assert.match(alerts()[1].message, /listed this role again/);
  assert.equal(await watch(null), 200);
  await scan('5+ years of experience');
  await scan('0+ years of experience');
  assert.equal(alerts().length, 2);
});
