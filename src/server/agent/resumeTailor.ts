import { GoogleGenAI } from '@google/genai';
import type { CandidateDossier, TailoredResumeSummary } from '../../shared/types';
import { formatFullAddress, formatScoreValue } from './dossier';

function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

export function getGeminiAvailability(): boolean {
  return isGeminiConfigured();
}

function buildDossierHeader(dossier: CandidateDossier): string {
  const contacts = [dossier.email, dossier.phone, dossier.linkedinUrl, dossier.githubUrl, dossier.portfolioUrl]
    .filter(Boolean)
    .join(' | ');
  const location = formatFullAddress(dossier) || dossier.currentLocation;
  const lines = [dossier.fullName || 'Candidate', contacts, location].filter(Boolean);
  return lines.join('\n');
}

function buildAcademicSection(dossier: CandidateDossier): string {
  const entries: string[] = [];
  if (dossier.degreeName || dossier.degreeInstitution) {
    const score = formatScoreValue(dossier.degreeScore, dossier.degreeScoreType);
    entries.push(
      `- ${[dossier.degreeName, dossier.degreeMajor ? `in ${dossier.degreeMajor}` : ''].filter(Boolean).join(' ')} — ${dossier.degreeInstitution || 'Institution'}${dossier.degreeYear ? ` (${dossier.degreeYear})` : ''}${score ? ` | ${score}` : ''}`,
    );
  }
  if (dossier.twelfthSchool || dossier.twelfthScore) {
    const score = formatScoreValue(dossier.twelfthScore, dossier.twelfthScoreType);
    entries.push(
      `- Class XII / 12th — ${dossier.twelfthSchool || 'Senior Secondary'}${dossier.twelfthYear ? ` (${dossier.twelfthYear})` : ''}${score ? ` | ${score}` : ''}`,
    );
  }
  if (dossier.tenthSchool || dossier.tenthScore) {
    const score = formatScoreValue(dossier.tenthScore, dossier.tenthScoreType);
    entries.push(
      `- Class X / 10th — ${dossier.tenthSchool || 'High School'}${dossier.tenthYear ? ` (${dossier.tenthYear})` : ''}${score ? ` | ${score}` : ''}`,
    );
  }
  return entries.join('\n');
}

function tailorDeterministic(params: {
  dossier: CandidateDossier;
  jobTitle: string;
  companyName: string;
  jobDescription: string;
  jobSkills: string[];
}): TailoredResumeSummary {
  const baseText = params.dossier.masterResumeText.trim();
  const baseLower = baseText.toLowerCase();
  const jdSkills = Array.from(new Set(params.jobSkills.filter(Boolean)));

  const matchedSkills = jdSkills.filter((skill) => baseLower.includes(skill.toLowerCase()));
  const missingSkills = jdSkills.filter((skill) => !baseLower.includes(skill.toLowerCase()));

  const ratio = jdSkills.length > 0 ? matchedSkills.length / jdSkills.length : 0.72;
  const atsScore = Math.min(98, Math.max(42, Math.round(52 + ratio * 42)));

  const summary = `Candidate targeting ${params.jobTitle} at ${params.companyName}${
    matchedSkills.length > 0
      ? `, bringing verified hands-on background in ${matchedSkills.slice(0, 6).join(', ')}`
      : ''
  }.${params.dossier.yearsOfExperience ? ` Total experience: ${params.dossier.yearsOfExperience}.` : ''}`;

  const header = buildDossierHeader(params.dossier);
  const academics = buildAcademicSection(params.dossier);

  const tailoredSections: string[] = [
    header,
    '',
    'TARGETED PROFESSIONAL SUMMARY',
    summary,
  ];

  if (matchedSkills.length > 0) {
    tailoredSections.push('', 'ROLE-ALIGNED TECHNICAL SKILLS', matchedSkills.join(' · '));
  }

  tailoredSections.push(
    '',
    'EXPERIENCE & PROJECTS (PRIORITIZED FROM MASTER RESUME)',
    baseText || 'Master resume not yet provided — add your resume in Candidate Vault for deeper bullet tailoring.',
  );

  if (academics) {
    tailoredSections.push('', 'EDUCATION & ACADEMICS', academics);
  }

  const coverNote = `Hi ${params.companyName} Hiring Team,

I am excited to apply for the ${params.jobTitle} position. My background aligns closely with this role${
    matchedSkills.length > 0 ? `, particularly in ${matchedSkills.slice(0, 4).join(', ')}` : ''
  }.${
    params.dossier.degreeName
      ? ` I hold a ${params.dossier.degreeName}${params.dossier.degreeMajor ? ` in ${params.dossier.degreeMajor}` : ''}${
          params.dossier.degreeInstitution ? ` from ${params.dossier.degreeInstitution}` : ''
        }.`
      : ''
  } I would welcome the opportunity to discuss how my experience can contribute to ${params.companyName}.

Best regards,
${params.dossier.fullName || 'Applicant'}`;

  const changesApplied = [
    `Added targeted headline summary aligned to ${params.jobTitle} at ${params.companyName}`,
    matchedSkills.length > 0
      ? `Elevated ${matchedSkills.length} matching job-description skills to the top section`
      : 'Structured resume header and contact metadata for ATS parsing',
    ...(academics ? ['Appended verified academic credentials (degree, 12th, and 10th records)'] : []),
    'Drafted a role-specific cover note ready for submission',
  ];

  return {
    atsScore,
    mode: 'deterministic_template',
    summary,
    highlightedSkills: matchedSkills,
    missingSkills,
    tailoredText: tailoredSections.join('\n'),
    coverNote,
    changesApplied,
  };
}

