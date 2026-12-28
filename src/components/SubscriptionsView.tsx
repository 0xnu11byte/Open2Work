import { useEffect, useState, type FormEvent } from 'react';
import { Pause, Pencil, Play, Plus, Trash2, X } from 'lucide-react';
import { api, ApiError, formatEnumLabel } from '../lib/api';
import type {
  EmploymentType,
  ExperienceLevel,
  NotificationFrequency,
  NotificationScope,
  Subscription,
  WorkplaceType,
} from '../shared/types';

interface SubscriptionsViewProps {
  onMutated: () => void;
}

interface SubFormState {
  roleTitle: string;
  altTitleKeywords: string;
  includeKeywords: string;
  excludeKeywords: string;
  preferredLocations: string;
  workplacePreference: WorkplaceType | 'any';
  experienceLevel: ExperienceLevel | 'any';
  preferredCompanies: string;
  excludedCompanies: string;
  employmentType: EmploymentType | 'any';
  minMatchScore: number;
  inApp: boolean;
  email: boolean;
  browserPush: boolean;
  notifyFrequency: NotificationFrequency;
  notifyScope: NotificationScope;
  isActive: boolean;
}

const EMPTY_FORM: SubFormState = {
  roleTitle: '',
  altTitleKeywords: '',
  includeKeywords: '',
  excludeKeywords: '',
  preferredLocations: '',
  workplacePreference: 'any',
  experienceLevel: 'any',
  preferredCompanies: '',
  excludedCompanies: '',
  employmentType: 'full_time',
  minMatchScore: 50,
  inApp: true,
  email: true,
  browserPush: false,
  notifyFrequency: 'instant',
  notifyScope: 'new_and_updated',
  isActive: true,
};

