import type { ApplicationQuestion, AtsProvider } from '../../shared/types';
import { validateSafeExternalUrl } from '../auth/security';
import { normalizeQuestionKey } from './dossier';

interface GreenhouseQuestionField {
  label?: string;
  required?: boolean;
  fields?: Array<{
    name?: string;
    type?: string;
    values?: Array<{ label?: string; value?: string | number }>;
  }>;
}

const STANDARD_CORE_QUESTIONS: ApplicationQuestion[] = [
  {
    key: 'full_name',
    label: 'Full Name',
    type: 'text',
    required: true,
    source: 'standard_profile',
    dossierField: 'fullName',
    category: 'contact',
  },
  {
    key: 'email',
    label: 'Email Address',
    type: 'email',
    required: true,
    source: 'standard_profile',
    dossierField: 'email',
    category: 'contact',
  },
  {
    key: 'phone',
    label: 'Phone Number',
    type: 'phone',
    required: true,
    source: 'standard_profile',
    placeholder: '+1 555 010 2020',
    dossierField: 'phone',
    category: 'contact',
  },
  {
    key: 'address',
    label: 'Current Residential Address',
    type: 'text',
    required: true,
    source: 'standard_profile',
    placeholder: 'Street, City, State, Postal Code, Country',
    category: 'address',
  },
  {
    key: 'linkedin_url',
    label: 'LinkedIn Profile URL',
    type: 'url',
    required: true,
    source: 'standard_profile',
    placeholder: 'https://linkedin.com/in/your-profile',
    dossierField: 'linkedinUrl',
    category: 'links',
  },
  {
    key: 'work_authorized',
    label: 'Are you legally authorized to work in the job location?',
    type: 'boolean',
    required: true,
    source: 'standard_profile',
    options: ['Yes', 'No'],
    category: 'eligibility',
  },
  {
    key: 'requires_sponsorship',
    label: 'Will you now or in the future require visa sponsorship?',
    type: 'boolean',
    required: true,
    source: 'standard_profile',
    options: ['No', 'Yes'],
    category: 'eligibility',
  },
];

function inferJdQuestions(title: string, description: string, requirements: string): ApplicationQuestion[] {
  const combined = `${title}\n${description}\n${requirements}`.toLowerCase();
  const inferred: ApplicationQuestion[] = [];

  const isAcademicOrEarlyCareer =
    /\b(intern|new grad|graduate|entry|junior|university|campus|sde\s*i\b|software engineer i\b|fresher|cgpa|gpa|10th|12th|academic|degree)\b/i.test(
      combined,
    );

  if (isAcademicOrEarlyCareer || /\b(bachelor|master|b\.?tech|b\.?s\.|computer science)\b/i.test(combined)) {
    inferred.push({
      key: 'tenth_score',
      label: '10th Standard CGPA / Percentage',
      type: 'text',
      required: true,
      source: 'jd_inferred',
      placeholder: 'e.g. 9.4 CGPA or 92%',
      category: 'academics',
    });
    inferred.push({
      key: 'twelfth_score',
      label: '12th Standard CGPA / Percentage',
      type: 'text',
      required: true,
      source: 'jd_inferred',
      placeholder: 'e.g. 9.1 CGPA or 89%',
      category: 'academics',
    });
    inferred.push({
      key: 'degree_score',
      label: 'Undergraduate Degree CGPA / Percentage',
      type: 'text',
      required: true,
      source: 'jd_inferred',
      placeholder: 'e.g. 8.7 CGPA or 84%',
      category: 'academics',
    });
  }

  if (/\b(github|open source|repository|code sample)\b/i.test(combined)) {
    inferred.push({
      key: 'github_url',
      label: 'GitHub Profile URL',
      type: 'url',
      required: false,
      source: 'jd_inferred',
      placeholder: 'https://github.com/username',
      dossierField: 'githubUrl',
      category: 'links',
    });
  }

  if (/\b(years? of experience|hands-on experience|prior experience)\b/i.test(combined)) {
    inferred.push({
      key: 'years_of_experience',
      label: 'Total Years of Relevant Experience',
      type: 'text',
      required: true,
      source: 'jd_inferred',
      placeholder: 'e.g. 2 years',
      dossierField: 'yearsOfExperience',
      category: 'experience',
    });
  }

  inferred.push({
    key: 'notice_period',
    label: 'Notice Period / Earliest Start Date',
    type: 'text',
    required: true,
    source: 'jd_inferred',
    placeholder: 'e.g. Immediate or 30 days',
    dossierField: 'noticePeriod',
    category: 'logistics',
  });

  inferred.push({
    key: 'expected_salary',
    label: 'Expected Compensation / Annual Salary',
    type: 'text',
    required: false,
    source: 'jd_inferred',
    placeholder: 'e.g. $120,000 USD or 18 LPA',
    dossierField: 'expectedSalary',
    category: 'logistics',
  });

  return inferred;
}

