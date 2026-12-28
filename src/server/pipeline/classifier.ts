import { GoogleGenAI, Type } from '@google/genai';
import type { ExperienceLevel } from '../../shared/types';
import { detectExperienceLevel, normalizeTitle } from './normalizer';

export interface ClassificationResult {
  categories: Array<{ name: string; confidence: number }>;
  skills: string[];
  experienceLevel: ExperienceLevel;
  layer: 'deterministic' | 'hybrid_ai';
}

interface CategoryRule {
  name: string;
  titlePatterns: RegExp[];
  bodyPatterns?: RegExp[];
  excludeTitlePatterns?: RegExp[];
}

const CATEGORY_RULES: CategoryRule[] = [
  {
    name: 'SDE I',
    titlePatterns: [
      /\b(sde\s*(i|1)\b|software\s*development\s*engineer\s*(i|1)\b|software\s*engineer\s*(i|1)\b|junior\s*software\s*engineer|associate\s*software\s*engineer|entry[- ]?level\s*software|new\s*grad.*engineer|early\s*career.*engineer)\b/i,
    ],
    excludeTitlePatterns: [/\b(senior|sr\.?|staff|principal|lead|manager|director|ii|2|iii|3)\b/i],
  },
  {
    name: 'SDE II',
    titlePatterns: [
      /\b(sde\s*(ii|2)\b|software\s*development\s*engineer\s*(ii|2)\b|software\s*engineer\s*(ii|2)\b|mid[- ]?level\s*software\s*engineer)\b/i,
    ],
    excludeTitlePatterns: [/\b(staff|principal|manager|director)\b/i],
  },
  {
    name: 'Backend Engineer',
    titlePatterns: [
      /\b(back[- ]?end|server[- ]?side|distributed\s*systems|api\s*engineer|platform\s*engineer|systems\s*engineer|core\s*infrastructure)\b/i,
    ],
    bodyPatterns: [/\b(microservices|rest api|grpc|postgresql|distributed systems)\b/i],
  },
  {
    name: 'Frontend Engineer',
    titlePatterns: [/\b(front[- ]?end|ui\s*engineer|web\s*engineer|react\s*engineer|design\s*systems\s*engineer)\b/i],
  },
  {
    name: 'Full Stack Developer',
    titlePatterns: [/\b(full[- ]?stack|product\s*engineer|software\s*engineer)\b/i],
  },
  {
    name: 'DevOps Engineer',
    titlePatterns: [/\b(devops|site\s*reliability|sre|release\s*engineer|build\s*engineer|ci\/cd)\b/i],
  },
  {
    name: 'Cloud Engineer',
    titlePatterns: [/\b(cloud\s*engineer|cloud\s*infrastructure|kubernetes|aws\s*engineer|gcp\s*engineer|azure\s*engineer|infrastructure\s*engineer)\b/i],
  },
  {
    name: 'Application Security Engineer',
    titlePatterns: [/\b(application\s*security|appsec|product\s*security)\b/i],
  },
  {
    name: 'Penetration Tester',
    titlePatterns: [/\b(penetration\s*test|pentest|red\s*team|offensive\s*security)\b/i],
  },
  {
    name: 'Malware Analyst',
    titlePatterns: [/\b(malware|reverse\s*engineer|threat\s*research|threat\s*intelligence)\b/i],
  },
  {
    name: 'Security Engineer',
    titlePatterns: [/\b(security\s*engineer|infosec|cybersecurity|detection\s*and\s*response|security\s*operations|cloud\s*security)\b/i],
  },
  {
    name: 'Research Engineer',
    titlePatterns: [/\b(research\s*engineer|research\s*scientist|applied\s*scientist)\b/i],
  },
  {
    name: 'Machine Learning Engineer',
    titlePatterns: [/\b(machine\s*learning|ml\s*engineer|ai\s*engineer|deep\s*learning|llm\s*engineer|nlp\s*engineer|computer\s*vision)\b/i],
  },
  {
    name: 'Data Scientist',
    titlePatterns: [/\b(data\s*scientist|analytics\s*scientist|decision\s*scientist|quantitative\s*analyst)\b/i],
  },
  {
    name: 'Data Engineer',
    titlePatterns: [/\b(data\s*engineer|analytics\s*engineer|etl|data\s*platform|streaming\s*engineer)\b/i],
  },
  {
    name: 'Product Manager',
    titlePatterns: [/\b(product\s*manager|technical\s*product\s*manager|group\s*product\s*manager)\b/i],
  },
  {
    name: 'QA Engineer',
    titlePatterns: [/\b(qa\s*engineer|quality\s*assurance|sdet|test\s*automation|quality\s*engineer)\b/i],
  },
];

