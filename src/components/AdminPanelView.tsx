import { useEffect, useState, type FormEvent } from 'react';
import { Pause, Play, Plus, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { api, ApiError, formatEnumLabel, formatLocalTime, formatRelativeTime } from '../lib/api';
import type { AdminStats, AtsProvider, Company, User } from '../shared/types';

interface AdminPanelViewProps {
  user: User;
  onUserUpdated: (user: User) => void;
  onDataChanged: () => void;
}

export function AdminPanelView({ user, onUserUpdated, onDataChanged }: AdminPanelViewProps) {
  const [adminStatus, setAdminStatus] = useState<{
    isAdmin: boolean;
    hasAnyAdmin: boolean;
    requiresPasscode: boolean;
    canBootstrapFirstAdmin: boolean;
  } | null>(null);
  const [passcode, setPasscode] = useState('');
  const [claimError, setClaimError] = useState<string | null>(null);
  const [claiming, setClaiming] = useState(false);

  const [stats, setStats] = useState<AdminStats | null>(null);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [auditLogs, setAuditLogs] = useState<
    Array<{ id: number; action: string; target_type: string; target_id: string | null; created_at: string; actor_email: string | null }>
  >([]);
  const [categories, setCategories] = useState<Array<{ id: number; name: string; description: string; job_count: number }>>([]);
  const [crawlingSourceId, setCrawlingSourceId] = useState<number | null>(null);
  const [crawlingAll, setCrawlingAll] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Add company modal
  const [showCompanyModal, setShowCompanyModal] = useState(false);
  const [companyForm, setCompanyForm] = useState({
    name: '',
    website: 'https://',
    careerPageUrl: 'https://',
    atsProvider: 'greenhouse' as AtsProvider,
    atsIdentifier: '',
    sourceUrl: '',
    monitoringFrequencyMinutes: 15,
    isActive: true,
  });

  // Add category form
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryDesc, setNewCategoryDesc] = useState('');

  const loadAdminData = async () => {
    try {
      const [s, c, l, cats] = await Promise.all([
        api.getAdminStats(),
        api.getAdminCompanies(),
        api.getAuditLogs(),
        api.getCategories(),
      ]);
      setStats(s);
      setCompanies(c.companies);
      setAuditLogs(l.logs);
      setCategories(cats.categories);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load admin console data.');
    }
  };

  useEffect(() => {
    api.getAdminStatus().then((st) => {
      setAdminStatus(st);
      if (st.isAdmin) {
        loadAdminData();
      }
    });
  }, [user.isAdmin]);

  const handleClaimAdmin = async (e: FormEvent) => {
    e.preventDefault();
    setClaimError(null);
    setClaiming(true);
    try {
      const res = await api.claimAdmin(passcode);
      onUserUpdated(res.user);
      setPasscode('');
      await loadAdminData();
    } catch (err) {
      setClaimError(err instanceof ApiError ? err.message : 'Unable to unlock admin access.');
    } finally {
      setClaiming(false);
    }
  };

  const handleTriggerCrawl = async (company: Company) => {
    setCrawlingSourceId(company.sourceId);
    setError(null);
    setFeedback(null);
    try {
      const res = await api.triggerSourceCrawl(company.sourceId);
      if (res.result.status === 'completed') {
        setFeedback(
          `Scanned ${company.name} (${formatEnumLabel(company.atsProvider)}): fetched ${res.result.jobsFetched}, ${res.result.jobsNew} new, ${res.result.jobsUpdated} updated, ${res.result.jobsClosed} closed. Saved persistently (${res.result.persistedJobCount ?? res.result.jobsFetched} active jobs stored).`,
        );
      } else {
        setError(`Scan for ${company.name} failed: ${res.result.errorMessage ?? 'Unknown error'}`);
      }
      await loadAdminData();
      onDataChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to trigger crawl.');
    } finally {
      setCrawlingSourceId(null);
    }
  };

  const handleRunAll = async () => {
    setCrawlingAll(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await api.triggerAllCrawls();
      const totalNew = res.results.reduce((acc, r) => acc + r.jobsNew, 0);
      const totalUpdated = res.results.reduce((acc, r) => acc + (r.jobsUpdated ?? 0), 0);
      const totalFetched = res.results.reduce((acc, r) => acc + r.jobsFetched, 0);
      setFeedback(
        `Scanned ${res.results.length} active sources: ${totalFetched} fetched, ${totalNew} new, ${totalUpdated} updated. All refreshed jobs saved persistently.`,
      );
      await loadAdminData();
      onDataChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to run batch crawl.');
    } finally {
      setCrawlingAll(false);
    }
  };

  const handleToggleSource = async (company: Company) => {
    await api.toggleSourceStatus(company.sourceId, !company.sourceActive);
    await loadAdminData();
  };

  const handleCreateCompany = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.createAdminCompany({
        ...companyForm,
        sourceUrl: companyForm.sourceUrl.trim() || undefined,
      });
      setShowCompanyModal(false);
      setCompanyForm({
        name: '',
        website: 'https://',
        careerPageUrl: 'https://',
        atsProvider: 'greenhouse',
        atsIdentifier: '',
        sourceUrl: '',
        monitoringFrequencyMinutes: 15,
        isActive: true,
      });
      setFeedback('Company and ATS source added to registry.');
      await loadAdminData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to add company.');
    }
  };

  const handleAddCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (!newCategoryName.trim()) return;
    try {
      await api.createCategory(newCategoryName.trim(), newCategoryDesc.trim());
      setNewCategoryName('');
      setNewCategoryDesc('');
      setFeedback('Added new job category.');
      await loadAdminData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to add category.');
    }
  };

  if (!user.isAdmin) {
    return (
      <div className="max-w-lg mx-auto py-8">
        <div className="rounded-2xl border border-slate-800 bg-[#0e1720] p-7">
          <div className="flex items-center gap-2.5 text-emerald-400 mb-3">
            <ShieldCheck className="h-5 w-5" />
            <span className="text-xs font-semibold">Protected Admin Console</span>
          </div>
          <h1 className="font-display text-xl font-bold text-white">
            {adminStatus?.canBootstrapFirstAdmin
              ? 'First-Run Administrator Setup'
              : 'Verify Administrator Passcode'}
          </h1>
          <p className="mt-2 text-sm text-slate-400 leading-relaxed">
            {adminStatus?.canBootstrapFirstAdmin
              ? 'No administrator has been claimed yet. Choose a strong passcode (8+ characters) to bootstrap admin access on this server.'
              : 'Enter your server administrator passcode to unlock company ATS configuration and crawler controls.'}
          </p>

          {claimError && (
            <div role="alert" className="mt-4 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
              {claimError}
            </div>
          )}

          <form onSubmit={handleClaimAdmin} className="mt-5 space-y-4">
            <div>
              <label htmlFor="admin-passcode" className="block text-xs font-medium text-slate-300 mb-1.5">
                {adminStatus?.canBootstrapFirstAdmin ? 'Set administrator passcode' : 'Administrator passcode'}
              </label>
              <input
                id="admin-passcode"
                type="password"
                required
                minLength={8}
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Minimum 8 characters"
                className="w-full rounded-lg border border-slate-700 bg-[#091117] px-3.5 py-2.5 text-sm text-white focus:border-emerald-400 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={claiming}
              className="w-full rounded-lg bg-[#1ED760] py-2.5 text-sm font-bold text-[#06130d] hover:bg-[#22e568] disabled:opacity-50 cursor-pointer"
            >
              {claiming
                ? 'Verifying...'
                : adminStatus?.canBootstrapFirstAdmin
                  ? 'Claim First-Run Admin Access'
                  : 'Unlock Admin Panel'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-white">Admin Console</h1>
          <p className="mt-1 text-sm text-slate-400">
            Company ATS registry, crawler health, manual ingestion triggers, and audit logs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleRunAll}
            disabled={crawlingAll}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${crawlingAll ? 'animate-spin' : ''}`} />
            {crawlingAll ? 'Scanning All...' : 'Scan All Active Sources'}
          </button>
          <button
            type="button"
            onClick={() => setShowCompanyModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1ED760] px-4 py-2 text-xs font-bold text-[#06130d] hover:bg-[#22e568] cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Company Source
          </button>
        </div>
      </div>

      {feedback && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          {feedback}
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {/* Platform KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        {[
          { label: 'Users', value: stats?.totalUsers ?? 0, accent: 'text-white' },
          { label: 'Active Subs', value: stats?.activeSubscriptions ?? 0, accent: 'text-violet-400' },
          { label: 'Companies', value: stats?.totalCompanies ?? 0, accent: 'text-slate-200' },
          { label: 'Active Jobs', value: stats?.totalDiscoveredJobs ?? 0, accent: 'text-emerald-400' },
          { label: 'Discovered Today', value: stats?.jobsDiscoveredToday ?? 0, accent: 'text-blue-400' },
          { label: 'Alerts Delivered', value: stats?.notificationsSentTotal ?? 0, accent: 'text-amber-400' },
        ].map((m) => (
          <div key={m.label} className="rounded-xl border border-slate-800 bg-[#0e1720] p-4">
            <p className="text-xs text-slate-400">{m.label}</p>
            <p className={`mt-1.5 font-mono text-xl font-bold tabular-nums ${m.accent}`}>
              {m.value.toLocaleString()}
            </p>
          </div>
        ))}
      </div>

      {/* Company ATS Registry & Manual Crawl Triggers */}
      <div className="rounded-xl border border-slate-800 bg-[#0e1720] overflow-x-auto">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <h2 className="font-display text-sm font-semibold text-white">Company Registry & ATS Adapters</h2>
          <span className="font-mono text-xs text-slate-400 tabular-nums">
            Healthy: {stats?.healthySources ?? 0} · Degraded: {stats?.degradedSources ?? 0} · Error: {stats?.errorSources ?? 0}
          </span>
        </div>
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="py-3 px-5 font-medium">Company</th>
              <th className="py-3 px-4 font-medium">Adapter & Board ID</th>
              <th className="py-3 px-4 font-medium">Health</th>
              <th className="py-3 px-4 text-right font-medium">Active Jobs</th>
              <th className="py-3 px-4 text-right font-medium">Last Scan</th>
              <th className="py-3 px-5 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {companies.map((c) => (
              <tr key={c.id} className="hover:bg-slate-800/30">
                <td className="py-3 px-5 font-medium text-white">{c.name}</td>
                <td className="py-3 px-4 font-mono text-slate-300">
                  {c.atsProvider} / {c.atsIdentifier}
                </td>
                <td className="py-3 px-4">
                  <span
                    className={
                      !c.sourceActive
                        ? 'text-slate-500'
                        : c.scanHealth === 'healthy'
                          ? 'text-emerald-400'
                          : c.scanHealth === 'error'
                            ? 'text-rose-400'
                            : 'text-amber-400'
                    }
                  >
                    {c.sourceActive ? formatEnumLabel(c.scanHealth) : 'Paused'}
                  </span>
                </td>
                <td className="py-3 px-4 text-right font-mono text-slate-200 tabular-nums">{c.activeJobCount}</td>
                <td className="py-3 px-4 text-right font-mono text-slate-400 tabular-nums">
                  {c.lastSuccessfulScanAt ? formatRelativeTime(c.lastSuccessfulScanAt) : 'Pending'}
                </td>
                <td className="py-3 px-5 text-right">
                  <div className="inline-flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleToggleSource(c)}
                      className="inline-flex items-center gap-1 rounded border border-slate-700 px-2.5 py-1 text-slate-300 hover:bg-slate-800 cursor-pointer"
                    >
                      {c.sourceActive ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                      {c.sourceActive ? 'Pause' : 'Resume'}
                    </button>
                    <button
                      type="button"
                      disabled={crawlingSourceId === c.sourceId}
                      onClick={() => handleTriggerCrawl(c)}
                      className="inline-flex items-center gap-1 rounded bg-blue-500/20 border border-blue-500/40 px-2.5 py-1 font-medium text-blue-200 hover:bg-blue-500/30 disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw className={`h-3 w-3 ${crawlingSourceId === c.sourceId ? 'animate-spin' : ''}`} />
                      {crawlingSourceId === c.sourceId ? 'Scanning...' : 'Scan Now'}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Crawl Runs + Categories & Audit Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#0e1720] p-5">
          <h2 className="font-display text-sm font-semibold text-white mb-3">Recent Crawl Runs</h2>
          {!stats || stats.recentRuns.length === 0 ? (
            <p className="text-xs text-slate-500">No crawl runs recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="py-2 pr-3">Company</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3 text-right">Fetched / New / Upd</th>
                    <th className="py-2 text-right">Duration</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                  {stats.recentRuns.slice(0, 10).map((r) => (
                    <tr key={r.id}>
                      <td className="py-2 pr-3 font-sans text-slate-200">{r.companyName}</td>
                      <td className={`py-2 pr-3 ${r.status === 'completed' ? 'text-emerald-400' : r.status === 'failed' ? 'text-rose-400' : 'text-amber-400'}`}>
                        {r.status}
                      </td>
                      <td className="py-2 pr-3 text-right text-slate-300">
                        {r.jobsFetched} / +{r.jobsNew} / ~{r.jobsUpdated}
                      </td>
                      <td className="py-2 text-right text-slate-400">
                        {r.durationMs !== null ? `${r.durationMs}ms` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {stats && stats.recentErrors.length > 0 && (
            <div className="mt-5 pt-4 border-t border-slate-800">
              <h3 className="text-xs font-semibold text-rose-300 mb-2">Recent Crawl Errors</h3>
              <div className="space-y-1.5 text-xs">
                {stats.recentErrors.slice(0, 5).map((e) => (
                  <p key={e.id} className="text-slate-400">
                    <span className="text-slate-200 font-medium">{e.companyName}</span>: {e.message}
                  </p>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 space-y-6">
          <div className="rounded-xl border border-slate-800 bg-[#0e1720] p-5">
            <h2 className="font-display text-sm font-semibold text-white mb-3">Job Categories ({categories.length})</h2>
            <form onSubmit={handleAddCategory} className="flex gap-2 mb-3">
              <input
                type="text"
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="New role category"
                className="flex-1 rounded-lg border border-slate-700 bg-[#091117] px-3 py-1.5 text-xs text-white"
              />
              <button
                type="submit"
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
              >
                Add
              </button>
            </form>
            <div className="max-h-40 overflow-y-auto divide-y divide-slate-800/60 text-xs">
              {categories.map((cat) => (
                <div key={cat.id} className="py-1.5 flex items-center justify-between">
                  <span className="text-slate-300">{cat.name}</span>
                  <span className="font-mono text-slate-500 tabular-nums">{cat.job_count}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#0e1720] p-5">
            <h2 className="font-display text-sm font-semibold text-white mb-3">Audit Logs</h2>
            <div className="max-h-44 overflow-y-auto divide-y divide-slate-800/60 text-xs">
              {auditLogs.slice(0, 10).map((log) => (
                <div key={log.id} className="py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-300 truncate">{log.action}</span>
                  <span className="font-mono text-[11px] text-slate-500 shrink-0 tabular-nums">
                    {formatLocalTime(log.created_at)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Add Company Modal */}
      {showCompanyModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Add company source"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-[#0d1720] p-6">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <h2 className="font-display text-lg font-bold text-white">Add Monitored Company</h2>
              <button
                type="button"
                onClick={() => setShowCompanyModal(false)}
                aria-label="Close modal"
                className="rounded-lg border border-slate-700 p-1.5 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreateCompany} className="mt-5 space-y-4">
              <div>
                <label htmlFor="comp-name" className="block text-xs text-slate-300 mb-1">Company name *</label>
                <input
                  id="comp-name"
                  type="text"
                  required
                  value={companyForm.name}
                  onChange={(e) => setCompanyForm({ ...companyForm, name: e.target.value })}
                  placeholder="Airbnb"
                  className="w-full rounded-lg border border-slate-700 bg-[#091117] px-3 py-2 text-sm text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="comp-ats" className="block text-xs text-slate-300 mb-1">ATS Provider</label>
                  <select
                    id="comp-ats"
                    value={companyForm.atsProvider}
                    onChange={(e) => setCompanyForm({ ...companyForm, atsProvider: e.target.value as AtsProvider })}
                    className="w-full rounded-lg border border-slate-700 bg-[#091117] px-3 py-2 text-xs text-white"
                  >
                    <option value="greenhouse">Greenhouse</option>
                    <option value="lever">Lever</option>
                    <option value="ashby">Ashby</option>
                    <option value="workday">Workday</option>
                    <option value="custom">Custom JSON</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="comp-id" className="block text-xs text-slate-300 mb-1">ATS Board Identifier *</label>
                  <input
                    id="comp-id"
                    type="text"
                    required
                    value={companyForm.atsIdentifier}
                    onChange={(e) => setCompanyForm({ ...companyForm, atsIdentifier: e.target.value })}
                    placeholder="airbnb"
                    className="w-full rounded-lg border border-slate-700 bg-[#091117] px-3 py-2 text-xs text-white font-mono"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="comp-web" className="block text-xs text-slate-300 mb-1">Website URL *</label>
                <input
                  id="comp-web"
                  type="url"
                  required
                  value={companyForm.website}
                  onChange={(e) => setCompanyForm({ ...companyForm, website: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-[#091117] px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label htmlFor="comp-careers" className="block text-xs text-slate-300 mb-1">Career page URL *</label>
                <input
                  id="comp-careers"
                  type="url"
                  required
                  value={companyForm.careerPageUrl}
                  onChange={(e) => setCompanyForm({ ...companyForm, careerPageUrl: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-[#091117] px-3 py-2 text-xs text-white"
                />
              </div>
              {(companyForm.atsProvider === 'workday' || companyForm.atsProvider === 'custom') && (
                <div>
                  <label htmlFor="comp-srcurl" className="block text-xs text-slate-300 mb-1">Endpoint URL *</label>
                  <input
                    id="comp-srcurl"
                    type="url"
                    required
                    value={companyForm.sourceUrl}
                    onChange={(e) => setCompanyForm({ ...companyForm, sourceUrl: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-[#091117] px-3 py-2 text-xs text-white"
                  />
                </div>
              )}
              <div className="flex justify-end gap-3 pt-4 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowCompanyModal(false)}
                  className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#1ED760] px-5 py-2 text-xs font-bold text-[#06130d] hover:bg-[#22e568] cursor-pointer"
                >
                  Add Company
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
