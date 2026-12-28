import crypto from 'node:crypto';
import type {
  EmploymentType,
  ExperienceLevel,
  NormalizedJob,
  WorkplaceType,
} from '../../shared/types';

export function stripHtml(input: string | null | undefined): string {
  if (!input) return '';
  return input
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>|<\/div>|<\/li>|<\/h[1-6]>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9+#\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeLocation(location: string): string {
  return (location || 'unspecified')
    .toLowerCase()
    .replace(/[^a-z0-9,\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function canonicalizeUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    const paramsToDelete: string[] = [];
    parsed.searchParams.forEach((_, key) => {
      const lower = key.toLowerCase();
      if (
        lower.startsWith('utm_') ||
        lower === 'gh_src' ||
        lower === 'lever-source' ||
        lower === 'source' ||
        lower === 'ref'
      ) {
        paramsToDelete.push(key);
      }
    });
    for (const key of paramsToDelete) {
      parsed.searchParams.delete(key);
    }
    parsed.hash = '';
    let result = parsed.toString();
    if (result.endsWith('/')) {
      result = result.slice(0, -1);
    }
    return result.toLowerCase();
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

export function computeContentHash(parts: {
  title: string;
  location: string;
  workplaceType: string;
  employmentType: string;
  description: string;
  requirements: string;
}): string {
  const payload = [
    parts.title.trim(),
    parts.location.trim(),
    parts.workplaceType,
    parts.employmentType,
    parts.description.trim().slice(0, 4000),
    parts.requirements.trim().slice(0, 2000),
  ].join('\n---\n');
  return crypto.createHash('sha256').update(payload).digest('hex');
}

export function detectWorkplaceType(text: string): WorkplaceType {
  const lower = text.toLowerCase();
  if (/\b(hybrid|in[- ]office\s*&\s*remote|flexible hybrid)\b/.test(lower)) {
    return 'hybrid';
  }
  if (/\b(remote|work from home|distributed|anywhere)\b/.test(lower)) {
    return 'remote';
  }
  if (/\b(on[- ]?site|in[- ]?office|in[- ]?person)\b/.test(lower)) {
    return 'onsite';
  }
  return 'unspecified';
}

export function detectEmploymentType(text: string): EmploymentType {
  const lower = text.toLowerCase();
  if (/\b(intern|internship|co-op|coop)\b/.test(lower)) return 'internship';
  if (/\b(contract|contractor|temporary|freelance|fixed[- ]term)\b/.test(lower)) return 'contract';
  if (/\b(part[- ]?time)\b/.test(lower)) return 'part_time';
  if (/\b(full[- ]?time|permanent|regular)\b/.test(lower)) return 'full_time';
  return 'full_time';
}

export function detectExperienceLevel(title: string, description = ''): ExperienceLevel {
  const t = title.toLowerCase();
  if (/\b(intern|internship|co-op)\b/.test(t)) return 'intern';
  if (/\b(principal|distinguished|fellow|staff|architect)\b/.test(t)) return 'staff';
  if (/\b(lead|manager|director|head of|vp|chief)\b/.test(t)) return 'lead';
  if (/\b(senior|sr\.?|iii|l5|l6|sde\s*iii|sde\s*3)\b/.test(t)) return 'senior';
  if (/\b(sde\s*ii|sde\s*2|engineer\s*ii|engineer\s*2|mid[- ]?level|level\s*2)\b/.test(t)) return 'mid';
  if (
    /\b(sde\s*i\b|sde\s*1\b|engineer\s*i\b|engineer\s*1\b|junior|jr\.?|associate|entry[- ]?level|new\s*grad|early\s*career|graduate)\b/.test(
      t,
    )
  ) {
    return 'entry';
  }
  const d = description.toLowerCase().slice(0, 1500);
  if (/\b(0[-–]2\s*years|new grad|recent graduate|entry[- ]level)\b/.test(d)) return 'entry';
  if (/\b(5\+\s*years|7\+\s*years|8\+\s*years)\b/.test(d)) return 'senior';
  if (/\b(2[-–]5\s*years|3\+\s*years)\b/.test(d)) return 'mid';
  return 'unspecified';
}

export function extractRequirementsSection(plainDescription: string): string {
  const match = plainDescription.match(
    /(?:requirements|qualifications|what we['’]?re looking for|minimum qualifications|what you bring)[\s:\n]+([\s\S]{40,1200})/i,
  );
  if (match && match[1]) {
    return match[1].trim().slice(0, 1200);
  }
  return '';
}

export function parseIsoDateOrNull(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === 'number') {
    const ms = value > 1e12 ? value : value * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

export interface CompanyContext {
  companyId: number;
  companyName: string;
  sourceUrl: string;
}

export function parseGreenhouseJob(raw: Record<string, unknown>, ctx: CompanyContext, nowIso: string): NormalizedJob {
  const externalJobId = String(raw.id ?? '');
  const title = String(raw.title ?? 'Untitled Role').trim();
  const locObj = raw.location as { name?: string } | undefined;
  const location = String(locObj?.name ?? 'Unspecified').trim() || 'Unspecified';
  const departments = Array.isArray(raw.departments)
    ? (raw.departments as Array<{ name?: string }>).map((d) => d.name).filter(Boolean).join(', ')
    : '';
  const description = stripHtml(String(raw.content ?? ''));
  const requirements = extractRequirementsSection(description);
  const applicationUrl = String(raw.absolute_url ?? ctx.sourceUrl);
  const workplaceType = detectWorkplaceType(`${title} ${location} ${description.slice(0, 600)}`);
  const employmentType = detectEmploymentType(`${title} ${description.slice(0, 400)}`);
  const experienceLevel = detectExperienceLevel(title, description);
  const postedAt = parseIsoDateOrNull(raw.first_published ?? raw.updated_at);
  const lastModifiedAt = parseIsoDateOrNull(raw.updated_at) ?? nowIso;

  const contentHash = computeContentHash({
    title,
    location,
    workplaceType,
    employmentType,
    description,
    requirements,
  });

  return {
    externalJobId,
    title,
    companyId: ctx.companyId,
    companyName: ctx.companyName,
    location,
    department: departments,
    employmentType,
    workplaceType,
    description: description.slice(0, 8000),
    requirements,
    salaryMin: null,
    salaryMax: null,
    currency: null,
    experienceLevel,
    applicationUrl,
    sourceUrl: ctx.sourceUrl,
    postedAt,
    firstSeenAt: nowIso,
    lastSeenAt: nowIso,
    lastModifiedAt,
    contentHash,
    status: 'active',
  };
}

export function parseLeverJob(raw: Record<string, unknown>, ctx: CompanyContext, nowIso: string): NormalizedJob {
  const externalJobId = String(raw.id ?? '');
  const title = String(raw.text ?? 'Untitled Role').trim();
  const categories = (raw.categories ?? {}) as {
    location?: string;
    team?: string;
    department?: string;
    commitment?: string;
  };
  const location = String(categories.location ?? 'Unspecified').trim() || 'Unspecified';
  const department = [categories.department, categories.team].filter(Boolean).join(' / ');
  const descriptionPlain = String(raw.descriptionPlain ?? stripHtml(String(raw.description ?? '')));
  const lists = Array.isArray(raw.lists)
    ? (raw.lists as Array<{ text?: string; content?: string }>)
        .map((l) => `${l.text ?? ''}\n${stripHtml(l.content ?? '')}`)
        .join('\n\n')
    : '';
  const description = [descriptionPlain, lists].filter(Boolean).join('\n\n').trim();
  const requirements = extractRequirementsSection(description);
  const applicationUrl = String(raw.hostedUrl ?? raw.applyUrl ?? ctx.sourceUrl);
  const workplaceRaw = String(raw.workplaceType ?? '');
  const workplaceType = detectWorkplaceType(`${workplaceRaw} ${location} ${title}`);
  const employmentType = detectEmploymentType(`${categories.commitment ?? ''} ${title}`);
  const experienceLevel = detectExperienceLevel(title, description);
  const postedAt = parseIsoDateOrNull(raw.createdAt);

  const salaryRange = raw.salaryRange as { min?: number; max?: number; currency?: string } | undefined;
  const contentHash = computeContentHash({
    title,
    location,
    workplaceType,
    employmentType,
    description,
    requirements,
  });

  return {
    externalJobId,
    title,
    companyId: ctx.companyId,
    companyName: ctx.companyName,
    location,
    department,
    employmentType,
    workplaceType,
    description: description.slice(0, 8000),
    requirements,
    salaryMin: typeof salaryRange?.min === 'number' ? salaryRange.min : null,
    salaryMax: typeof salaryRange?.max === 'number' ? salaryRange.max : null,
    currency: typeof salaryRange?.currency === 'string' ? salaryRange.currency : null,
    experienceLevel,
    applicationUrl,
    sourceUrl: ctx.sourceUrl,
    postedAt,
    firstSeenAt: nowIso,
    lastSeenAt: nowIso,
    lastModifiedAt: postedAt ?? nowIso,
    contentHash,
    status: 'active',
  };
}

export function parseAshbyJob(raw: Record<string, unknown>, ctx: CompanyContext, nowIso: string): NormalizedJob {
  const externalJobId = String(raw.id ?? raw.jobUrl ?? '');
  const title = String(raw.title ?? 'Untitled Role').trim();
  const location = String(raw.location ?? 'Unspecified').trim() || 'Unspecified';
  const department = [raw.department, raw.team].filter(Boolean).map(String).join(' / ');
  const description = String(raw.descriptionPlain ?? stripHtml(String(raw.descriptionHtml ?? '')));
  const requirements = extractRequirementsSection(description);
  const applicationUrl = String(raw.applyUrl ?? raw.jobUrl ?? ctx.sourceUrl);
  const isRemote = raw.isRemote === true;
  const workplaceRaw = String(raw.workplaceType ?? (isRemote ? 'Remote' : ''));
  const workplaceType = detectWorkplaceType(`${workplaceRaw} ${location} ${title}`);
  const employmentType = detectEmploymentType(`${String(raw.employmentType ?? '')} ${title}`);
  const experienceLevel = detectExperienceLevel(title, description);
  const postedAt = parseIsoDateOrNull(raw.publishedAt);

  const contentHash = computeContentHash({
    title,
    location,
    workplaceType,
    employmentType,
    description,
    requirements,
  });

  return {
    externalJobId,
    title,
    companyId: ctx.companyId,
    companyName: ctx.companyName,
    location,
    department,
    employmentType,
    workplaceType,
    description: description.slice(0, 8000),
    requirements,
    salaryMin: null,
    salaryMax: null,
    currency: null,
    experienceLevel,
    applicationUrl,
    sourceUrl: ctx.sourceUrl,
    postedAt,
    firstSeenAt: nowIso,
    lastSeenAt: nowIso,
    lastModifiedAt: postedAt ?? nowIso,
    contentHash,
    status: 'active',
  };
}

export function parseWorkdayJob(raw: Record<string, unknown>, ctx: CompanyContext, nowIso: string): NormalizedJob {
  const externalJobId = String(raw.externalPath ?? raw.bulletFields?.[0 as keyof typeof raw.bulletFields] ?? raw.id ?? '');
  const title = String(raw.title ?? 'Untitled Role').trim();
  const location = String(raw.locationsText ?? raw.location ?? 'Unspecified').trim() || 'Unspecified';
  const description = stripHtml(String(raw.description ?? raw.jobDescription ?? ''));
  const requirements = extractRequirementsSection(description);
  const applicationUrl = String(raw.applicationUrl ?? raw.url ?? ctx.sourceUrl);
  const workplaceType = detectWorkplaceType(`${location} ${title} ${description.slice(0, 400)}`);
  const employmentType = detectEmploymentType(`${String(raw.timeType ?? '')} ${title}`);
  const experienceLevel = detectExperienceLevel(title, description);
  const postedAt = parseIsoDateOrNull(raw.postedOn ?? raw.postedAt);

  const contentHash = computeContentHash({
    title,
    location,
    workplaceType,
    employmentType,
    description,
    requirements,
  });

  return {
    externalJobId,
    title,
    companyId: ctx.companyId,
    companyName: ctx.companyName,
    location,
    department: String(raw.department ?? ''),
    employmentType,
    workplaceType,
    description: description.slice(0, 8000),
    requirements,
    salaryMin: null,
    salaryMax: null,
    currency: null,
    experienceLevel,
    applicationUrl,
    sourceUrl: ctx.sourceUrl,
    postedAt,
    firstSeenAt: nowIso,
    lastSeenAt: nowIso,
    lastModifiedAt: postedAt ?? nowIso,
    contentHash,
    status: 'active',
  };
}