const SKILL_DICTIONARY: Array<{ label: string; pattern: RegExp }> = [
  { label: 'TypeScript', pattern: /\btypescript\b/i },
  { label: 'JavaScript', pattern: /\bjavascript\b/i },
  { label: 'Python', pattern: /\bpython\b/i },
  { label: 'Go', pattern: /\b(golang|\bgo\b(?=\s+(?:programming|developer|engineer|services|microservices|or|and|,)))/i },
  { label: 'Rust', pattern: /\brust\b/i },
  { label: 'Java', pattern: /\bjava\b(?!script)/i },
  { label: 'C++', pattern: /\bc\+\+\b/i },
  { label: 'C#', pattern: /\bc#\b/i },
  { label: 'Ruby', pattern: /\bruby\b/i },
  { label: 'React', pattern: /\breact(?:\.js)?\b/i },
  { label: 'Next.js', pattern: /\bnext\.?js\b/i },
  { label: 'Node.js', pattern: /\bnode\.?js\b/i },
  { label: 'FastAPI', pattern: /\bfastapi\b/i },
  { label: 'Django', pattern: /\bdjango\b/i },
  { label: 'PostgreSQL', pattern: /\b(postgres|postgresql)\b/i },
  { label: 'MySQL', pattern: /\bmysql\b/i },
  { label: 'Redis', pattern: /\bredis\b/i },
  { label: 'Kafka', pattern: /\bkafka\b/i },
  { label: 'GraphQL', pattern: /\bgraphql\b/i },
  { label: 'gRPC', pattern: /\bgrpc\b/i },
  { label: 'Docker', pattern: /\bdocker\b/i },
  { label: 'Kubernetes', pattern: /\b(kubernetes|k8s)\b/i },
  { label: 'Terraform', pattern: /\bterraform\b/i },
  { label: 'AWS', pattern: /\b(aws|amazon web services)\b/i },
  { label: 'GCP', pattern: /\b(gcp|google cloud)\b/i },
  { label: 'Azure', pattern: /\bazure\b/i },
  { label: 'Linux', pattern: /\blinux\b/i },
  { label: 'SQL', pattern: /\bsql\b/i },
  { label: 'PyTorch', pattern: /\bpytorch\b/i },
  { label: 'TensorFlow', pattern: /\btensorflow\b/i },
  { label: 'Spark', pattern: /\bapache spark|\bspark\b/i },
  { label: 'Snowflake', pattern: /\bsnowflake\b/i },
  { label: 'Airflow', pattern: /\bairflow\b/i },
  { label: 'OWASP', pattern: /\bowasp\b/i },
  { label: 'Threat Modeling', pattern: /\bthreat model/i },
  { label: 'SIEM', pattern: /\bsiem\b/i },
  { label: 'Cryptography', pattern: /\bcryptograph/i },
  { label: 'Distributed Systems', pattern: /\bdistributed systems\b/i },
  { label: 'CI/CD', pattern: /\bci\/cd\b/i },
  { label: 'Playwright', pattern: /\bplaywright\b/i },
];

export function extractSkills(text: string): string[] {
  const found: string[] = [];
  for (const item of SKILL_DICTIONARY) {
    if (item.pattern.test(text)) {
      found.push(item.label);
    }
  }
  return found.slice(0, 14);
}

export function classifyJobDeterministic(input: {
  title: string;
  department?: string;
  description?: string;
  requirements?: string;
}): ClassificationResult {
  const title = input.title || '';
  const combined = `${title}\n${input.department ?? ''}\n${(input.description ?? '').slice(0, 2500)}\n${input.requirements ?? ''}`;
  const normTitle = normalizeTitle(title);
  const categories: Array<{ name: string; confidence: number }> = [];

  for (const rule of CATEGORY_RULES) {
    if (rule.excludeTitlePatterns?.some((re) => re.test(title))) {
      continue;
    }
    if (rule.titlePatterns.some((re) => re.test(title))) {
      const confidence = rule.name === 'Full Stack Developer' && !/full[- ]?stack/i.test(title) ? 0.65 : 0.92;
      categories.push({ name: rule.name, confidence });
    } else if (rule.bodyPatterns?.some((re) => re.test(combined)) && normTitle.includes('engineer')) {
      categories.push({ name: rule.name, confidence: 0.72 });
    }
  }

  // Avoid generic Full Stack fallback when a more specific engineering discipline matched strongly
  const filtered =
    categories.length > 1
      ? categories.filter((c) => !(c.name === 'Full Stack Developer' && c.confidence < 0.8))
      : categories;

  const deduped = Array.from(new Map(filtered.map((c) => [c.name, c])).values())
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 3);

  const experienceLevel = detectExperienceLevel(title, input.description ?? '');
  const skills = extractSkills(combined);

  return {
    categories: deduped,
    skills,
    experienceLevel,
    layer: 'deterministic',
  };
}

