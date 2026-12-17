# `next_level` Phase — Multi-User SaaS, Central ATS Pool, Apify JD Enricher & Chrome Extension Plan

> **Goal:** Upgrade the existing single-user local job-application automation into a **multi-tenant, public-ready AI Job Copilot** (`next_level` phase) while keeping **\$0 extra infrastructure cost** (free MongoDB, BYOK Groq, \$5/mo free Apify credits, \$0 unpacked Chrome Extension) and preserving your core edge: **100% truthful tailored resumes, Gmail recruiter reply tracking, Telegram 1-tap HITL, and 10-Min Interview Cheat Sheets**.

---

## Target End-to-End Architecture

```text
[Public User]
  ├── 1. Onboarding Web UI (/onboarding)
  │     ├── Continue with Google OAuth (per-user refresh_token -> Gmail + Drive)
  │     ├── 1-Click Connect Telegram (t.me/YourBot?start=<code> -> chatId)
  │     ├── Upload Resume PDF -> parsed Master Profile JSON
  │     └── Target Roles, Locations, Daily Cap + Groq API Key (BYOK)
  │
  ├── 2. Shared Backend (Node.js + MongoDB, strictly scoped by userId)
  │     ├── Central ATS Job Pool (Greenhouse, Lever, Ashby, Workday -> shared jobs pool)
  │     ├── Apify LinkedIn Enricher (curious_coder/linkedin-jobs-scraper -> full JD)
  │     ├── Per-User Staggered Orchestrator Queue (Discovery -> Match -> Tailored PDF -> Drive -> Telegram)
  │     └── Gmail Monitoring & Follow-Up Drafts (per-user OAuth2Client)
  │
  ├── 3. Trust-First User Dashboard (/) vs Admin Monitor (/admin)
  │     ├── User UI: Connection Badges, 4-Step Live Progress, Activity Feed, Run Scan Now, Jobs & 10-Min Prep
  │     └── Admin UI: All Users Health Table, LLM Usage, Error Alerts, Workflow Canvas
  │
  └── 4. Chrome Extension (Manifest V3 — extension/)
        └── On Apply Page -> GET /api/extension/prep -> Autofills fields + attaches tailored PDF
```

---

## Phase 1 — Multi-User Database, Encryption & Per-User Orchestrator

### 1.1 Token Encryption Helper
- **New file:** `src/services/crypto.js`
- Uses Node's built-in `crypto` (`AES-256-GCM`) with a single `ENCRYPTION_KEY` in `.env`.
- `encryptSecret(plainText)` and `decryptSecret(cipherText)` so per-user `googleRefreshToken` and `groqApiKey` are never stored in plain text in MongoDB.

### 1.2 `users` Collection & `userId` Data Isolation
- **New file:** `src/db/usersRepo.js`
- Schema for `users`:
  - `userId` (UUID, unique index)
  - `email`, `name`, `role` (`"user" | "admin"`)
  - `encryptedTokens`: `{ googleRefreshToken, groqApiKey }`
  - `telegramChatId`, `telegramLinkToken` (one-time deep-link code)
  - `masterProfile` (validated JSON parsed from uploaded resume)
  - `preferences`: `{ targetRoles, locations, minMatchScore, dailyApplications, dailyLlmCalls, googleSheetUrl }`
  - `status`: `{ isActive, lastRunAt, lastRunStatus, lastError, onboardingComplete }`
- **Scope existing collections by `userId`:**
  - Add `userId` to every document in `jobs`, `applications`, `events`, and `runs`.
  - Change dedupe uniqueness from global `dedupeKey` to compound index `{ userId, dedupeKey }` so User A and User B never collide or see each other's data.

### 1.3 Per-User Context & Staggered Queue
- Refactor `src/agents/orchestrator.js` and `src/index.js` so pipeline functions accept a **`userContext`** object built dynamically from MongoDB (`userId`, `profile`, `config`, per-user `OAuth2Client`, per-user `llmClient` with their BYOK Groq key, and `telegramChatId`).
- **Staggered Worker Loop:** On schedule (or manual **"Run Scan Now"**), process active users sequentially/staggered (instead of all users firing at the exact same second) and enforce per-user `dailyLlmCalls` budgets.
- **Per-User PDF Storage:** Upload tailored PDFs to **each user's own Google Drive** via their `refresh_token`, rather than relying on one shared local folder.

---

## Phase 2 — Google Auth, 1-Click Onboarding, Trust Dashboard & Admin UI

### 2.1 Authentication & Session Middleware
- **New routes in `src/ui/server.js` (or `src/ui/authRoutes.js`):**
  - `GET /auth/google` & `GET /auth/google/callback`: Uses `OAuth2Client` with Gmail (`gmail.readonly`, `gmail.compose`) + Drive (`drive.file`) + Profile scopes (`access_type: "offline"`, `prompt: "consent"`). Encrypts and stores the user's `refresh_token` in `users`.
  - Signed HTTP-only session cookie (`JWT` or HMAC session token) protecting all `/api/*` endpoints so users only ever read/write their own `userId` data.

### 2.2 1-Click Telegram Deep Linking
- Update `src/services/telegram.js` to handle `/start <telegramLinkToken>`.
- When a user clicks **`https://t.me/<YourBotUsername>?start=<token>`** on the onboarding page and taps **Start**, the bot matches `<token>` in `users`, saves `telegramChatId`, and replies *"Connected! Your job alerts will arrive here."*

