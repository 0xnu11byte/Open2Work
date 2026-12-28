import type { NormalizedJob } from '../../shared/types';
import { canonicalizeUrl, normalizeLocation, normalizeTitle } from './normalizer';

export interface ExistingJobSnapshot {
  id: number;
  sourceId: number;
  companyId: number;
  externalJobId: string;
  title: string;
  normalizedTitle: string;
  location: string;
  normalizedLocation: string;
  canonicalApplicationUrl: string;
  description: string;
  requirements: string;
  contentHash: string;
  status: string;
  missedScansCount: number;
}

export type DeduplicationAction =
  | { type: 'insert' }
  | { type: 'unchanged'; existingId: number }
  | { type: 'update'; existingId: number; changes: string[] };

export function findMatchingExistingJob(
  incoming: NormalizedJob,
  sourceId: number,
  existingJobs: ExistingJobSnapshot[],
): ExistingJobSnapshot | null {
  const incomingCanonicalUrl = canonicalizeUrl(incoming.applicationUrl);
  const incomingNormTitle = normalizeTitle(incoming.title);
  const incomingNormLocation = normalizeLocation(incoming.location);

  // 1. Primary identity: (sourceId, externalJobId)
  const byExternal = existingJobs.find(
    (j) => j.sourceId === sourceId && j.externalJobId === incoming.externalJobId,
  );
  if (byExternal) return byExternal;

  // 2. Secondary identity: canonical application URL for the same company
  const byUrl = existingJobs.find(
    (j) => j.companyId === incoming.companyId && j.canonicalApplicationUrl === incomingCanonicalUrl,
  );
  if (byUrl) return byUrl;

  // 3. Tertiary identity: same company + normalized title + normalized location
  // Only match when external IDs differ AND location is identical so distinct openings in different offices are NEVER merged!
  const byTitleLoc = existingJobs.find(
    (j) =>
      j.companyId === incoming.companyId &&
      j.normalizedTitle === incomingNormTitle &&
      j.normalizedLocation === incomingNormLocation &&
      incomingNormLocation !== 'unspecified',
  );
  if (byTitleLoc) return byTitleLoc;

  return null;
}

export function detectJobChanges(existing: ExistingJobSnapshot, incoming: NormalizedJob): string[] {
  const changes: string[] = [];
  if (existing.title.trim() !== incoming.title.trim()) {
    changes.push('title');
  }
  if (normalizeLocation(existing.location) !== normalizeLocation(incoming.location)) {
    changes.push('location');
  }
  if (existing.requirements.trim() !== incoming.requirements.trim()) {
    changes.push('requirements');
  }
  if (existing.description.trim() !== incoming.description.trim()) {
    changes.push('description');
  }
  if (existing.status === 'closed') {
    changes.push('reopened');
  }
  return changes;
}

export function evaluateDeduplication(
  incoming: NormalizedJob,
  sourceId: number,
  existingJobs: ExistingJobSnapshot[],
): DeduplicationAction {
  const matched = findMatchingExistingJob(incoming, sourceId, existingJobs);
  if (!matched) {
    return { type: 'insert' };
  }
  if (matched.contentHash === incoming.contentHash && matched.status !== 'closed') {
    return { type: 'unchanged', existingId: matched.id };
  }
  const changes = detectJobChanges(matched, incoming);
  if (changes.length === 0 && matched.status !== 'closed') {
    return { type: 'unchanged', existingId: matched.id };
  }
  return {
    type: 'update',
    existingId: matched.id,
    changes: changes.length > 0 ? changes : ['metadata'],
  };
}

export const CLOSURE_MISSED_SCAN_THRESHOLD = 2;

export function evaluateMissingJobsForClosure(
  activeSourceJobs: Array<{ id: number; missedScansCount: number; status: string }>,
  seenJobIds: Set<number>,
): { incrementMissedIds: number[]; closeJobIds: number[] } {
  const incrementMissedIds: number[] = [];
  const closeJobIds: number[] = [];

  for (const job of activeSourceJobs) {
    if (job.status === 'closed' || seenJobIds.has(job.id)) {
      continue;
    }
    const nextMissed = job.missedScansCount + 1;
    if (nextMissed >= CLOSURE_MISSED_SCAN_THRESHOLD) {
      closeJobIds.push(job.id);
    } else {
      incrementMissedIds.push(job.id);
    }
  }

  return { incrementMissedIds, closeJobIds };
}
