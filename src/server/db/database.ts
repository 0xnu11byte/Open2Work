import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_JOB_CATEGORIES = [
  { slug: 'sde-1', name: 'SDE I', description: 'Entry-level software development engineering roles' },
  { slug: 'sde-2', name: 'SDE II', description: 'Mid-level software development engineering roles' },
  { slug: 'backend-engineer', name: 'Backend Engineer', description: 'API, distributed systems, and server-side engineering' },
  { slug: 'frontend-engineer', name: 'Frontend Engineer', description: 'Web UI, browser architecture, and client engineering' },
  { slug: 'full-stack-developer', name: 'Full Stack Developer', description: 'End-to-end web application engineering' },
  { slug: 'devops-engineer', name: 'DevOps Engineer', description: 'CI/CD, automation, infrastructure, and SRE roles' },
  { slug: 'cloud-engineer', name: 'Cloud Engineer', description: 'Cloud infrastructure, platform, and Kubernetes engineering' },
  { slug: 'security-engineer', name: 'Security Engineer', description: 'Infrastructure, detection, and product security roles' },
  { slug: 'application-security-engineer', name: 'Application Security Engineer', description: 'AppSec, secure code review, and vulnerability management' },
  { slug: 'penetration-tester', name: 'Penetration Tester', description: 'Offensive security, red teaming, and pentesting' },
  { slug: 'malware-analyst', name: 'Malware Analyst', description: 'Reverse engineering and threat intelligence analysis' },
  { slug: 'research-engineer', name: 'Research Engineer', description: 'Applied AI, systems, and scientific research engineering' },
  { slug: 'machine-learning-engineer', name: 'Machine Learning Engineer', description: 'ML systems, training infrastructure, and model deployment' },
  { slug: 'data-scientist', name: 'Data Scientist', description: 'Statistical modeling, experimentation, and analytics' },
  { slug: 'data-engineer', name: 'Data Engineer', description: 'Data pipelines, warehousing, and streaming platforms' },
  { slug: 'product-manager', name: 'Product Manager', description: 'Technical and platform product management' },
  { slug: 'qa-engineer', name: 'QA Engineer', description: 'Quality assurance, SDET, and test automation engineering' },
] as const;

export const SEED_COMPANIES = [
  {
    name: 'Stripe',
    slug: 'stripe',
    website: 'https://stripe.com',
    careerPageUrl: 'https://stripe.com/jobs',
    atsProvider: 'greenhouse',
    atsIdentifier: 'stripe',
    sourceUrl: 'https://boards-api.greenhouse.io/v1/boards/stripe/jobs?content=true',
    monitoringFrequencyMinutes: 15,
  },
  {
    name: 'Cloudflare',
    slug: 'cloudflare',
    website: 'https://www.cloudflare.com',
    careerPageUrl: 'https://www.cloudflare.com/careers/',
    atsProvider: 'greenhouse',
    atsIdentifier: 'cloudflare',
    sourceUrl: 'https://boards-api.greenhouse.io/v1/boards/cloudflare/jobs?content=true',
    monitoringFrequencyMinutes: 15,
  },
  {
    name: 'Discord',
    slug: 'discord',
    website: 'https://discord.com',
    careerPageUrl: 'https://discord.com/careers',
    atsProvider: 'greenhouse',
    atsIdentifier: 'discord',
    sourceUrl: 'https://boards-api.greenhouse.io/v1/boards/discord/jobs?content=true',
    monitoringFrequencyMinutes: 20,
  },
  {
    name: 'Vercel',
    slug: 'vercel',
    website: 'https://vercel.com',
    careerPageUrl: 'https://vercel.com/careers',
    atsProvider: 'greenhouse',
    atsIdentifier: 'vercel',
    sourceUrl: 'https://boards-api.greenhouse.io/v1/boards/vercel/jobs?content=true',
    monitoringFrequencyMinutes: 15,
  },
  {
    name: 'Linear',
    slug: 'linear',
    website: 'https://linear.app',
    careerPageUrl: 'https://linear.app/careers',
    atsProvider: 'ashby',
    atsIdentifier: 'linear',
    sourceUrl: 'https://api.ashbyhq.com/posting-api/job-board/linear',
    monitoringFrequencyMinutes: 20,
  },
  {
    name: 'Ramp',
    slug: 'ramp',
    website: 'https://ramp.com',
    careerPageUrl: 'https://ramp.com/careers',
    atsProvider: 'ashby',
    atsIdentifier: 'ramp',
    sourceUrl: 'https://api.ashbyhq.com/posting-api/job-board/ramp',
    monitoringFrequencyMinutes: 20,
  },
  {
    name: 'Notion',
    slug: 'notion',
    website: 'https://www.notion.so',
    careerPageUrl: 'https://www.notion.so/careers',
    atsProvider: 'ashby',
    atsIdentifier: 'notion',
    sourceUrl: 'https://api.ashbyhq.com/posting-api/job-board/notion',
    monitoringFrequencyMinutes: 20,
  },
  {
    name: 'Palantir',
    slug: 'palantir',
    website: 'https://www.palantir.com',
    careerPageUrl: 'https://www.palantir.com/careers/',
    atsProvider: 'lever',
    atsIdentifier: 'palantir',
    sourceUrl: 'https://api.lever.co/v0/postings/palantir?mode=json',
    monitoringFrequencyMinutes: 20,
  },
] as const;

