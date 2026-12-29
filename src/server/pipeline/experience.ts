// Extract only explicit English minimums. Ignore ranges without a requirement
// marker, alternatives, preferred qualifications and conflicting numbers.
export function minimumYears(description: string): number | null {
  return experienceRequirement(description)?.years ?? null;
}

export function experienceRequirement(description: string) {
  const lines = description.replace(/&lt;\/?(?:p|li|br|div)\b.*?&gt;/gi, '\n')
    .replace(/&lt;.*?&gt;/g, ' ').split(/[\n;!?]|\.(?=\s|$)/);
  const values = new Map<number, string>();
  let preferred = false;
  for (const line of lines) {
    const text = line.trim().toLowerCase();
    if (/^(preferred|nice to have|bonus|desirable)/.test(text)) preferred = true;
    if (/^(minimum|required|basic|mandatory|essential|requirements)/.test(text)) preferred = false;
    if (!/\byears?\b/.test(text) || !/\bexperience\b/.test(text)) continue;
    if (preferred || /\b(preferred|optional|desirable|bonus|ideally)\b|nice to have/.test(text)) continue;
    if (/\b(or|not|no|equivalent|up to|maximum|less than)\b|\d\.\d/.test(text)) return null;
    const match = text.match(/\b(\d{1,2})(\+|\s*[-–]\s*\d{1,2})?\s*years?['’]?\s+(?:of\s+)?(?:(?:relevant|professional|work|industry|software|development|engineering|commercial)\s+)*experience\b/);
    if (!match || (text.match(/\byears?\b/g) ?? []).length !== 1) return null;
    if (match[2] !== '+' && !/\b(minimum|at least|require[ds]?|must|mandatory)\b/.test(text)) return null;
    values.set(Number(match[1]), line.trim());
  }
  if (values.size !== 1) return null;
  const [[years, evidence]] = values;
  return { years, evidence };
}
