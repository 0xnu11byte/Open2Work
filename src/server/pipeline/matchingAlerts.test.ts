import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { createDatabase } from '../db/database';
import { createApiRouter } from '../routes/api';
import { signAccessToken } from '../auth/security';
import { runCrawlForSource, recomputeMatchesForSubscription } from '../crawler/engine';
import { triggerAutoApplyIfEligible } from '../agent/applicationAgent';
import { upgradeEligibilityMatches } from './subscriptions';

function fixture() {
  const db = createDatabase(':memory:');
  const source = db.prepare("SELECT id FROM job_sources WHERE ats_provider='greenhouse' LIMIT 1").pluck().get() as number;
  function subscribe(id: number, country: string) {
    db.prepare("INSERT INTO users(id,email,password_hash,full_name) VALUES (?, ?, 'unused', 'Test')").run(id, id+'@example.com');
    db.prepare(`INSERT INTO subscriptions(id,user_id,role_title,min_match_score,notify_email,notify_scope,include_keywords_json)
      VALUES (?,?,'Backend Engineer',40,0,'new_only','["Python"]')`).run(id,id);
    db.prepare(`INSERT INTO candidate_dossier(user_id,address_country,degree_year,years_of_experience,requires_sponsorship)
      VALUES (?,?,'2027','Fresher',1)`).run(id,country);
  }
  async function scan(description: string) {
    const result = await runCrawlForSource(db, source, { injectedRawJobs: [{
      id: 11, title: 'Backend Engineer', location: { name: 'Remote' },
      content: 'Python. ' + description, absolute_url: 'https://example.com/jobs/11',
    }] });
    assert.equal(result.status, 'completed', result.errorMessage);
  }
  const matches = () => db.prepare('SELECT user_id FROM user_job_matches ORDER BY user_id').pluck().all();
  const alerts = () => db.prepare('SELECT user_id FROM notifications ORDER BY id').pluck().all();
  return { db, subscribe, scan, matches, alerts };
}

test('country conflicts suppress alerts and auto-apply while new-only subscriptions still refresh', async t => {
  const { db, subscribe, scan, matches, alerts } = fixture();
  t.after(() => db.close());
  subscribe(1,'India');
  subscribe(2,'USA');
  db.exec('UPDATE candidate_dossier SET auto_apply_enabled=1, auto_apply_min_score=30 WHERE user_id=1');
  await scan('Applicants must reside in the United States.');
  assert.deepEqual(matches(), [2]);
  assert.deepEqual(alerts(), [2]);
  assert.equal(db.prepare('SELECT COUNT(*) FROM job_applications').pluck().get(), 0);
  const jobId = db.prepare('SELECT id FROM jobs').pluck().get() as number;
  assert.equal(await triggerAutoApplyIfEligible(db, { userId: 1, jobId, subscriptionId: 1, matchScore: 99 }), false);
  assert.equal(recomputeMatchesForSubscription(db, 1).matchedCount, 0);
  await scan('Applicants must reside in India.');
  assert.deepEqual(matches(), [1]);
  assert.deepEqual(alerts(), [2]);
  await scan('Remote team. Location to be confirmed.');
  assert.deepEqual(matches(), [1,2]);
  assert.deepEqual(alerts(), [2]);
});

test('updated job alerts and persisted matches honor all four checks and keep unknowns', async t => {
  const { db, subscribe, scan, matches, alerts } = fixture();
  t.after(() => db.close());
  subscribe(1, 'India');
  db.exec("UPDATE subscriptions SET notify_scope='new_and_updated'");
  await scan('Remote team.');
  assert.deepEqual(matches(), [1]);
  for (const requirement of ['US only', 'Class of 2028 only', '2+ years of experience', 'No visa sponsorship.']) {
    await scan(requirement);
    assert.deepEqual(matches(), [], requirement);
    assert.deepEqual(alerts(), [1]);
  }
  await scan('Experience preferred. Sponsorship may be available.');
  assert.deepEqual(matches(), [1]);
  assert.deepEqual(alerts(), [1,1]);
});

test('upgrade and authenticated Vault edits silently rebuild only relevant matches', async t => {
  const { db, subscribe, scan, matches, alerts } = fixture();
  subscribe(1, 'USA');
  subscribe(2, 'USA');
  await scan('Must reside in the United States.');
  db.exec("UPDATE candidate_dossier SET address_country='India' WHERE user_id=1");
  upgradeEligibilityMatches(db);
  upgradeEligibilityMatches(db);
  assert.deepEqual(matches(), [2]);
  const server = express().use(express.json()).use(createApiRouter(db)).listen(0, '127.0.0.1');
  t.after(() => { server.close(); db.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const authorization = 'Bearer ' + signAccessToken({ id:1, email:'1@example.com', isAdmin:false });
  for (const addressCountry of ['USA','India']) {
    const res: Response = await fetch('http://127.0.0.1:' + address.port + '/dossier', {
      method:'PUT', headers: { authorization, 'Content-Type':'application/json' }, body: JSON.stringify({ addressCountry }),
    });
    assert.equal(res.status, 200, await res.text());
    assert.deepEqual(matches(), addressCountry === 'USA' ? [1,2] : [2]);
    assert.deepEqual(alerts(), [1,2]);
  }
});

test('rebuilding scans past 400 jobs and excludes conflicts on later pages without alerts', async t => {
  const { db, subscribe, alerts } = fixture();
  t.after(() => db.close());
  subscribe(1, 'India');
  const source = db.prepare("SELECT id FROM job_sources WHERE ats_provider='greenhouse' LIMIT 1").pluck().get() as number;
  db.exec('UPDATE subscriptions SET is_active=0');
  const result = await runCrawlForSource(db, source, {
    injectedRawJobs: Array.from({ length: 502 }, (_, i) => ({
      id: i + 1, title: 'Backend Engineer ' + i, absolute_url: 'https://example.com/jobs/' + i,
      content: i === 500 ? 'Python. Remote - US only.' : 'Python.',
    })),
  });
  assert.equal(result.jobsNew, 502);
  db.exec('UPDATE subscriptions SET is_active=1');
  assert.equal(recomputeMatchesForSubscription(db, 1).matchedCount, 501);
  assert.equal(db.prepare("SELECT COUNT(*) FROM user_job_matches m JOIN jobs j ON j.id=m.job_id WHERE j.external_job_id='501'").pluck().get(), 0);
  assert.deepEqual(alerts(), []);
});