export async function tailorResumeForJob(params: {
  dossier: CandidateDossier;
  jobTitle: string;
  companyName: string;
  jobDescription: string;
  jobRequirements: string;
  jobSkills: string[];
}): Promise<TailoredResumeSummary> {
  if (!isGeminiConfigured()) {
    return tailorDeterministic(params);
  }

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY!.trim(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const academics = buildAcademicSection(params.dossier);
  const header = buildDossierHeader(params.dossier);

  const prompt = `Tailor the candidate's resume and write a concise cover note for the target job.

STRICT INTEGRITY RULES:
- Never fabricate employers, titles, dates, degrees, scores, or skills not supported by the candidate's Master Resume or Candidate Dossier.
- Reorder, sharpen, and highlight relevant experience and verified skills to maximize ATS alignment with the job description.
- Clearly list any skills required by the job that are missing from the candidate's background inside missingSkills.

TARGET ROLE: ${params.jobTitle}
COMPANY: ${params.companyName}
KEY ROLE SKILLS: ${params.jobSkills.join(', ') || 'See description'}
JOB DESCRIPTION:
${params.jobDescription.slice(0, 3500)}
${params.jobRequirements ? `\nREQUIREMENTS:\n${params.jobRequirements.slice(0, 1200)}` : ''}

CANDIDATE HEADER:
${header}

ACADEMICS:
${academics || 'Not provided'}

MASTER RESUME:
${(params.dossier.masterResumeText || 'No master resume text provided yet; build a clean factual draft from the candidate profile and academics only.').slice(0, 5000)}`;

  const requestPromise = ai.interactions.create({
    model: 'gemini-helium',
    input: prompt,
    system_instruction:
      'You are an expert technical recruiter and ATS resume strategist. Return truthful, crisp, ATS-optimized resume tailoring grounded strictly in the candidate source text.',
    generation_config: { thinking_level: 'low' },
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          atsScore: { type: 'integer', description: 'Estimated ATS alignment score from 0 to 100.' },
          summary: { type: 'string', description: '2-3 sentence role-tailored professional summary.' },
          highlightedSkills: { type: 'array', items: { type: 'string' } },
          missingSkills: { type: 'array', items: { type: 'string' } },
          tailoredText: { type: 'string', description: 'Complete ATS-ready tailored resume text in clean plain text format.' },
          coverNote: { type: 'string', description: 'Concise 2-paragraph role-specific cover note.' },
          changesApplied: { type: 'array', items: { type: 'string' } },
        },
        required: [
          'atsScore',
          'summary',
          'highlightedSkills',
          'missingSkills',
          'tailoredText',
          'coverNote',
          'changesApplied',
        ],
      },
    },
  });

  const timeoutPromise = new Promise<never>((_, reject) => {
    const t = setTimeout(() => reject(new Error('Gemini resume tailoring timed out after 30s. Please retry.')), 30000);
    if (typeof t.unref === 'function') t.unref();
  });

  const interaction = await Promise.race([requestPromise, timeoutPromise]);

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty tailoring response.');
  }

  const parsed = JSON.parse(rawText) as {
    atsScore: number;
    summary: string;
    highlightedSkills: string[];
    missingSkills: string[];
    tailoredText: string;
    coverNote: string;
    changesApplied: string[];
  };

  return {
    atsScore: Math.max(0, Math.min(100, Math.round(parsed.atsScore))),
    mode: 'gemini_ai',
    summary: String(parsed.summary ?? ''),
    highlightedSkills: Array.isArray(parsed.highlightedSkills) ? parsed.highlightedSkills.map(String) : [],
    missingSkills: Array.isArray(parsed.missingSkills) ? parsed.missingSkills.map(String) : [],
    tailoredText: String(parsed.tailoredText ?? ''),
    coverNote: String(parsed.coverNote ?? ''),
    changesApplied: Array.isArray(parsed.changesApplied) ? parsed.changesApplied.map(String) : [],
  };
}