function mapGreenhouseInputType(ghType?: string): ApplicationQuestion['type'] {
  switch (ghType) {
    case 'textarea':
      return 'textarea';
    case 'multi_value_single_select':
    case 'multi_value_multi_select':
      return 'select';
    case 'input_file':
      return 'text';
    default:
      return 'text';
  }
}

export async function inspectJobApplicationForm(params: {
  atsProvider: AtsProvider;
  atsIdentifier: string;
  externalJobId: string;
  title: string;
  description: string;
  requirements: string;
}): Promise<{
  formSource: 'ats_live_form' | 'jd_inferred' | 'standard_profile';
  questions: ApplicationQuestion[];
}> {
  let atsQuestions: ApplicationQuestion[] = [];
  let formSource: 'ats_live_form' | 'jd_inferred' | 'standard_profile' = 'jd_inferred';

  // Fetch real public Greenhouse application questions schema when available
  if (params.atsProvider === 'greenhouse' && params.atsIdentifier && params.externalJobId) {
    const endpoint = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(
      params.atsIdentifier,
    )}/jobs/${encodeURIComponent(params.externalJobId)}?questions=true`;
    const check = validateSafeExternalUrl(endpoint, ['boards-api.greenhouse.io']);
    if (check.ok) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      try {
        const res = await fetch(check.url.toString(), {
          headers: {
            Accept: 'application/json',
            'User-Agent': 'Open2WorkBot/1.0 (+https://open2work.ai; public ATS form inspector)',
          },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.ok) {
          const payload = (await res.json()) as { questions?: GreenhouseQuestionField[] };
          if (Array.isArray(payload.questions) && payload.questions.length > 0) {
            formSource = 'ats_live_form';
            for (const q of payload.questions.slice(0, 20)) {
              const label = (q.label ?? '').trim();
              if (!label) continue;
              const lower = label.toLowerCase();
              // Skip file uploads since we generate & attach tailored resume text separately
              if (q.fields?.[0]?.type === 'input_file' || lower.includes('resume/cv') || lower === 'cover letter') {
                continue;
              }
              const field = q.fields?.[0];
              const options = field?.values
                ?.map((v) => String(v.label ?? v.value ?? '').trim())
                .filter(Boolean)
                .slice(0, 12);

              atsQuestions.push({
                key: normalizeQuestionKey(field?.name || label) || normalizeQuestionKey(label),
                label,
                type: mapGreenhouseInputType(field?.type),
                required: Boolean(q.required),
                source: 'ats_live_form',
                options: options && options.length > 0 ? options : undefined,
                category: 'ats_custom',
              });
            }
          }
        }
      } catch {
        clearTimeout(timer);
      }
    }
  }

  // Merge standard profile + JD inferred + live ATS questions without duplicating keys
  const merged = new Map<string, ApplicationQuestion>();
  for (const q of STANDARD_CORE_QUESTIONS) {
    merged.set(q.key, q);
  }
  for (const q of inferJdQuestions(params.title, params.description, params.requirements)) {
    if (!merged.has(q.key)) merged.set(q.key, q);
  }
  for (const q of atsQuestions) {
    const existing = merged.get(q.key);
    if (!existing) {
      merged.set(q.key, q);
    } else if (q.required && !existing.required) {
      merged.set(q.key, { ...existing, required: true, source: 'ats_live_form' });
    }
  }

  return {
    formSource,
    questions: Array.from(merged.values()),
  };
}