function parseCsv(text: string): string[] {
  return text
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function SubscriptionsView({ onMutated }: SubscriptionsViewProps) {
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<SubFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadSubscriptions = async () => {
    setLoading(true);
    try {
      const res = await api.getSubscriptions();
      setSubscriptions(res.subscriptions);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSubscriptions();
  }, []);

  const openCreateModal = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setError(null);
    setModalOpen(true);
  };

  const applySde1Template = () => {
    setEditingId(null);
    setForm({
      ...EMPTY_FORM,
      roleTitle: 'Software Development Engineer I',
      altTitleKeywords: 'SDE I, Software Engineer I, Junior Software Engineer, Associate Software Engineer, Backend Engineer I',
      includeKeywords: 'TypeScript, Python, Go, Distributed Systems, PostgreSQL',
      excludeKeywords: 'Senior, Staff, Principal, Engineering Manager',
      preferredLocations: 'Remote, Seattle, San Francisco',
      experienceLevel: 'entry',
      minMatchScore: 50,
    });
    setError(null);
    setModalOpen(true);
  };

  const openEditModal = (sub: Subscription) => {
    setEditingId(sub.id);
    setForm({
      roleTitle: sub.roleTitle,
      altTitleKeywords: sub.altTitleKeywords.join(', '),
      includeKeywords: sub.includeKeywords.join(', '),
      excludeKeywords: sub.excludeKeywords.join(', '),
      preferredLocations: sub.preferredLocations.join(', '),
      workplacePreference: sub.workplacePreference,
      experienceLevel: sub.experienceLevel,
      preferredCompanies: sub.preferredCompanies.join(', '),
      excludedCompanies: sub.excludedCompanies.join(', '),
      employmentType: sub.employmentType,
      minMatchScore: sub.minMatchScore,
      inApp: sub.notifyChannels.inApp,
      email: sub.notifyChannels.email,
      browserPush: sub.notifyChannels.browserPush,
      notifyFrequency: sub.notifyFrequency,
      notifyScope: sub.notifyScope,
      isActive: sub.isActive,
    });
    setError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        roleTitle: form.roleTitle.trim(),
        altTitleKeywords: parseCsv(form.altTitleKeywords),
        includeKeywords: parseCsv(form.includeKeywords),
        excludeKeywords: parseCsv(form.excludeKeywords),
        preferredLocations: parseCsv(form.preferredLocations),
        workplacePreference: form.workplacePreference,
        experienceLevel: form.experienceLevel,
        preferredCompanies: parseCsv(form.preferredCompanies),
        excludedCompanies: parseCsv(form.excludedCompanies),
        employmentType: form.employmentType,
        minMatchScore: Number(form.minMatchScore),
        notifyChannels: {
          inApp: form.inApp,
          email: form.email,
          browserPush: form.browserPush,
        },
        notifyFrequency: form.notifyFrequency,
        notifyScope: form.notifyScope,
        isActive: form.isActive,
      };

      if (editingId) {
        const res = await api.updateSubscription(editingId, payload);
        setFeedback(`Updated "${res.subscription.roleTitle}" — ${res.matchedCount} current openings matched.`);
      } else {
        const res = await api.createSubscription(payload);
        setFeedback(`Created "${res.subscription.roleTitle}" — ${res.matchedCount} current openings matched.`);
      }
      setModalOpen(false);
      await loadSubscriptions();
      onMutated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save subscription.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (sub: Subscription) => {
    await api.toggleSubscriptionStatus(sub.id, !sub.isActive);
    await loadSubscriptions();
    onMutated();
  };

  const handleDelete = async (sub: Subscription) => {
    await api.deleteSubscription(sub.id);
    setFeedback(`Deleted subscription "${sub.roleTitle}".`);
    await loadSubscriptions();
    onMutated();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-white">My Subscriptions</h1>
          <p className="mt-1 text-sm text-slate-400">
            Configure role titles, alternative keywords, strict exclusions, and alert channels.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={applySde1Template}
            className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
          >
            Load SDE I Preset
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1ED760] px-4 py-2 text-xs font-bold text-[#06130d] hover:bg-[#22e568] cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            Create Subscription
          </button>
        </div>
      </div>

      {feedback && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200 flex items-center justify-between gap-3">
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)} aria-label="Dismiss notice" className="text-emerald-300 hover:text-white cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          {[1, 2].map((n) => (
            <div key={n} className="h-32 rounded-xl border border-slate-800 bg-[#0e1720] animate-pulse" />
          ))}
        </div>
      ) : subscriptions.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-[#0e1720] p-10 text-center">
          <p className="text-base font-semibold text-white">No role subscriptions yet</p>
          <p className="mt-1.5 text-sm text-slate-400 max-w-md mx-auto">
            Add a subscription such as Software Development Engineer I or Security Engineer to automatically score and
            alert on matching ATS openings.
          </p>
          <div className="mt-5 flex justify-center gap-3">
            <button
              type="button"
              onClick={applySde1Template}
              className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              Try SDE I Example
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="rounded-lg bg-[#1ED760] px-4 py-2 text-xs font-bold text-[#06130d] hover:bg-[#22e568] cursor-pointer"
            >
              Create First Subscription
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {subscriptions.map((sub) => (
            <div
              key={sub.id}
              className="rounded-xl border border-slate-800/90 bg-[#0e1720] p-5 flex flex-col lg:flex-row lg:items-start justify-between gap-5"
            >
              <div className="space-y-2 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="font-display text-lg font-semibold text-white">{sub.roleTitle}</h2>
                  <span
                    className={`font-mono text-xs font-medium ${
                      sub.isActive ? 'text-emerald-400' : 'text-amber-400'
                    }`}
                  >
                    {sub.isActive ? 'Active' : 'Paused'}
                  </span>
                  <span className="font-mono text-xs text-blue-400 tabular-nums">
                    {sub.matchCount ?? 0} live matches
                  </span>
                </div>

                <p className="text-xs text-slate-400">
                  Min score: <span className="font-mono text-slate-200 tabular-nums">{sub.minMatchScore}%</span>
                  <span aria-hidden="true"> · </span>
                  Experience: <span className="text-slate-200">{formatEnumLabel(sub.experienceLevel)}</span>
                  <span aria-hidden="true"> · </span>
                  Workplace: <span className="text-slate-200">{formatEnumLabel(sub.workplacePreference)}</span>
                  <span aria-hidden="true"> · </span>
                  Cadence: <span className="text-slate-200">{formatEnumLabel(sub.notifyFrequency)}</span>
                </p>

                {sub.altTitleKeywords.length > 0 && (
                  <p className="text-xs text-slate-400">
                    Aliases: <span className="text-slate-200">{sub.altTitleKeywords.join(', ')}</span>
                  </p>
                )}
                {sub.includeKeywords.length > 0 && (
                  <p className="text-xs text-slate-400">
                    Include: <span className="text-emerald-300">{sub.includeKeywords.join(', ')}</span>
                  </p>
                )}
                {sub.excludeKeywords.length > 0 && (
                  <p className="text-xs text-slate-400">
                    Exclude: <span className="text-rose-300">{sub.excludeKeywords.join(', ')}</span>
                  </p>
                )}
                {(sub.preferredLocations.length > 0 || sub.preferredCompanies.length > 0) && (
                  <p className="text-xs text-slate-400">
                    {sub.preferredLocations.length > 0 && `Locations: ${sub.preferredLocations.join(', ')}`}
                    {sub.preferredLocations.length > 0 && sub.preferredCompanies.length > 0 && ' · '}
                    {sub.preferredCompanies.length > 0 && `Companies: ${sub.preferredCompanies.join(', ')}`}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleToggle(sub)}
                  aria-label={sub.isActive ? `Pause ${sub.roleTitle}` : `Resume ${sub.roleTitle}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
                >
                  {sub.isActive ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  {sub.isActive ? 'Pause' : 'Resume'}
                </button>
                <button
                  type="button"
                  onClick={() => openEditModal(sub)}
                  aria-label={`Edit ${sub.roleTitle}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(sub)}
                  aria-label={`Delete ${sub.roleTitle}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/35 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={editingId ? 'Edit subscription' : 'Create subscription'}
        >
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-800 bg-[#0d1720] p-6">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <h2 className="font-display text-lg font-bold text-white">
                {editingId ? 'Edit Job Subscription' : 'New Job Subscription'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close subscription modal"
                className="rounded-lg border border-slate-700 p-1.5 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {error && (
              <div role="alert" className="mt-4 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
                {error}
              </div>
            )}

            <form onSubmit={handleSave} className="mt-5 space-y-4">
              <div>
                <label htmlFor="sub-role" className="block text-xs font-medium text-slate-300 mb-1">
                  Primary job title or role *
                </label>
                <input
                  id="sub-role"
                  type="text"
                  required
                  value={form.roleTitle}
                  onChange={(e) => setForm({ ...form, roleTitle: e.target.value })}
                  placeholder="Software Development Engineer I"
                  className="w-full rounded-lg border border-slate-700 bg-[#091117] px-3 py-2 text-sm text-white focus:border-emerald-400 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="sub-alt" className="block text-xs font-medium text-slate-300 mb-1">
                    Alternative title keywords (comma-separated)
                  </label>
                  <input
                    id="sub-alt"
                    type="text"
                    value={form.altTitleKeywords}
                    onChange={(e) => setForm({ ...form, altTitleKeywords: e.target.value })}
                    placeholder="SDE I, Software Engineer I, Junior SWE"
                    className="w-full rounded-lg border border-slate-700 bg-[#091117] px-3 py-2 text-xs text-white focus:border-emerald-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="sub-inc" className="block text-xs font-medium text-slate-300 mb-1">
                    Include keywords / skills
                  </label>
                  <input
                    id="sub-inc"
                    type="text"
                    value={form.includeKeywords}
                    onChange={(e) => setForm({ ...form, includeKeywords: e.target.value })}
                    placeholder="Python, Go, Distributed Systems"
                    className="w-full rounded-lg border border-slate-700 bg-[#091117] px-3 py-2 text-xs text-white focus:border-emerald-400 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="sub-exc" className="block text-xs font-medium text-slate-300 mb-1">
                    Exclude keywords (hard filter)
                  </label>
                  <input
                    id="sub-exc"
                    type="text"
                    value={form.excludeKeywords}
                    onChange={(e) => setForm({ ...form, excludeKeywords: e.target.value })}
                    placeholder="Senior, Staff, Principal, Manager"
                    className="w-full rounded-lg border border-slate-700 bg-[#091117] px-3 py-2 text-xs text-white focus:border-emerald-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="sub-loc" className="block text-xs font-medium text-slate-300 mb-1">
                    Preferred locations
                  </label>
                  <input
                    id="sub-loc"
                    type="text"
                    value={form.preferredLocations}
                    onChange={(e) => setForm({ ...form, preferredLocations: e.target.value })}
                    placeholder="Remote, Seattle, New York"
                    className="w-full rounded-lg border border-slate-700 bg-[#091117] px-3 py-2 text-xs text-white focus:border-emerald-400 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="sub-comp" className="block text-xs font-medium text-slate-300 mb-1">
                    Preferred companies
                  </label>
                  <input
                    id="sub-comp"
                    type="text"
                    value={form.preferredCompanies}
                    onChange={(e) => setForm({ ...form, preferredCompanies: e.target.value })}
                    placeholder="Stripe, Cloudflare, Linear"
                    className="w-full rounded-lg border border-slate-700 bg-[#091117] px-3 py-2 text-xs text-white focus:border-emerald-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="sub-excomp" className="block text-xs font-medium text-slate-300 mb-1">
                    Excluded companies
                  </label>
                  <input
                    id="sub-excomp"
                    type="text"
                    value={form.excludedCompanies}
                    onChange={(e) => setForm({ ...form, excludedCompanies: e.target.value })}
                    placeholder="Optional blocklist"
                    className="w-full rounded-lg border border-slate-700 bg-[#091117] px-3 py-2 text-xs text-white focus:border-emerald-400 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="sub-wp" className="block text-xs font-medium text-slate-300 mb-1">
                    Remote preference
                  </label>
                  <select
                    id="sub-wp"
                    value={form.workplacePreference}
                    onChange={(e) => setForm({ ...form, workplacePreference: e.target.value as WorkplaceType | 'any' })}
                    className="w-full rounded-lg border border-slate-700 bg-[#091117] px-3 py-2 text-xs text-white"
                  >
                    <option value="any">Any</option>
                    <option value="remote">Remote</option>
                    <option value="hybrid">Hybrid</option>
                    <option value="onsite">Onsite</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="sub-exp" className="block text-xs font-medium text-slate-300 mb-1">
                    Experience level
                  </label>
                  <select
                    id="sub-exp"
                    value={form.experienceLevel}
                    onChange={(e) => setForm({ ...form, experienceLevel: e.target.value as ExperienceLevel | 'any' })}
                    className="w-full rounded-lg border border-slate-700 bg-[#091117] px-3 py-2 text-xs text-white"
                  >
                    <option value="any">Any</option>
                    <option value="intern">Intern</option>
                    <option value="entry">Entry / SDE I</option>
                    <option value="mid">Mid / SDE II</option>
                    <option value="senior">Senior</option>
                    <option value="staff">Staff</option>
                    <option value="lead">Lead</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="sub-emp" className="block text-xs font-medium text-slate-300 mb-1">
                    Employment type
                  </label>
                  <select
                    id="sub-emp"
                    value={form.employmentType}
                    onChange={(e) => setForm({ ...form, employmentType: e.target.value as EmploymentType | 'any' })}
                    className="w-full rounded-lg border border-slate-700 bg-[#091117] px-3 py-2 text-xs text-white"
                  >
                    <option value="any">Any</option>
                    <option value="full_time">Full-time</option>
                    <option value="internship">Internship</option>
                    <option value="contract">Contract</option>
                    <option value="part_time">Part-time</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <label htmlFor="sub-score" className="font-medium text-slate-300">
                    Minimum match score threshold
                  </label>
                  <span className="font-mono text-emerald-400 tabular-nums">{form.minMatchScore}%</span>
                </div>
                <input
                  id="sub-score"
                  type="range"
                  min={20}
                  max={95}
                  step={5}
                  value={form.minMatchScore}
                  onChange={(e) => setForm({ ...form, minMatchScore: Number(e.target.value) })}
                  className="w-full accent-[#1ED760]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-800">
                <div>
                  <label htmlFor="sub-freq" className="block text-xs font-medium text-slate-300 mb-1">
                    Alert frequency
                  </label>
                  <select
                    id="sub-freq"
                    value={form.notifyFrequency}
                    onChange={(e) => setForm({ ...form, notifyFrequency: e.target.value as NotificationFrequency })}
                    className="w-full rounded-lg border border-slate-700 bg-[#091117] px-3 py-2 text-xs text-white"
                  >
                    <option value="instant">Instant alerts</option>
                    <option value="digest_30m">Digest every 30 min</option>
                    <option value="daily">Daily digest</option>
                    <option value="weekly">Weekly digest</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="sub-scope" className="block text-xs font-medium text-slate-300 mb-1">
                    Trigger scope
                  </label>
                  <select
                    id="sub-scope"
                    value={form.notifyScope}
                    onChange={(e) => setForm({ ...form, notifyScope: e.target.value as NotificationScope })}
                    className="w-full rounded-lg border border-slate-700 bg-[#091117] px-3 py-2 text-xs text-white"
                  >
                    <option value="new_and_updated">New and updated jobs</option>
                    <option value="new_only">New jobs only</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-5 text-xs text-slate-300">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={form.inApp} onChange={(e) => setForm({ ...form, inApp: e.target.checked })} />
                  In-app alerts
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={form.email} onChange={(e) => setForm({ ...form, email: e.target.checked })} />
                  Email alerts
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={form.browserPush} onChange={(e) => setForm({ ...form, browserPush: e.target.checked })} />
                  Browser push
                </label>
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-[#1ED760] px-5 py-2 text-xs font-bold text-[#06130d] hover:bg-[#22e568] disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Create Subscription'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
