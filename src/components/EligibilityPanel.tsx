import type { EligibilityCheck } from '../shared/types';

const labels = { aligned: 'Matches', conflict: 'Conflict', review: 'Verify' };
const tones = { aligned: 'text-emerald-300', conflict: 'text-rose-300', review: 'text-amber-300' };

export function EligibilityPanel({ checks, expanded = false }: { checks?: EligibilityCheck[]; expanded?: boolean }) {
  if (!checks?.length) return null;
  const conflicts = checks.filter(c => c.status === 'conflict').map(c => c.label);
  const review = checks.filter(c => c.status === 'review').length;
  const status = conflicts.length ? 'conflict' : review ? 'review' : 'aligned';
  return (
    <details open={expanded} className="mt-4 rounded-lg border border-slate-700/70 bg-slate-950/30 px-3 py-2 text-xs">
      <summary className="cursor-pointer font-medium text-slate-200">
        Eligibility check <span className={tones[status]}> · {conflicts.length
          ? 'Check ' + conflicts.join(', ') : review ? `${review} to verify` : 'Four checks match'}</span>
      </summary>
      <ul className="mt-2 divide-y divide-slate-800">
        {checks.map(check => (
          <li key={check.label} className="py-2 leading-relaxed">
            <strong className="text-slate-100">{check.label}</strong>
            <span className={tones[check.status]}> · {labels[check.status]}</span>
            <p className="text-slate-400">{check.reason}</p>
            {check.evidence && <blockquote className="mt-1 border-l-2 border-slate-600 pl-2 text-slate-300 break-words">{check.evidence}</blockquote>}
          </li>
        ))}
      </ul>
      <p className="text-slate-400">Based on your Candidate Vault and the posting. Confirm details with the employer.</p>
    </details>
  );
}