export async function classifyJobHybridAI(input: {
  title: string;
  department?: string;
  description?: string;
  requirements?: string;
  allowedCategories: string[];
}): Promise<ClassificationResult> {
  const baseline = classifyJobDeterministic(input);
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return baseline;
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const prompt = `Classify this job posting into 1 to 3 exact categories from the allowed list and extract up to 10 technical skills.
Allowed categories: ${input.allowedCategories.join(', ')}

Title: ${input.title}
Department: ${input.department ?? ''}
Description excerpt: ${(input.description ?? '').slice(0, 2000)}`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction:
          'You are a precise technical job taxonomy classifier. Return only categories from the allowed list and concrete technical skills present in the posting.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            categories: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            skills: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            experienceLevel: {
              type: Type.STRING,
            },
          },
        },
      },
    });

    const rawText = (response.text ?? '').trim();
    if (!rawText) return baseline;
    const parsed = JSON.parse(rawText) as {
      categories?: string[];
      skills?: string[];
      experienceLevel?: string;
    };

    const allowedSet = new Set(input.allowedCategories);
    const aiCategories = (parsed.categories ?? [])
      .filter((c) => allowedSet.has(c))
      .map((name) => ({ name, confidence: 0.95 }));

    const mergedCategories = Array.from(
      new Map([...baseline.categories, ...aiCategories].map((c) => [c.name, c])).values(),
    ).slice(0, 3);

    const mergedSkills = Array.from(
      new Set([...baseline.skills, ...(parsed.skills ?? []).map((s) => s.trim()).filter(Boolean)]),
    ).slice(0, 14);

    const validLevels: ExperienceLevel[] = ['intern', 'entry', 'mid', 'senior', 'staff', 'lead', 'unspecified'];
    const level = validLevels.includes(parsed.experienceLevel as ExperienceLevel)
      ? (parsed.experienceLevel as ExperienceLevel)
      : baseline.experienceLevel;

    return {
      categories: mergedCategories,
      skills: mergedSkills,
      experienceLevel: level,
      layer: 'hybrid_ai',
    };
  } catch {
    return baseline;
  }
}
