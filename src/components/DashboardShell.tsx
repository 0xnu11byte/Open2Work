import { useState } from 'react';
import {
  Bell,
  Bookmark,
  Building2,
  Compass,
  LayoutDashboard,
  LogOut,
  Menu,
  Radar,
  Settings,
  Shield,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import type { JobRecord, User } from '../shared/types';
import { AdminPanelView } from './AdminPanelView';
import { BrandMark } from './BrandMark';
import { DiscoverJobsView } from './DiscoverJobsView';
import { JobDetailDrawer } from './JobCard';
import { OverviewView } from './OverviewView';
import {
  CompaniesView,
  NotificationsView,
  SavedJobsView,
  SettingsView,
} from './SavedAndNotificationsView';
import { SubscriptionsView } from './SubscriptionsView';

interface DashboardShellProps {
  user: User;
  onUserUpdated: (user: User) => void;
  onLogout: () => void;
  onBackToLanding: () => void;
}

const NAV_ITEMS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'jobs', label: 'Discover Jobs', icon: Compass },
  { id: 'subscriptions', label: 'My Subscriptions', icon: Radar },
  { id: 'saved', label: 'Saved Jobs', icon: Bookmark },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'companies', label: 'Companies', icon: Building2 },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'admin', label: 'Admin Panel', icon: Shield },
] as const;

export function DashboardShell({
  user,
  onUserUpdated,
  onLogout,
  onBackToLanding,
}: DashboardShellProps) {
  const [activeTab, setActiveTab] = useState<string>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [inspectedJob, setInspectedJob] = useState<JobRecord | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const bumpRefresh = () => setRefreshTick((t) => t + 1);

  const handleToggleSave = async (job: JobRecord) => {
    if (job.isSaved) {
      await api.unsaveJob(job.id);
    } else {
      await api.saveJob(job.id);
    }
    if (inspectedJob && inspectedJob.id === job.id) {
      setInspectedJob({ ...inspectedJob, isSaved: !job.isSaved });
    }
    bumpRefresh();
  };

  const handleInspectJob = async (job: JobRecord) => {
    setInspectedJob(job);
    try {
      const detail = await api.getJobDetail(job.id);
      setInspectedJob(detail.job);
    } catch {
      // Keep list-level job visible if detail fetch fails
    }
  };

  const activeNavMeta = NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0];

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full">
      <div className="px-5 py-5 border-b border-slate-800/80 flex items-center justify-between">
        <button
          type="button"
          onClick={onBackToLanding}
          className="cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded-md"
        >
          <BrandMark size="sm" />
        </button>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          aria-label="Close sidebar"
          className="lg:hidden rounded-lg p-1.5 text-slate-400 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Dashboard navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                setMobileNavOpen(false);
              }}
              className={`w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                isActive
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/50'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-800/80 space-y-3">
        <div className="px-2">
          <p className="text-sm font-medium text-white truncate">{user.fullName || user.email}</p>
          <p className="text-xs text-slate-400 truncate">{user.email}</p>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center justify-center gap-2 rounded-lg border border-slate-800 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer"
        >
          <LogOut className="h-3.5 w-3.5" />
          Sign Out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#081016] text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 border-r border-slate-800/80 bg-[#0b131b] sticky top-0 h-screen">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 bg-[#0b131b] border-r border-slate-800 h-full">{renderSidebarContent()}</div>
          <button
            type="button"
            aria-label="Close navigation overlay"
            onClick={() => setMobileNavOpen(false)}
            className="flex-1 bg-black/60"
          />
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#081016]/90 backdrop-blur-md px-6 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden rounded-lg border border-slate-800 p-2 text-slate-300 hover:text-white"
            >
              <Menu className="h-4 w-4" />
            </button>
            <p className="text-sm text-slate-400 truncate">
              Open2Work <span className="text-slate-600 mx-1">/</span>{' '}
              <span className="font-medium text-white">{activeNavMeta.label}</span>
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden sm:inline text-xs text-slate-400">
              {user.isAdmin ? 'Administrator' : 'Candidate Workspace'}
            </span>
          </div>
        </header>

        <main className="flex-1 mx-auto w-full max-w-6xl px-6 py-8">
          {activeTab === 'overview' && (
            <OverviewView
              onNavigateTab={setActiveTab}
              onInspectJob={handleInspectJob}
              onToggleSave={handleToggleSave}
              refreshTick={refreshTick}
            />
          )}
          {activeTab === 'jobs' && (
            <DiscoverJobsView
              onInspectJob={handleInspectJob}
              onToggleSave={handleToggleSave}
              refreshTick={refreshTick}
            />
          )}
          {activeTab === 'subscriptions' && <SubscriptionsView onMutated={bumpRefresh} />}
          {activeTab === 'saved' && (
            <SavedJobsView
              onInspectJob={handleInspectJob}
              onToggleSave={handleToggleSave}
              refreshTick={refreshTick}
            />
          )}
          {activeTab === 'notifications' && <NotificationsView onMutated={bumpRefresh} />}
          {activeTab === 'companies' && <CompaniesView />}
          {activeTab === 'settings' && (
            <SettingsView
              user={user}
              onUserUpdated={onUserUpdated}
              onOpenAdmin={() => setActiveTab('admin')}
            />
          )}
          {activeTab === 'admin' && (
            <AdminPanelView
              user={user}
              onUserUpdated={onUserUpdated}
              onDataChanged={bumpRefresh}
            />
          )}
        </main>
      </div>

      <JobDetailDrawer
        job={inspectedJob}
        onClose={() => setInspectedJob(null)}
        onToggleSave={handleToggleSave}
        onUpdatedJob={async (jobId) => {
          const detail = await api.getJobDetail(jobId);
          setInspectedJob(detail.job);
          bumpRefresh();
        }}
      />
    </div>
  );
}
