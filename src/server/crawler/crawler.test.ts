import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createDatabase } from '../db/database';
import { getJobSourceAdapter } from './adapters';
import { runCrawlForSource, startBackgroundScheduler, stopBackgroundScheduler } from './engine';

const jobs = Array.from({ length: 251 }, (_, i) => ({
  id: i + 1,
  title: 'Software Engineer ' + (i + 1),
  location: { name: 'London' },
  absolute_url: 'https://boards.greenhouse.io/example/jobs/' + (i + 1),
}));

for (const [provider, sourceUrl, payload] of [
  ['greenhouse', 'https://boards-api.greenhouse.io/jobs', { jobs }],
  ['lever', 'https://api.lever.co/jobs', jobs],
  ['ashby', 'https://api.ashbyhq.com/jobs', { jobs }],
  ['workday', 'https://example.myworkdayjobs.com/jobs', { jobPostings: jobs }],
  ['workday', 'https://example.myworkdayjobs.com/jobs', { jobs }],
  ['custom', 'https://example.com/jobs', jobs],
  ['custom', 'https://example.com/jobs', { jobs }],
] as const) {
  test(provider + ' preserves all 251 jobs (' + (Array.isArray(payload) ? 'array' : Object.keys(payload)[0]) + ')', async t => {
    t.mock.method(globalThis, 'fetch', async () => Response.json(payload));
    const rows = await getJobSourceAdapter(provider).fetchJobs({
      sourceId: 1, companyId: 1, companyName: 'Example', atsIdentifier: 'example', atsProvider: provider, sourceUrl,
    });
    assert.equal(rows.length, jobs.length);
    assert.deepEqual(rows.at(-1), jobs.at(-1));
  });
}

test('rescanning a large board keeps the last job active without duplicates', async t => {
  const db = createDatabase(':memory:');
  t.after(() => db.close());
  t.mock.method(globalThis, 'fetch', async () => Response.json({ jobs }));
  const source = db.prepare("SELECT id FROM job_sources WHERE ats_provider = 'greenhouse' LIMIT 1").get() as { id: number };
  const first = await runCrawlForSource(db, source.id);
  assert.equal(first.jobsNew, jobs.length, first.errorMessage);
  const second = await runCrawlForSource(db, source.id);
  assert.equal(second.jobsNew, 0);
  assert.equal(second.jobsFetched, jobs.length);
  assert.deepEqual(db.prepare("SELECT status, missed_scans_count FROM jobs WHERE external_job_id = '251'").get(),
    { status: 'active', missed_scans_count: 0 });
});

test('scheduler drains all due sources with two workers and no overlapping batches', async t => {
  const db = createDatabase(':memory:');
  const old = process.env.CRAWL_INTERVAL_MINUTES;
  process.env.CRAWL_INTERVAL_MINUTES = '5';
  t.after(() => {
    stopBackgroundScheduler();
    db.close();
    if (old === undefined) delete process.env.CRAWL_INTERVAL_MINUTES;
    else process.env.CRAWL_INTERVAL_MINUTES = old;
  });
  db.exec(`UPDATE job_sources SET is_active = id <= 10, ats_provider = 'custom', source_url = 'https://example.com/jobs';
    UPDATE companies SET monitoring_frequency_minutes = 60, is_active = id != 9;
    UPDATE job_sources SET last_successful_scan_at = datetime('now') WHERE id = 10;`);
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => {
    await gate;
    return Response.json({ jobs: [] });
  });
  startBackgroundScheduler(db);
  startBackgroundScheduler(db);
  t.mock.timers.tick(1500);
  assert.equal(fetchMock.mock.callCount(), 2);
  t.mock.timers.tick(300000);
  release();
  await nextTurn();
  assert.equal(fetchMock.mock.callCount(), 8);
  const runs = db.prepare("SELECT source_id FROM crawl_runs WHERE status = 'completed' ORDER BY source_id").pluck().all();
  assert.deepEqual(runs, [1, 2, 3, 4, 5, 6, 7, 8]);
  db.exec('UPDATE job_sources SET last_successful_scan_at = NULL WHERE id <= 6');
  t.mock.timers.tick(300000);
  await nextTurn();
  assert.equal(fetchMock.mock.callCount(), 14);
});

test('stopping the scheduler cancels pending startup discovery', async t => {
  const db = createDatabase(':memory:');
  t.after(() => { stopBackgroundScheduler(); db.close(); });
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({ jobs: [] }));
  startBackgroundScheduler(db);
  stopBackgroundScheduler();
  t.mock.timers.tick(1500);
  await nextTurn();
  assert.equal(fetchMock.mock.callCount(), 0);
});
