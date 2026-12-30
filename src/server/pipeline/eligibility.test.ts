import test from 'node:test';
import assert from 'node:assert/strict';
import { checkEligibility } from './eligibility';

const profile = { address_country: 'India', degree_year: '2027', years_of_experience: 'Fresher', requires_sponsorship: 1 };

test('a strong technical match can still have clear conflicts', () => {
  const checks = checkEligibility(
    'Applicants must reside in the United States. Class of 2028 only. 2+ years of experience. We cannot sponsor visas.',
    'Remote', profile);
  assert.equal(checks.length, 4);
  assert.ok(checks.every(c => c.status === 'conflict' && c.evidence));
  assert.equal(checks[2].evidence, '2+ years of experience');
});

test('year ranges, zero experience and explicit residence restrictions are compared independently', () => {
  const checks = checkEligibility('Graduation year: 2026–2027. 0–2 years experience required. Visa sponsorship is not available.',
    'Remote - India only', { ...profile, requires_sponsorship: 0 });
  assert.ok(checks.every(c => c.status === 'aligned'));
});

test('silence, ambiguous terms and incomplete profiles stay unverified', () => {
  for (const job of ['', 'No visa sponsorship required.', 'Must live in India or must live in Canada.', '3 years experience preferred. May sponsor visas. Class of 2026 or later.',
    'Must live in Canada or the US. Visa sponsorship is not provided except for transfers.',
    'Must reside in Canada. Must reside in India. Class of 2027. Class of 2028.']) {
    assert.ok(checkEligibility(job, 'Remote - US', profile).every(c => c.status === 'review'));
  }
  assert.ok(checkEligibility('Must live in Canada. 5+ years experience. No visa sponsorship. Class of 2027.', 'Canada')
    .every(c => c.status === 'review'));
});
