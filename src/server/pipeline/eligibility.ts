import type { EligibilityCheck } from '../../shared/types';
import { experienceRequirement } from './experience';

export interface EligibilityProfile {
  address_country: string;
  degree_year: string;
  years_of_experience: string;
  requires_sponsorship: number | null;
}

// Do not treat an office address, a timezone or a remote label as a residency rule.
const countries = [
  ['united states', 'united states of america', 'usa', 'us'], ['united kingdom', 'uk'],
  ['india'], ['canada'], ['australia'], ['germany'], ['france'], ['netherlands'],
  ['brazil'], ['ireland'], ['singapore'], ['poland'], ['spain'], ['japan'], ['mexico'],
];
function countryIndex(value: string) {
  const key = value.trim().toLowerCase().replaceAll('.', '').replace(/^the /, '');
  return countries.findIndex(names => names.includes(key));
}

export function checkEligibility(description: string, location: string, profile?: EligibilityProfile): EligibilityCheck[] {
  const checks: EligibilityCheck[] = [];
  function add(label: EligibilityCheck['label'], evidence?: string, aligned?: boolean, reason?: string) {
    checks.push({
      label, evidence,
      status: aligned === undefined ? 'review' : aligned ? 'aligned' : 'conflict',
      reason: reason ?? (evidence ? 'Check this against your Candidate Vault.' : 'No clear rule detected.'),
    });
  }
  const lines = description.replace(/&lt;.*?&gt;/g, '\n').replace(/\b([Uu])\.([SsKk])\.(?=\s+[a-z]|$)/g, '$1.$2')
    .split(/[\n;!?]|\.(?=\s|$)/).map(line => line.trim()).filter(Boolean);
  const home = countryIndex(profile?.address_country ?? '');
  const residence = [...lines, location].flatMap(line => {
    if (/\b(or|except|unless|if|not)\b/i.test(line)) return [];
    const match = line.match(/\bmust (?:currently )?(?:reside|live|be (?:based|located)) in (?:the )?([a-z. ]+)$/i)
      ?? line.match(/^(?:remote\s*[-–—:(]\s*)?([a-z. ]+)\s+only\)?$/i);
    return match && countryIndex(match[1]) >= 0 ? [{ line, index: countryIndex(match[1]) }] : [];
  });
  const rule = residence[0];
  if (rule && residence.every(item => item.index === rule.index)) {
    add('Residence', rule.line, home >= 0 ? home === rule.index : undefined,
      home >= 0 ? 'Compared with your saved country of residence.' : 'Confirm your current country.');
  } else {
    add('Residence', location || undefined, undefined, 'Verify where the employer can hire. Remote may be restricted.');
  }

  const year = profile?.degree_year.trim() ?? '';
  const grad = lines.filter(line => /\b(?:graduat\w*|class of|batch)\b/i.test(line) && /20\d\d/.test(line));
  const range = grad.length === 1 && !/preferred|before|after|later|earlier|\bor\b|\band\b|from|through/i.test(grad[0])
    ? grad[0].match(/^(?:students? )?(?:must graduate in|graduation year\s*:?|class of|batch of)\s*(20\d\d)(?:\s*[-–]\s*(20\d\d))?(?: only)?$/i) : null;
  const start = Number(range?.[1]);
  const end = Number(range?.[2] ?? start);
  const known = range && start <= end && /^20\d\d$/.test(year);
  add('Graduation', grad[0], known ? Number(year) >= start && Number(year) <= end : undefined,
    known ? `Compared with your degree year of ${year}.` : undefined);

  const exp = experienceRequirement(description);
  const raw = profile?.years_of_experience.trim() ?? '';
  const years = /^fresher$/i.test(raw) ? 0 : Number(raw.match(/^(\d{1,2}(?:\.\d+)?)\s*(?:years?|yrs?)?$/i)?.[1]);
  const compare = exp && Number.isFinite(years);
  add('Experience', exp?.evidence, compare ? years >= exp.years : undefined,
    compare ? `Listed minimum ${exp.years} · your total ${years}. Check the type of experience required.` : undefined);

  const sponsor = lines.filter(line => /\bsponsor(?:ship|ing|ed)?\b/i.test(line));
  const denied = sponsor.length === 1 && !/\b(?:unless|except|may|if|but|required|needed|or)\b/i.test(sponsor[0])
    && /\b(?:will not sponsor|cannot sponsor|unable to sponsor|no (?:visa )?sponsorship(?: available| provided)?$|(?:visa )?sponsorship (?:is )?not (?:available|provided)|(?:do|does|will) not (?:offer|provide) (?:visa )?sponsorship)\b/i.test(sponsor[0]);
  const needs = profile?.requires_sponsorship;
  add('Sponsorship', sponsor[0], denied && needs != null ? needs === 0 : undefined,
    denied ? 'The posting rules out sponsorship. Confirm your needs for this country.' : undefined);
  return checks;
}

export function hasEligibilityConflict(job: { description: string; location: string }, profile?: EligibilityProfile) {
  return !!profile && checkEligibility(job.description, job.location, profile).some(check => check.status === 'conflict');
}
