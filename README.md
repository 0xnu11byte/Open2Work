# Open2Work.ai

**Discover opportunities before everyone else.**

Open2Work.ai is a full-stack near-real-time job discovery, ATS monitoring, classification, and notification SaaS platform.

## Architecture

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Lucide icons, Framer Motion (`motion`), Recharts
- **Backend**: Express REST API (`/api/v1/*`) with Zod validation, rate limiting, RBAC, and Vite integration (`server.ts`)
- **Database**: Persistent SQLite (`better-sqlite3` in WAL mode at `data/open2work.db`) with 18+ normalized relational tables (`users`, `user_profiles`, `subscriptions`, `companies`, `job_sources`, `jobs`, `job_versions`, `job_categories`, `job_category_mappings`, `job_skills`, `user_saved_jobs`, `user_job_matches`, `notifications`, `notification_preferences`, `notification_deliveries`, `crawl_runs`, `crawl_errors`, `admin_users`, `audit_logs`, `refresh_tokens`)
- **ATS Discovery Engine**: Modular `JobSourceAdapter` implementations for **Greenhouse**, **Lever**, **Ashby**, **Workday**, and custom JSON endpoints with SSRF protection, exponential backoff, content-hash change detection, multi-scan closure grace periods, and background scheduling
- **Hybrid Classifier & Matcher**: Layer 1 deterministic role/experience/skill classification + optional Layer 2 Gemini (`@google/genai`) classification fallback, plus weighted subscription scoring with strict keyword & company exclusions
- **Notifications**: Deduplicated event dispatcher supporting In-App, Email (Resend or local outbox), and Browser Push

## Local Development

```bash
npm install
npm run dev
```

Visit `http://localhost:3000`.

## Running Tests

```bash
npm test
npm run lint
npm run build
```

## Docker Deployment

```bash
cp .env.example .env
docker compose up --build -d
```

## Optional Environment Configuration

See `.env.example` for optional secrets:
- `ADMIN_PASSCODE` — Server-side administrator passcode (if unset, use the first-run Admin Setup form in the Admin Panel)
- `GEMINI_API_KEY` — Optional for Layer 2 AI-assisted job classification
- `EMAIL_PROVIDER=resend` + `RESEND_API_KEY` — Optional for live email alert delivery (defaults to local outbox logging)
- `GOOGLE_OAUTH_CLIENT_ID` — Optional for Google Sign-In