### 2.3 Public Onboarding & Trust-First User Dashboard (`src/ui/canvas.html`)
- **Onboarding Wizard (`/onboarding`):**
  1. **Continue with Google** (1 click)
  2. **Connect Telegram** (1-click deep link)
  3. **Upload Resume PDF** (parsed into `masterProfile`) + Target Roles, Locations, Daily Cap & **Groq API Key (BYOK)**
  - Completing step 3 **immediately triggers the user's first discovery scan** + sends a Telegram confirmation ping.
- **Trust-First User Dashboard (Default View):**
  - **Connection Health Badges:** `Google ✓`, `Telegram ✓`, `Resume ✓`, `AI Key ✓` + **Automation ON/OFF** toggle + **Run Scan Now** button.
  - **4-Step Live Progress Bar:** `1. Finding Jobs` → `2. Matching Resume` → `3. Creating PDFs` → `4. Sent to Telegram` (with *Last run* and *Next scheduled run* timestamps).
  - **Plain-English Activity Feed:** Clear timestamps like *"12:38 PM — Found 14 jobs, 3 matched ≥70%, PDFs saved to your Drive"*.
  - **Jobs & Resumes + 10-Min Prep Table:** Shows only that user's jobs, Drive PDF links, Apply links, and `10-Min Prep` modal (technical `Workflow Canvas` hidden from non-tech users).

### 2.4 Admin Monitor UI (`/admin`, `role === "admin"` only)
- **Users Health Table:** Lists all users, active/paused state, last run time, jobs matched/applied, daily LLM calls used, and last error (`429`, expired Google token, etc.) with Pause/Resume controls.
- Keeps your existing **Workflow Canvas + Live Activity** tab for system debugging.

---

## Phase 3 — Central ATS Job Pool (1,000+ Companies) & Apify LinkedIn JD Enricher

### 3.1 Central ATS Job Pool (All Niches)
- **New collection:** `central_jobs` (shared across all users, refreshed every few hours on the server).
- Extend `src/agents/careerPage.js` to support:
  - **Greenhouse** & **Lever** (already built — scale to 1,000+ company slugs)
  - **Ashby** (`api.ashbyhq.com/posting-api/job-board/<slug>`)
  - **Workday** (JSON job search endpoints)
- Keep **24–48h recency filtering** so only fresh openings enter `central_jobs`.
- When a user's run starts, match `central_jobs` against that user's **target roles + local RAG resume embeddings** — giving *every* niche (Engineering, Finance, Data, Design, Operations) instant matched jobs in seconds.

### 3.2 Apify LinkedIn JD Enricher
- **New service:** `src/services/apifyLinkedIn.js`
- When `Email Discovery` finds a LinkedIn job alert URL (which only contains Title + Company + Location), call Apify actor **`curious_coder/linkedin-jobs-scraper`** (using `APIFY_TOKEN` — **\$5/mo free credit = ~5,000 jobs/mo, no credit card required**) to fetch the **full Job Description, posted date, skills, and apply link** before scoring & tailoring.
- Cache fetched LinkedIn JDs by URL/jobId in MongoDB so the same LinkedIn job isn't scraped twice across users.

---

## Phase 4 — 1-Click Safe Autofill Chrome Extension (Manifest V3)

### 4.1 Extension Files (`extension/` — \$0 to build & test unpacked; \$5 one-time to publish)
- `extension/manifest.json` — Manifest V3 with `activeTab`, `storage`, and host permissions for your backend API.
- `extension/popup.html` & `extension/popup.js` — Shows logged-in user status and a single **"Autofill Application"** button (plus a short **10-Min Prep** preview).
- `extension/content.js` — Detects standard ATS form fields (`name`, `email`, `phone`, `linkedin`, `github`, `portfolio`, custom Q&A textareas) by `name`/`id`/`label`/`placeholder`, sets `.value`, dispatches `input` & `change` events (compatible with React/Greenhouse/Lever/Workday), and attaches the tailored PDF into `<input type="file">` using `new DataTransfer()`.

### 4.2 Backend Extension Endpoint (`src/ui/server.js`)
- `GET /api/extension/prep?url=<applyUrl>` (authenticated via user token):
  - Finds the matching prepared job for that `userId`.
  - Returns `{ profile, answers, resumePdfBase64, fileName, interviewPrep }`.
- User reviews the filled form, solves any CAPTCHA manually, and clicks **Submit**.

---

## Suggested Build & Verification Order

| Step | Scope | Verification |
| :--- | :--- | :--- |
| **Phase 1** | `crypto.js`, `usersRepo.js`, `userId` scoping, per-user orchestrator | Unit tests for encryption + strict user A / user B isolation (`npm test`) |
| **Phase 2** | Google OAuth, Telegram deep link, Onboarding + User Dashboard + Admin UI | Sign in with 2 test Google accounts, connect Telegram, verify isolated dashboards |
| **Phase 3** | Ashby/Workday parsers, `central_jobs` pool, `apifyLinkedIn.js` | Mock + live smoke test confirming full LinkedIn JD & fresh 48h ATS jobs |
| **Phase 4** | `extension/` Manifest V3 + `/api/extension/prep` | Load unpacked in `chrome://extensions`, test 1-click autofill + PDF attach on Greenhouse/Lever |
