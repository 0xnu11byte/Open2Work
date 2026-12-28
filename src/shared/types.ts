export type AtsProvider = 'greenhouse' | 'lever' | 'ashby' | 'workday' | 'custom';
export type WorkplaceType = 'remote' | 'hybrid' | 'onsite' | 'unspecified';
export type EmploymentType = 'full_time' | 'part_time' | 'contract' | 'internship' | 'unspecified';
export type ExperienceLevel = 'intern' | 'entry' | 'mid' | 'senior' | 'staff' | 'lead' | 'unspecified';
export type JobStatus = 'active' | 'updated' | 'closed';
export type NotificationFrequency = 'instant' | 'digest_30m' | 'daily' | 'weekly';
export type NotificationScope = 'new_only' | 'new_and_updated';
export type CrawlHealth = 'healthy' | 'degraded' | 'error' | 'pending';

export interface User {
  id: number;
  email: string;
  fullName: string;
  emailVerified: boolean;
  isAdmin: boolean;
  onboardingCompleted: boolean;
  createdAt: string;
}

export interface UserProfile {
  userId: number;
  fullName: string;
  preferredTitles: string[];
  experienceLevel: ExperienceLevel | '';
  preferredLocations: string[];
  workplacePreference: WorkplaceType | 'any';
  preferredCompanies: string[];
  skills: string[];
  employmentType: EmploymentType | 'any';
  notificationFrequency: NotificationFrequency;
}

export interface Subscription {
  id: number;
  userId: number;
  roleTitle: string;
  altTitleKeywords: string[];
  includeKeywords: string[];
  excludeKeywords: string[];
  preferredLocations: string[];
  workplacePreference: WorkplaceType | 'any';
  experienceLevel: ExperienceLevel | 'any';
  preferredCompanies: string[];
  excludedCompanies: string[];
  employmentType: EmploymentType | 'any';
  minMatchScore: number;
  notifyChannels: {
    inApp: boolean;
    email: boolean;
    browserPush: boolean;
  };
  notifyFrequency: NotificationFrequency;
  notifyScope: NotificationScope;
  isActive: boolean;
  matchCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface Company {
  id: number;
  name: string;
  slug: string;
  website: string;
  careerPageUrl: string;
  atsProvider: AtsProvider;
  atsIdentifier: string;
  adapterType: string;
  monitoringFrequencyMinutes: number;
  isActive: boolean;
  sourceId: number;
  sourceUrl: string;
  sourceActive: boolean;
  scanHealth: CrawlHealth;
  lastSuccessfulScanAt: string | null;
  lastDiscoveredJobAt: string | null;
  activeJobCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface NormalizedJob {
  externalJobId: string;
  title: string;
  companyId: number;
  companyName: string;
  location: string;
  department: string;
  employmentType: EmploymentType;
  workplaceType: WorkplaceType;
  description: string;
  requirements: string;
  salaryMin: number | null;
  salaryMax: number | null;
  currency: string | null;
  experienceLevel: ExperienceLevel;
  applicationUrl: string;
  sourceUrl: string;
  postedAt: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  lastModifiedAt: string;
  contentHash: string;
  status: JobStatus;
}

export interface JobRecord {
  id: number;
  sourceId: number;
  companyId: number;
  companyName: string;
  companyWebsite: string;
  atsProvider: AtsProvider;
  externalJobId: string;
  title: string;
  location: string;
  department: string;
  employmentType: EmploymentType;
  workplaceType: WorkplaceType;
  description: string;
  requirements: string;
  salaryMin: number | null;
  salaryMax: number | null;
  currency: string | null;
  experienceLevel: ExperienceLevel;
  applicationUrl: string;
  sourceUrl: string;
  postedAt: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  lastModifiedAt: string;
  status: JobStatus;
  categories: string[];
  skills: string[];
  matchScore: number | null;
  matchReasons: string[];
  isSaved: boolean;
  isNew: boolean;
  isUpdated: boolean;
}

export interface NotificationItem {
  id: number;
  userId: number;
  jobId: number | null;
  subscriptionId: number | null;
  eventType: 'new_match' | 'job_updated' | 'job_closed' | 'high_match';
  title: string;
  message: string;
  matchScore: number | null;
  isRead: boolean;
  createdAt: string;
  jobTitle?: string;
  companyName?: string;
  applicationUrl?: string;
}

export interface NotificationPreferences {
  userId: number;
  inAppEnabled: boolean;
  emailEnabled: boolean;
  browserPushEnabled: boolean;
  frequency: NotificationFrequency;
  scope: NotificationScope;
  repeatNotifications: boolean;
}

export interface CrawlRun {
  id: number;
  sourceId: number;
  companyName: string;
  atsProvider: AtsProvider;
  status: 'running' | 'completed' | 'failed';
  jobsFetched: number;
  jobsNew: number;
  jobsUpdated: number;
  jobsClosed: number;
  durationMs: number | null;
  errorMessage: string | null;
  startedAt: string;
  completedAt: string | null;
}

export interface PublicMetrics {
  trackedCompanies: number;
  activeSources: number;
  discoveredJobs: number;
  jobsDiscoveredToday: number;
  lastSuccessfulScanAt: string | null;
  supportedAdapters: string[];
}

export interface DashboardStats {
  newMatchingJobs: number;
  jobsDiscoveredToday: number;
  activeSubscriptions: number;
  savedJobsCount: number;
  unreadNotifications: number;
  totalActiveJobs: number;
  discoverySeries: Array<{ date: string; discovered: number; matched: number }>;
  categoryBreakdown: Array<{ category: string; count: number }>;
}

export interface AdminStats {
  totalUsers: number;
  activeSubscriptions: number;
  totalCompanies: number;
  activeSources: number;
  totalDiscoveredJobs: number;
  jobsDiscoveredToday: number;
  crawlerRunning: boolean;
  healthySources: number;
  degradedSources: number;
  errorSources: number;
  notificationsSentTotal: number;
  notificationsFailedTotal: number;
  recentRuns: CrawlRun[];
  recentErrors: Array<{
    id: number;
    sourceId: number;
    companyName: string;
    errorType: string;
    message: string;
    createdAt: string;
  }>;
}