let dbInstance: Database.Database | null = null;

export function createDatabase(dbPath?: string): Database.Database {
  const targetPath = dbPath ?? path.resolve(process.cwd(), 'data', 'open2work.db');
  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }
  const db = new Database(targetPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  runMigrations(db);
  seedDefaults(db);
  return db;
}

export function getDb(): Database.Database {
  if (!dbInstance) {
    dbInstance = createDatabase();
  }
  return dbInstance;
}

export function runMigrations(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL DEFAULT '',
      email_verified INTEGER NOT NULL DEFAULT 0,
      email_verification_token_hash TEXT,
      password_reset_token_hash TEXT,
      password_reset_expires_at TEXT,
      onboarding_completed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS admin_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'admin',
      granted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS app_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS refresh_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS user_profiles (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      preferred_titles_json TEXT NOT NULL DEFAULT '[]',
      experience_level TEXT NOT NULL DEFAULT '',
      preferred_locations_json TEXT NOT NULL DEFAULT '[]',
      workplace_preference TEXT NOT NULL DEFAULT 'any',
      preferred_companies_json TEXT NOT NULL DEFAULT '[]',
      skills_json TEXT NOT NULL DEFAULT '[]',
      employment_type TEXT NOT NULL DEFAULT 'any',
      notification_frequency TEXT NOT NULL DEFAULT 'instant',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role_title TEXT NOT NULL,
      alt_title_keywords_json TEXT NOT NULL DEFAULT '[]',
      include_keywords_json TEXT NOT NULL DEFAULT '[]',
      exclude_keywords_json TEXT NOT NULL DEFAULT '[]',
      preferred_locations_json TEXT NOT NULL DEFAULT '[]',
      workplace_preference TEXT NOT NULL DEFAULT 'any',
      experience_level TEXT NOT NULL DEFAULT 'any',
      preferred_companies_json TEXT NOT NULL DEFAULT '[]',
      excluded_companies_json TEXT NOT NULL DEFAULT '[]',
      employment_type TEXT NOT NULL DEFAULT 'any',
      min_match_score INTEGER NOT NULL DEFAULT 50,
      notify_in_app INTEGER NOT NULL DEFAULT 1,
      notify_email INTEGER NOT NULL DEFAULT 1,
      notify_browser_push INTEGER NOT NULL DEFAULT 0,
      notify_frequency TEXT NOT NULL DEFAULT 'instant',
      notify_scope TEXT NOT NULL DEFAULT 'new_and_updated',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      website TEXT NOT NULL,
      career_page_url TEXT NOT NULL,
      ats_provider TEXT NOT NULL,
      ats_identifier TEXT NOT NULL,
      adapter_type TEXT NOT NULL,
      monitoring_frequency_minutes INTEGER NOT NULL DEFAULT 15,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS job_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL UNIQUE REFERENCES companies(id) ON DELETE CASCADE,
      ats_provider TEXT NOT NULL,
      ats_identifier TEXT NOT NULL,
      source_url TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      scan_health TEXT NOT NULL DEFAULT 'pending',
      consecutive_failures INTEGER NOT NULL DEFAULT 0,
      last_successful_scan_at TEXT,
      last_discovered_job_at TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_id INTEGER NOT NULL REFERENCES job_sources(id) ON DELETE CASCADE,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      external_job_id TEXT NOT NULL,
      title TEXT NOT NULL,
      normalized_title TEXT NOT NULL,
      location TEXT NOT NULL DEFAULT 'Unspecified',
      normalized_location TEXT NOT NULL DEFAULT 'unspecified',
      department TEXT NOT NULL DEFAULT '',
      employment_type TEXT NOT NULL DEFAULT 'unspecified',
      workplace_type TEXT NOT NULL DEFAULT 'unspecified',
      description TEXT NOT NULL DEFAULT '',
      requirements TEXT NOT NULL DEFAULT '',
      salary_min INTEGER,
      salary_max INTEGER,
      currency TEXT,
      experience_level TEXT NOT NULL DEFAULT 'unspecified',
      application_url TEXT NOT NULL,
      canonical_application_url TEXT NOT NULL,
      source_url TEXT NOT NULL,
      posted_at TEXT,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      last_modified_at TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      missed_scans_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      UNIQUE(source_id, external_job_id)
    );

    CREATE TABLE IF NOT EXISTS job_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      version_number INTEGER NOT NULL,
      content_hash TEXT NOT NULL,
      change_summary TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      UNIQUE(job_id, version_number)
    );

    CREATE TABLE IF NOT EXISTS job_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS job_category_mappings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      category_id INTEGER NOT NULL REFERENCES job_categories(id) ON DELETE CASCADE,
      confidence REAL NOT NULL DEFAULT 1.0,
      classifier_layer TEXT NOT NULL DEFAULT 'deterministic',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      UNIQUE(job_id, category_id)
    );

    CREATE TABLE IF NOT EXISTS job_skills (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      skill TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      UNIQUE(job_id, skill)
    );

    CREATE TABLE IF NOT EXISTS user_saved_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      UNIQUE(user_id, job_id)
    );

    CREATE TABLE IF NOT EXISTS user_job_matches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subscription_id INTEGER NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
      job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      job_version_id INTEGER REFERENCES job_versions(id) ON DELETE SET NULL,
      match_score INTEGER NOT NULL,
      match_reasons_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      UNIQUE(user_id, subscription_id, job_id)
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      job_id INTEGER REFERENCES jobs(id) ON DELETE CASCADE,
      job_version_id INTEGER REFERENCES job_versions(id) ON DELETE SET NULL,
      subscription_id INTEGER REFERENCES subscriptions(id) ON DELETE SET NULL,
      event_type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      match_score INTEGER,
      dedup_key TEXT NOT NULL UNIQUE,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS notification_preferences (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      in_app_enabled INTEGER NOT NULL DEFAULT 1,
      email_enabled INTEGER NOT NULL DEFAULT 1,
      browser_push_enabled INTEGER NOT NULL DEFAULT 0,
      frequency TEXT NOT NULL DEFAULT 'instant',
      scope TEXT NOT NULL DEFAULT 'new_and_updated',
      repeat_notifications INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS notification_deliveries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      notification_id INTEGER NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
      channel TEXT NOT NULL,
      recipient TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      retry_count INTEGER NOT NULL DEFAULT 0,
      error_message TEXT,
      sent_at TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS crawl_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_id INTEGER NOT NULL REFERENCES job_sources(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'running',
      jobs_fetched INTEGER NOT NULL DEFAULT 0,
      jobs_new INTEGER NOT NULL DEFAULT 0,
      jobs_updated INTEGER NOT NULL DEFAULT 0,
      jobs_closed INTEGER NOT NULL DEFAULT 0,
      duration_ms INTEGER,
      error_message TEXT,
      started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS crawl_errors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_id INTEGER NOT NULL REFERENCES job_sources(id) ON DELETE CASCADE,
      crawl_run_id INTEGER REFERENCES crawl_runs(id) ON DELETE SET NULL,
      error_type TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS candidate_dossier (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      phone TEXT NOT NULL DEFAULT '',
      linkedin_url TEXT NOT NULL DEFAULT '',
      github_url TEXT NOT NULL DEFAULT '',
      portfolio_url TEXT NOT NULL DEFAULT '',
      address_line1 TEXT NOT NULL DEFAULT '',
      address_city TEXT NOT NULL DEFAULT '',
      address_state TEXT NOT NULL DEFAULT '',
      address_postal_code TEXT NOT NULL DEFAULT '',
      address_country TEXT NOT NULL DEFAULT '',
      tenth_school TEXT NOT NULL DEFAULT '',
      tenth_year TEXT NOT NULL DEFAULT '',
      tenth_score_type TEXT NOT NULL DEFAULT '',
      tenth_score TEXT NOT NULL DEFAULT '',
      twelfth_school TEXT NOT NULL DEFAULT '',
      twelfth_year TEXT NOT NULL DEFAULT '',
      twelfth_score_type TEXT NOT NULL DEFAULT '',
      twelfth_score TEXT NOT NULL DEFAULT '',
      degree_name TEXT NOT NULL DEFAULT '',
      degree_major TEXT NOT NULL DEFAULT '',
      degree_institution TEXT NOT NULL DEFAULT '',
      degree_year TEXT NOT NULL DEFAULT '',
      degree_score_type TEXT NOT NULL DEFAULT '',
      degree_score TEXT NOT NULL DEFAULT '',
      years_of_experience TEXT NOT NULL DEFAULT '',
      work_authorized INTEGER,
      requires_sponsorship INTEGER,
      willing_to_relocate INTEGER,
      notice_period TEXT NOT NULL DEFAULT '',
      expected_salary TEXT NOT NULL DEFAULT '',
      current_location TEXT NOT NULL DEFAULT '',
      master_resume_text TEXT NOT NULL DEFAULT '',
      master_resume_updated_at TEXT,
      auto_apply_enabled INTEGER NOT NULL DEFAULT 0,
      auto_apply_min_score INTEGER NOT NULL DEFAULT 75,
      auto_tailor_resume INTEGER NOT NULL DEFAULT 1,
      pause_for_missing_info INTEGER NOT NULL DEFAULT 1,
      submit_mode TEXT NOT NULL DEFAULT 'review_first',
      daily_application_cap INTEGER NOT NULL DEFAULT 10,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS candidate_custom_answers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      normalized_key TEXT NOT NULL,
      question_label TEXT NOT NULL,
      answer_value TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'general',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      UNIQUE(user_id, normalized_key)
    );

    CREATE TABLE IF NOT EXISTS job_applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      subscription_id INTEGER REFERENCES subscriptions(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      trigger_type TEXT NOT NULL DEFAULT 'manual',
      match_score INTEGER,
      tailoring_mode TEXT,
      ats_score INTEGER,
      tailored_resume_text TEXT NOT NULL DEFAULT '',
      tailored_summary TEXT NOT NULL DEFAULT '',
      cover_note TEXT NOT NULL DEFAULT '',
      matched_skills_json TEXT NOT NULL DEFAULT '[]',
      missing_skills_json TEXT NOT NULL DEFAULT '[]',
      changes_applied_json TEXT NOT NULL DEFAULT '[]',
      form_source TEXT NOT NULL DEFAULT 'standard_profile',
      questions_json TEXT NOT NULL DEFAULT '[]',
      missing_questions_json TEXT NOT NULL DEFAULT '[]',
      answers_json TEXT NOT NULL DEFAULT '{}',
      steps_log_json TEXT NOT NULL DEFAULT '[]',
      submission_mode TEXT,
      submission_receipt TEXT,
      error_message TEXT,
      submitted_at TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      UNIQUE(user_id, job_id)
    );

    CREATE TABLE IF NOT EXISTS tailored_resumes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      application_id INTEGER REFERENCES job_applications(id) ON DELETE CASCADE,
      mode TEXT NOT NULL,
      ats_score INTEGER NOT NULL DEFAULT 0,
      tailored_text TEXT NOT NULL,
      cover_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE INDEX IF NOT EXISTS idx_jobs_company_status ON jobs(company_id, status);
    CREATE INDEX IF NOT EXISTS idx_jobs_first_seen ON jobs(first_seen_at DESC);
    CREATE INDEX IF NOT EXISTS idx_jobs_canonical_url ON jobs(canonical_application_url);
    CREATE INDEX IF NOT EXISTS idx_jobs_company_norm_title ON jobs(company_id, normalized_title);
    CREATE INDEX IF NOT EXISTS idx_subscriptions_user_active ON subscriptions(user_id, is_active);
    CREATE INDEX IF NOT EXISTS idx_matches_user_score ON user_job_matches(user_id, match_score DESC);
    CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, is_read, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_crawl_runs_source ON crawl_runs(source_id, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_applications_user_status ON job_applications(user_id, status, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_custom_answers_user ON candidate_custom_answers(user_id);
  `);
}

function seedDefaults(db: Database.Database): void {
  const insertCat = db.prepare(`
    INSERT OR IGNORE INTO job_categories (slug, name, description)
    VALUES (@slug, @name, @description)
  `);
  const insertCompany = db.prepare(`
    INSERT OR IGNORE INTO companies (
      name, slug, website, career_page_url, ats_provider, ats_identifier, adapter_type, monitoring_frequency_minutes, is_active
    ) VALUES (
      @name, @slug, @website, @careerPageUrl, @atsProvider, @atsIdentifier, @atsProvider, @monitoringFrequencyMinutes, 1
    )
  `);
  const selectCompanyId = db.prepare(`SELECT id FROM companies WHERE slug = ?`);
  const insertSource = db.prepare(`
    INSERT OR IGNORE INTO job_sources (
      company_id, ats_provider, ats_identifier, source_url, is_active, scan_health
    ) VALUES (
      @companyId, @atsProvider, @atsIdentifier, @sourceUrl, 1, 'pending'
    )
  `);

  const tx = db.transaction(() => {
    for (const cat of DEFAULT_JOB_CATEGORIES) {
      insertCat.run(cat);
    }
    for (const company of SEED_COMPANIES) {
      insertCompany.run(company);
      const row = selectCompanyId.get(company.slug) as { id: number } | undefined;
      if (row) {
        insertSource.run({
          companyId: row.id,
          atsProvider: company.atsProvider,
          atsIdentifier: company.atsIdentifier,
          sourceUrl: company.sourceUrl,
        });
      }
    }
  });
  tx();
}
