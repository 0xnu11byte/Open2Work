import { hasEligibilityConflict, type EligibilityProfile } from './eligibility';
import type { EmploymentType, ExperienceLevel, Subscription, WorkplaceType } from '../../shared/types';
import { normalizeTitle } from './normalizer';

export interface MatchableJob {
  title: string;
  companyName: string;
  location: string;
  department: string;
  description: string;
  requirements: string;
  workplaceType: WorkplaceType;
  employmentType: EmploymentType;
  experienceLevel: ExperienceLevel;
  categories: string[];
  skills: string[];
}

export interface MatchEvaluation {
  matched: boolean;
  score: number;
  reasons: string[];
  excludedBy?: string;
}

function tokenize(input: string): string[] {
  return normalizeTitle(input)
    .split(/\s+/)
    .filter((token) => token.length > 1 && !['and', 'the', 'for', 'with', 'of', 'in', 'at', 'to'].includes(token));
}

function phraseMatches(haystack: string, phrase: string): boolean {
  const clean = phrase.trim().toLowerCase();
  if (!clean) return false;
  const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(?:^|[^a-z0-9+#])${escaped}(?:$|[^a-z0-9+#])`, 'i');
  return regex.test(haystack);
}

function tokenJaccard(a: string, b: string): number {
  const setA = new Set(tokenize(a));
  const setB = new Set(tokenize(b));
  if (setA.size === 0 || setB.size === 0) return 0;
  let overlap = 0;
  for (const token of setA) {
    if (setB.has(token)) overlap += 1;
  }
  return overlap / Math.min(setA.size, setB.size);
}

export function computeSubscriptionMatch(job: MatchableJob, sub: Subscription, profile?: EligibilityProfile): MatchEvaluation {
  const titleLower = job.title.toLowerCase();
  const companyLower = job.companyName.toLowerCase();
  const fullText = `${job.title} ${job.department} ${job.description.slice(0, 3000)} ${job.requirements} ${job.skills.join(' ')} ${job.categories.join(' ')}`.toLowerCase();

  // 1. Hard company exclusion
  for (const excludedCompany of sub.excludedCompanies) {
    const clean = excludedCompany.trim().toLowerCase();
    if (clean && companyLower.includes(clean)) {
      return {
        matched: false,
        score: 0,
        reasons: [],
        excludedBy: `Excluded company: ${excludedCompany}`,
      };
    }
  }

  // 2. Hard keyword exclusion (checked against title first, then prominent requirements)
  for (const excludedKw of sub.excludeKeywords) {
    const clean = excludedKw.trim();
    if (clean && phraseMatches(titleLower, clean)) {
      return {
        matched: false,
        score: 0,
        reasons: [],
        excludedBy: `Excluded term in title: ${clean}`,
      };
    }
  }

  let score = 0;
  const reasons: string[] = [];

  // 3. Title & alternative title keywords (max 45 pts)
  const targetTitles = [sub.roleTitle, ...sub.altTitleKeywords].map((t) => t.trim()).filter(Boolean);
  let bestTitleScore = 0;
  let bestTitleMatch = '';

  for (const candidate of targetTitles) {
    if (phraseMatches(titleLower, candidate)) {
      bestTitleScore = 45;
      bestTitleMatch = candidate;
      break;
    }
    const sim = tokenJaccard(job.title, candidate);
    const pts = Math.round(sim * 40);
    if (pts > bestTitleScore) {
      bestTitleScore = pts;
      bestTitleMatch = candidate;
    }
  }

  if (bestTitleScore > 0) {
    score += bestTitleScore;
    reasons.push(`Title match (${bestTitleMatch})`);
  }

  // 4. Role category alignment (up to 15 pts)
  const categoryMatched = job.categories.find((cat) =>
    targetTitles.some((t) => phraseMatches(cat, t) || phraseMatches(t, cat) || tokenJaccard(cat, t) >= 0.6),
  );
  if (categoryMatched) {
    score += 15;
    reasons.push(`Category: ${categoryMatched}`);
  }

  // 5. Include keywords & skills overlap (up to 20 pts)
  const includeClean = sub.includeKeywords.map((k) => k.trim()).filter(Boolean);
  if (includeClean.length > 0) {
    const matchedKeywords = includeClean.filter((kw) => phraseMatches(fullText, kw));
    if (matchedKeywords.length > 0) {
      const ratio = Math.min(1, matchedKeywords.length / Math.min(includeClean.length, 3));
      const pts = Math.max(10, Math.round(ratio * 20));
      score += pts;
      reasons.push(`Keywords: ${matchedKeywords.slice(0, 3).join(', ')}`);
    }
  } else if (job.skills.length > 0 && bestTitleScore >= 25) {
    score += 8;
  }

  // 6. Location & remote preference (up to 10 pts)
  const locLower = job.location.toLowerCase();
  if (sub.workplacePreference !== 'any') {
    if (job.workplaceType === sub.workplacePreference) {
      score += 6;
      reasons.push(`Workplace: ${job.workplaceType}`);
    } else if (sub.workplacePreference === 'remote' && locLower.includes('remote')) {
      score += 6;
      reasons.push('Remote friendly');
    }
  } else {
    score += 4;
  }

  if (sub.preferredLocations.length > 0) {
    const matchedLoc = sub.preferredLocations.find((loc) => locLower.includes(loc.trim().toLowerCase()));
    if (matchedLoc) {
      score += 6;
      reasons.push(`Location: ${matchedLoc}`);
    }
  } else {
    score += 4;
  }

  // 7. Experience level & employment type (up to 10 pts)
  if (sub.experienceLevel === 'any' || job.experienceLevel === 'unspecified') {
    score += 4;
  } else if (job.experienceLevel === sub.experienceLevel) {
    score += 8;
    reasons.push(`Experience: ${job.experienceLevel}`);
  } else {
    // Mismatch penalty when candidate explicitly asked for entry and job is senior/staff
    if (sub.experienceLevel === 'entry' && (job.experienceLevel === 'senior' || job.experienceLevel === 'staff' || job.experienceLevel === 'lead')) {
      score -= 20;
    }
  }

  if (sub.employmentType === 'any' || job.employmentType === sub.employmentType || job.employmentType === 'unspecified') {
    score += 4;
  }

  // 8. Preferred companies boost (up to 10 pts)
  if (sub.preferredCompanies.length > 0) {
    const matchedCompany = sub.preferredCompanies.find((c) => companyLower.includes(c.trim().toLowerCase()));
    if (matchedCompany) {
      score += 10;
      reasons.push(`Target company: ${job.companyName}`);
    }
  }

  const finalScore = Math.max(0, Math.min(100, score));
  // Require at least some relevance signal (title, category, or include keywords)
  const hasCoreRelevance = bestTitleScore >= 18 || Boolean(categoryMatched) || reasons.some((r) => r.startsWith('Keywords:'));
  const matched = hasCoreRelevance && finalScore >= sub.minMatchScore;

  // Unknown or ambiguous evidence stays reviewable. Only explicit conflicts veto a match.
  if (matched && hasEligibilityConflict(job, profile)) {
    return { matched: false, score: 0, reasons: [], excludedBy: 'Eligibility conflict' };
  }
  return {
    matched,
    score: finalScore,
    reasons: reasons.slice(0, 4),
  };
}
