import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Download,
  ExternalLink,
  FileText,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { api, formatEnumLabel, formatLocalTime, formatRelativeTime } from '../lib/api';
import type { AgentOverviewStats, ApplicationStatus, JobApplicationRecord } from '../shared/types';

interface AgentApplicationsViewProps {
  onNavigateVault: () => void;
  refreshTick: number;
  onMutated: () => void;
}

const STATUS_META: Record<ApplicationStatus, { label: string; color: string }> = {
  queued: { label: 'Queued', color: 'text-slate-300 border-slate-700 bg-slate-800/60' },
  inspecting_form: { label: 'Inspecting Form', color: 'text-blue-300 border-blue-500/40 bg-blue-500/10' },
  tailoring_resume: { label: 'Tailoring Resume', color: 'text-violet-300 border-violet-500/40 bg-violet-500/10' },
  awaiting_user_input: { label: 'Action Needed', color: 'text-amber-300 border-amber-500/50 bg-amber-500/15' },
  ready_to_submit: { label: 'Ready to Review', color: 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10' },
  submitting: { label: 'Submitting', color: 'text-blue-300 border-blue-500/40 bg-blue-500/10' },
  handoff_required: { label: 'Packet Ready', color: 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10' },
  submitted: { label: 'Submitted', color: 'text-[#1ED760] border-emerald-500/50 bg-emerald-500/20' },
  failed: { label: 'Failed', color: 'text-rose-300 border-rose-500/40 bg-rose-500/10' },
  cancelled: { label: 'Cancelled', color: 'text-slate-400 border-slate-700 bg-slate-800/40' },
};

export function AgentApplicationsView({
  onNavigateVault,
  refreshTick,
  onMutated,
}: AgentApplicationsViewProps) {
  const [overview, setOverview] = useState<AgentOverviewStats | null>(null);
  const [applications, setApplications] = useState<JobApplicationRecord[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [filter, setFilter] = useState<'all' | 'awaiting' | 'ready' | 'submitted'>('all');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});
  const [saveToDossier, setSaveToDossier] = useState(true);
  const [receiptNote, setReceiptNote] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<'questions' | 'resume' | 'cover' | 'timeline'>('questions');

  const loadData = async () => {
    setLoading(true);
    try {
      const [ov, list] = await Promise.all([api.getAgentOverview(), api.getApplications()]);
      setOverview(ov.overview);
      setApplications(list.applications);
      setSelectedId((prev) => {
        if (prev && list.applications.some((a) => a.id === prev)) return prev;
        return list.applications[0]?.id ?? null;
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [refreshTick]);

  const selected = applications.find((a) => a.id === selectedId) ?? null;

  useEffect(() => {
    if (!selected) return;
    if (selected.status === 'awaiting_user_input') {
      setDetailTab('questions');
    } else if (selected.status === 'ready_to_submit' || selected.status === 'handoff_required') {
      setDetailTab('resume');
    }
    const nextDrafts: Record<string, string> = {};
    for (const q of selected.missingQuestions) {
      nextDrafts[q.key] = selected.answers[q.key] ?? '';
    }
    setAnswerDrafts(nextDrafts);
  }, [selected?.id, selected?.status]);

  const filtered = applications.filter((a) => {
    if (filter === 'awaiting') return a.status === 'awaiting_user_input';
    if (filter === 'ready') return a.status === 'ready_to_submit' || a.status === 'handoff_required';
    if (filter === 'submitted') return a.status === 'submitted';
    return true;
  });

  const handleCopy = (key: string, value: string) => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
  };

  const handleDownloadResume = (app: JobApplicationRecord) => {
    const blob = new Blob([app.tailoredResumeText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${app.companyName.replace(/\s+/g, '_')}_${app.jobTitle.replace(/\W+/g, '_')}_Resume.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSubmitAnswers = async (app: JobApplicationRecord) => {
    setBusyId(app.id);
    try {
      const res = await api.submitApplicationAnswers(app.id, answerDrafts, saveToDossier);
      setApplications((prev) => prev.map((item) => (item.id === app.id ? res.application : item)));
      onMutated();
      void api.getAgentOverview().then((ov) => setOverview(ov.overview));
    } finally {
      setBusyId(null);
    }
  };

  const handleRegenerateResume = async (app: JobApplicationRecord) => {
    setBusyId(app.id);
    try {
      const res = await api.regenerateApplicationResume(app.id);
      setApplications((prev) => prev.map((item) => (item.id === app.id ? res.application : item)));
      onMutated();
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmSubmitted = async (app: JobApplicationRecord) => {
    setBusyId(app.id);
    try {
      const res = await api.confirmApplicationSubmitted(app.id, receiptNote.trim() || undefined);
      setApplications((prev) => prev.map((item) => (item.id === app.id ? res.application : item)));
      setReceiptNote('');
      onMutated();
      void api.getAgentOverview().then((ov) => setOverview(ov.overview));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (app: JobApplicationRecord) => {
    await api.deleteApplication(app.id);
    setApplications((prev) => prev.filter((item) => item.id !== app.id));
    if (selectedId === app.id) setSelectedId(null);
    onMutated();
    void api.getAgentOverview().then((ov) => setOverview(ov.overview));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-white">Auto-Apply Agent</h1>
          <p className="mt-1 text-sm text-slate-400">
            Autonomous application preparation: live ATS form inspection, JD-tailored resumes, missing-info prompts, and
            tracked submissions.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onNavigateVault}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
          >
            Configure Vault & Auto-Apply
          </button>
          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="rounded-xl border border-slate-800/90 bg-[#0e1720] p-4">
          <p className="text-xs text-slate-400">Auto-Apply Mode</p>
          <p
            className={`mt-2 font-mono text-lg font-bold ${
              overview?.autoApplyEnabled ? 'text-[#1ED760]' : 'text-slate-400'
            }`}
          >
            {overview?.autoApplyEnabled ? 'ON' : 'OFF'}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800/90 bg-[#0e1720] p-4">
          <p className="text-xs text-slate-400">Needs Your Input</p>
          <p className="mt-2 font-mono text-2xl font-bold text-amber-400 tabular-nums">
            {overview?.awaitingInput ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800/90 bg-[#0e1720] p-4">
          <p className="text-xs text-slate-400">Ready / Packet Built</p>
          <p className="mt-2 font-mono text-2xl font-bold text-emerald-400 tabular-nums">
            {overview?.readyToSubmit ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800/90 bg-[#0e1720] p-4">
          <p className="text-xs text-slate-400">Submitted</p>
          <p className="mt-2 font-mono text-2xl font-bold text-white tabular-nums">
            {overview?.submittedCount ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800/90 bg-[#0e1720] p-4">
          <p className="text-xs text-slate-400">Daily Cap Usage</p>
          <p className="mt-2 font-mono text-2xl font-bold text-blue-400 tabular-nums">
            {overview?.submittedToday ?? 0}/{overview?.dailyCap ?? 10}
          </p>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { id: 'all', label: `All (${applications.length})` },
          { id: 'awaiting', label: `Action Needed (${overview?.awaitingInput ?? 0})` },
          { id: 'ready', label: `Ready / Packet (${overview?.readyToSubmit ?? 0})` },
          { id: 'submitted', label: `Submitted (${overview?.submittedCount ?? 0})` },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id as typeof filter)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
              filter === tab.id
                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                : 'border-slate-800 bg-[#0e1720] text-slate-400 hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="h-64 rounded-xl border border-slate-800 bg-[#0e1720] animate-pulse" />
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-[#0e1720] p-10 text-center space-y-3">
          <Bot className="mx-auto h-8 w-8 text-slate-500" />
          <p className="font-display text-base font-semibold text-white">No agent applications yet</p>
          <p className="mx-auto max-w-md text-xs text-slate-400">
            Click <span className="text-emerald-400 font-medium">Agent Apply</span> on any job in Discover Jobs, or
            enable Auto-Apply inside Candidate Vault to launch automatically when new matches arrive.
          </p>
          <button
            type="button"
            onClick={onNavigateVault}
            className="mt-2 rounded-lg bg-[#1ED760] px-4 py-2 text-xs font-bold text-[#06130d] hover:bg-[#22e568] cursor-pointer"
          >
            Set Up Candidate Vault
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Application Queue List */}
          <div className="lg:col-span-4 space-y-2.5 max-h-[760px] overflow-y-auto pr-1">
            {filtered.map((app) => {
              const meta = STATUS_META[app.status];
              const isSelected = app.id === selected?.id;
              return (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => setSelectedId(app.id)}
                  className={`w-full text-left rounded-xl border p-4 transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-emerald-500/60 bg-[#112029]'
                      : 'border-slate-800/90 bg-[#0e1720] hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white truncate">{app.jobTitle}</p>
                      <p className="text-xs text-slate-400 truncate mt-0.5">
                        {app.companyName} · {app.location}
                      </p>
                    </div>
                    <span className={`rounded-md border px-2 py-0.5 text-[10px] font-medium shrink-0 ${meta.color}`}>
                      {meta.label}
                    </span>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between text-[11px] font-mono text-slate-500 tabular-nums">
                    <span>
                      {app.atsScore !== null ? `ATS ${app.atsScore}%` : 'Pending tailor'}
                      {app.triggerType === 'auto' ? ' · Auto' : ''}
                    </span>
                    <span>{formatRelativeTime(app.updatedAt)}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Detail Inspector */}
          {selected && (
            <div className="lg:col-span-8 rounded-xl border border-slate-800/90 bg-[#0e1720] p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${STATUS_META[selected.status].color}`}>
                      {STATUS_META[selected.status].label}
                    </span>
                    <span className="text-xs text-slate-400">
                      {formatEnumLabel(selected.atsProvider)} ATS ·{' '}
                      {selected.formSource === 'ats_live_form' ? 'Live ATS form schema' : 'JD inferred form'}
                    </span>
                  </div>
                  <h2 className="mt-2 font-display text-xl font-bold text-white">{selected.jobTitle}</h2>
                  <p className="text-sm text-slate-300 mt-0.5">
                    {selected.companyName} · {selected.location}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleRegenerateResume(selected)}
                    disabled={busyId === selected.id}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-violet-400" />
                    Re-tailor
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(selected)}
                    aria-label="Remove application"
                    className="rounded-lg border border-slate-700 p-2 text-slate-400 hover:text-rose-400 hover:bg-slate-800 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Action Needed Banner */}
              {selected.status === 'awaiting_user_input' && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="h-4 w-4 text-amber-400 mt-0.5 shrink-0" />
                    <div>
                      <p className="text-sm font-semibold text-amber-200">
                        Agent paused — {selected.missingQuestions.length} required detail(s) needed
                      </p>
                      <p className="text-xs text-amber-100/80 mt-0.5">
                        Provide the details below to complete this application packet. Check the box to store them in
                        your Candidate Vault so future applications fill automatically.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                    {selected.missingQuestions.map((q) => (
                      <div key={q.key} className={q.type === 'textarea' ? 'md:col-span-2' : ''}>
                        <label className="block text-xs font-medium text-amber-100 mb-1">
                          {q.label} <span className="text-rose-400">*</span>
                          <span className="ml-1.5 text-[10px] font-normal text-amber-200/60">
                            ({q.source === 'ats_live_form' ? 'Live ATS' : q.source === 'jd_inferred' ? 'JD req' : 'Profile'})
                          </span>
                        </label>
                        {q.options && q.options.length > 0 ? (
                          <select
                            value={answerDrafts[q.key] ?? ''}
                            onChange={(e) => setAnswerDrafts((prev) => ({ ...prev, [q.key]: e.target.value }))}
                            className="w-full rounded-lg border border-amber-500/40 bg-[#0b131b] px-3 py-2 text-sm text-white focus:border-emerald-400 focus:outline-none"
                          >
                            <option value="">Select an answer</option>
                            {q.options.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : q.type === 'textarea' ? (
                          <textarea
                            rows={3}
                            value={answerDrafts[q.key] ?? ''}
                            onChange={(e) => setAnswerDrafts((prev) => ({ ...prev, [q.key]: e.target.value }))}
                            placeholder={q.placeholder || 'Enter your answer'}
                            className="w-full rounded-lg border border-amber-500/40 bg-[#0b131b] px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
                          />
                        ) : (
                          <input
                            type="text"
                            value={answerDrafts[q.key] ?? ''}
                            onChange={(e) => setAnswerDrafts((prev) => ({ ...prev, [q.key]: e.target.value }))}
                            placeholder={q.placeholder || 'Enter your answer'}
                            className="w-full rounded-lg border border-amber-500/40 bg-[#0b131b] px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
                          />
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                    <label className="inline-flex items-center gap-2 text-xs text-amber-100 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={saveToDossier}
                        onChange={(e) => setSaveToDossier(e.target.checked)}
                        className="h-4 w-4 accent-[#1ED760]"
                      />
                      Save to Candidate Vault for future auto-fill
                    </label>
                    <button
                      type="button"
                      onClick={() => handleSubmitAnswers(selected)}
                      disabled={busyId === selected.id}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#1ED760] px-4 py-2 text-xs font-bold text-[#06130d] hover:bg-[#22e568] cursor-pointer disabled:opacity-50"
                    >
                      <Send className="h-3.5 w-3.5" />
                      {busyId === selected.id ? 'Resuming...' : 'Save & Resume Agent'}
                    </button>
                  </div>
                </div>
              )}

              {/* Ready / Handoff Finalization Panel */}
              {(selected.status === 'ready_to_submit' || selected.status === 'handoff_required') && (
                <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <CheckCircle2 className="h-4 w-4 text-emerald-400 mt-0.5 shrink-0" />
                    <div className="text-xs text-emerald-100 space-y-1">
                      <p className="text-sm font-semibold text-white">
                        Tailored application packet is ready ({selected.atsScore ?? 0}% ATS alignment)
                      </p>
                      <p className="text-emerald-100/80">
                        External ATS portals like {formatEnumLabel(selected.atsProvider)} require browser CAPTCHA or
                        direct portal confirmation to submit. Open the official portal with your tailored resume and
                        mapped answers ready, then confirm below to log your receipt.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <a
                      href={selected.applicationUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1ED760] px-4 py-2 text-xs font-bold text-[#06130d] hover:bg-[#22e568]"
                    >
                      Open Official Portal
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                    <input
                      type="text"
                      value={receiptNote}
                      onChange={(e) => setReceiptNote(e.target.value)}
                      placeholder="Optional confirmation ID / note"
                      className="flex-1 min-w-[180px] rounded-lg border border-emerald-500/30 bg-[#0b131b] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleConfirmSubmitted(selected)}
                      disabled={busyId === selected.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/50 bg-[#0e1720] px-3.5 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/15 cursor-pointer"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Mark Submitted
                    </button>
                  </div>
                </div>
              )}

              {selected.status === 'submitted' && (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-emerald-300 font-medium inline-flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4" />
                    Submitted {selected.submittedAt ? formatLocalTime(selected.submittedAt) : ''}
                  </span>
                  {selected.submissionReceipt && (
                    <span className="font-mono text-emerald-200">Receipt: {selected.submissionReceipt}</span>
                  )}
                </div>
              )}

              {/* Sub-tabs */}
              <div className="flex flex-wrap gap-1 border-b border-slate-800">
                {[
                  { id: 'questions', label: `Form Answers (${selected.questions.length})` },
                  { id: 'resume', label: `Tailored Resume${selected.atsScore !== null ? ` (${selected.atsScore}%)` : ''}` },
                  { id: 'cover', label: 'Cover Note' },
                  { id: 'timeline', label: `Agent Log (${selected.stepsLog.length})` },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setDetailTab(t.id as typeof detailTab)}
                    className={`px-3.5 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                      detailTab === t.id
                        ? 'border-emerald-400 text-emerald-300'
                        : 'border-transparent text-slate-400 hover:text-white'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {detailTab === 'questions' && (
                <div className="space-y-2.5 max-h-[360px] overflow-y-auto pr-1">
                  {selected.questions.map((q) => {
                    const val = selected.answers[q.key] || '';
                    return (
                      <div
                        key={q.key}
                        className="rounded-lg border border-slate-800 bg-[#0b131b] p-3 flex items-start justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-slate-300">
                            {q.label}
                            {q.required && <span className="text-rose-400 ml-1">*</span>}
                          </p>
                          <p className={`mt-1 text-xs break-words ${val ? 'text-white' : 'text-amber-400'}`}>
                            {val || 'Missing — awaiting your answer'}
                          </p>
                        </div>
                        {val && (
                          <button
                            type="button"
                            onClick={() => handleCopy(q.key, val)}
                            className="rounded-md border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer shrink-0"
                          >
                            {copiedKey === q.key ? <Check className="h-3 w-3 text-emerald-400" /> : <ClipboardCopy className="h-3 w-3" />}
                            {copiedKey === q.key ? 'Copied' : 'Copy'}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {detailTab === 'resume' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/70 px-2.5 py-1 text-slate-200">
                        <FileText className="h-3.5 w-3.5 text-emerald-400" />
                        {selected.tailoringMode === 'gemini_ai' ? 'Gemini AI Tailored' : 'Rule-based Template'}
                      </span>
                      {selected.matchedSkills.length > 0 && (
                        <span className="text-emerald-300">
                          Matched: {selected.matchedSkills.slice(0, 6).join(', ')}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleCopy('resume', selected.tailoredResumeText)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800 cursor-pointer"
                      >
                        {copiedKey === 'resume' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <ClipboardCopy className="h-3.5 w-3.5" />}
                        {copiedKey === 'resume' ? 'Copied' : 'Copy'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadResume(selected)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800 cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download .txt
                      </button>
                    </div>
                  </div>

                  {selected.missingSkills.length > 0 && (
                    <p className="text-xs text-amber-300">
                      JD skill gaps not found in master resume: {selected.missingSkills.slice(0, 8).join(', ')}
                    </p>
                  )}

                  {selected.changesApplied.length > 0 && (
                    <ul className="space-y-1 text-xs text-slate-400 list-disc pl-5">
                      {selected.changesApplied.map((c, idx) => (
                        <li key={idx}>{c}</li>
                      ))}
                    </ul>
                  )}

                  <pre className="max-h-[340px] overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-800 bg-[#0b131b] p-4 font-mono text-xs leading-relaxed text-slate-200">
                    {selected.tailoredResumeText || 'No tailored resume generated yet.'}
                  </pre>
                </div>
              )}

              {detailTab === 'cover' && (
                <div className="space-y-3">
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => handleCopy('cover', selected.coverNote)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800 cursor-pointer"
                    >
                      {copiedKey === 'cover' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <ClipboardCopy className="h-3.5 w-3.5" />}
                      {copiedKey === 'cover' ? 'Copied' : 'Copy Cover Note'}
                    </button>
                  </div>
                  <pre className="whitespace-pre-wrap rounded-lg border border-slate-800 bg-[#0b131b] p-4 font-sans text-sm leading-relaxed text-slate-200">
                    {selected.coverNote || 'No cover note generated yet.'}
                  </pre>
                </div>
              )}

              {detailTab === 'timeline' && (
                <div className="space-y-3">
                  {selected.stepsLog.map((s, idx) => (
                    <div key={idx} className="flex items-start gap-3 text-xs border-b border-slate-800/70 pb-3 last:border-0">
                      <span
                        className={`mt-1 h-2 w-2 rounded-full shrink-0 ${
                          s.status === 'ok'
                            ? 'bg-emerald-400'
                            : s.status === 'waiting'
                              ? 'bg-amber-400'
                              : s.status === 'error'
                                ? 'bg-rose-400'
                                : 'bg-blue-400'
                        }`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="font-semibold text-white">{s.step}</p>
                          <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                            {formatLocalTime(s.timestamp)}
                          </span>
                        </div>
                        <p className="text-slate-400 mt-0.5">{s.detail}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
