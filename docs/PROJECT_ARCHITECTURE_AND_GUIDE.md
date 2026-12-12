# Personal Multi-Agent Job Application Automation — Complete Project Guide

> **Cost:** ₹0 (Free-tier APIs + Local Embeddings + Local MongoDB)  
> **Runtime:** Node.js 22+ (ESM)  
> **Control Channels:** Telegram Bot + Gmail + `config.json` (No web dashboard needed)

---

## 1. What This Project Does (In Simple English)

This system is your **personal AI job-hunting assistant**. Instead of manually checking LinkedIn/Indeed/Naukri emails, tweaking your resume for every job, tracking where you applied, and writing follow-up emails, this system automates the heavy lifting **while keeping you 100% in control of final actions**:

1. **Finds Jobs Safely**: Reads job alert emails from your Gmail (LinkedIn, Indeed, Naukri) and checks `robots.txt`-allowed company career pages (Greenhouse, Lever, JSON-LD). It **never** scrapes or logs into LinkedIn/Indeed/Naukri with bots.
2. **Filters & Scores Jobs**: Drops blacklisted companies, stale jobs (`> recencyDays`), and poor matches; scores the rest using skill overlap + local semantic embeddings.
3. **Tailors Your Resume Without Lying**: Uses RAG + LangGraph to twist your existing resume bullets/summary for the job, then runs a **strict deterministic validator** against `profile/master_profile.json` so **zero fake skills, fake numbers, fake employers, or fake dates** can ever slip through.
4. **Renders PDF & Uploads to Google Drive**: Uses Playwright to turn the validated HTML resume into a clean PDF and uploads it to Google Drive.
5. **Asks You on Telegram (Human-in-the-Loop)**: Sends you a match card with Score, Rationale, PDF link, and **Approve / Skip** buttons.
6. **Prepares Your Application**: When you tap **Approve**, it checks the apply link lightly for login walls/CAPTCHAs (handing off to you cleanly if found—never bypassing them), drafts answers to common application questions grounded in your profile, and sends your **Apply Package** to Telegram with **I Applied / Skip** buttons.
7. **Monitors Your Inbox Every 15 Minutes**: Reads incoming Gmail replies, classifies them (`interview_invite`, `rejection`, `info_request`, `offer`, `acknowledgement`, `unrelated`), matches them to your `applications` in MongoDB, and alerts you immediately on Telegram for urgent updates.
8. **Drafts Interview & Follow-Up Emails (Draft-Only Gate)**: Checks your Google Calendar free/busy slots for interview invites, or drafts polite 7-day follow-ups (max 2 per job) as **Gmail Drafts only**. Nothing is ever sent unless you tap **Send Draft** in Telegram.
9. **Reports & Recovers Automatically**: Sends a 9:00 PM Daily Summary, fires a Telegram **HEALTH ALERT** after 3 consecutive failures, and runs **Startup Catch-Up** if your PC was off during scheduled runs.

---

## 2. End-to-End Flow Diagram

```mermaid
flowchart TD
    A["Cron: Discovery (9 AM & 6 PM)<br/>+ Startup Catch-Up"] --> B["Email Discovery Agent<br/>(Gmail Alerts: LinkedIn/Indeed/Naukri)"]
    A --> C["Career Page Agent<br/>(robots.txt + Greenhouse/Lever/JSON-LD)"]
    B --> D["Deduplication (dedupeKey)<br/>& MongoDB jobs"]
    C --> D
    D --> E["LangGraph: jobPipelineGraph"]
    E --> F["1. Extraction Agent<br/>(Structured JSON via Groq)"]
    F --> G["2. Matching Agent<br/>(Rules + Local Embeddings)"]
    G -->|Score >= threshold| H["3. Resume Agent (RAG)<br/>+ 4. Truthfulness Validator"]
    H -->|Invalid -> Retry up to N| H
    H -->|Valid| I["Playwright PDF -> Google Drive"]
    I --> J["Orchestrator: Daily Cap Queue<br/>& Telegram Match Card (Approve/Skip)"]
    J -->|Owner taps Approve| K["Application Prep Agent<br/>(Apply Package + Q&A)"]
    K --> L["Telegram: I Applied / Skip"]
    L -->|Owner taps I Applied| M["MongoDB applications<br/>(status: applied)"]
    M --> N["Cron: Gmail Poll (Every 15 min)"]
    N --> O["Monitoring Agent<br/>(Classify + Match Application)"]
    O -->|interview_invite / 7-day silence| P["LangGraph: commsGraph<br/>(Calendar FreeBusy + Gmail Draft)"]
    P --> Q["Telegram: Send Draft / Discard"]
    Q -->|Owner taps Send Draft| R["Approved Gmail Send"]
    S["Cron: Daily Summary (9 PM)"] --> T["Reporter Agent<br/>(24h Stats + Failures -> Telegram & Draft)"]
```

---

## 3. Tech Stack & Why Each Tool Is Used

| Layer | Technology | Why It Was Chosen |
| :--- | :--- | :--- |
| **Runtime** | Node.js 22+ (ESM) | Modern JS, native `node --test`, fast startup, async I/O |
| **LLM Framework** | LangChain.js (`@langchain/core`, `@langchain/groq`) | Structured JSON outputs with Zod + tool calling |
| **Agent Orchestration** | LangGraph.js (`@langchain/langgraph`) | Stateful graphs with retry loops (`jobPipelineGraph`) & tool loops (`commsGraph`) |
| **LLM Provider** | Groq (`openai/gpt-oss-120b` / `20b`) + `MockLLM` | Fast free-tier API with automatic `jsonMode` fallback + offline testing |
| **Embeddings (RAG)** | `@huggingface/transformers` (`Xenova/all-MiniLM-L6-v2`) | Runs 100% locally on CPU for ₹0 with zero external API calls |
| **Database** | MongoDB (`mongodb` driver) | Stores jobs, applications, emails, runs, and append-only audit events |
| **Human-in-the-Loop** | Telegram (`grammy` long polling) | Works behind home Wi-Fi/NAT with zero public server or Express API needed |
| **Google APIs** | `googleapis` (Gmail, Drive, Calendar) | Least-privilege OAuth2 for alerts, inbox monitoring, drafts, Drive PDFs, Calendar |
| **PDF Rendering** | Playwright (headless Chromium) | Renders HTML resume templates cleanly into A4/Letter PDFs |
| **Scheduling** | `node-cron` | Runs discovery, inbox polling, and daily summary on schedule |
| **Validation & Logs** | `zod` + `pino` | Strict schema validation + secret/resume-redacted structured logging |

---

## 4. Project Folder & File Map

### Root & Configuration
- `package.json` — Scripts (`start`, `test`, `verify:m0`, `auth:google`, `telegram:test`, `run:m1`..`m5`, `evals`, `evals:mock`) and dependencies.
- `config.json` — Non-secret settings: Groq models, `dailyCallBudget` (150), `dailyApplications` (10), `matchThreshold` (70), preferred titles/locations, cron schedules, `followUp` settings, and Google OAuth scopes.
- `.env` / `.env.example` — Secret keys (`GROQ_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `MONGODB_URI`).
- `Dockerfile`, `docker-compose.yml`, `.dockerignore` — Containerized setup (Node.js + Playwright Chromium + MongoDB).

### Core Application (`src/`)
- `src/index.js` — **Macro Orchestrator**: loads config & profile, connects MongoDB, starts Telegram long polling, schedules `discoveryCron`, `gmailPollCron`, and `dailySummaryCron`, attaches 3-strike `createHealthTracker()`, and runs `runStartupCatchUp()`.
- `src/config/schema.js` & `src/config/index.js` — Validates `.env` and `config.json` with Zod on startup.
- `src/utils/logger.js` — Pino logger configured to redact API keys, tokens, and full resume payloads.
- `src/utils/dedupe.js` — Normalizes URLs (strips tracking params like `utm_*`, `trk`) and generates deterministic `dedupeKey` hashes.
- `src/utils/robots.js` — Fetches and parses `robots.txt` before any career page request.
- `src/utils/calendar.js` — `findAvailableSlots()` computes free weekday interview slots around Google Calendar busy blocks.

### Database (`src/db/`)
- `src/db/client.js` — Connects to MongoDB and ensures unique/query indexes across `jobs`, `applications`, `emails`, `events`, `runs`, `checkpoints`.
- `src/db/audit.js` — `createAuditStore()` (append-only `events` + `runs` tracking) and `createInMemoryDb()` for fast offline unit tests.
- `src/db/jobs.js` — `upsertDiscoveredJob()`, status updates, processed email tracking, and unmatched email storage.
- `src/db/applications.js` — Creates and updates `applications` with duplicate-application protection (`jobId` unique index) and daily applied counts.

### AI Core, RAG & Guardrails (`src/llm/`, `src/profile/`, `src/validators/`, `src/graphs/`)
- `src/llm/index.js` — `createLlmClient()` wrapping Groq + `MockLLM`, with schema retry and automatic `method: "jsonMode"` fallback.
- `src/llm/embeddings.js` — Local `@huggingface/transformers` embedding client + `MockEmbeddings`.
- `src/profile/schema.js` — Zod schema for `profile/master_profile.json` where every skill, job, project, bullet, education, and certification has a unique ID.
- `src/validators/resumeValidator.js` — **Deterministic Truthfulness Guardrail**: checks every ID, skill, number/metric, employer, title, date, and degree against `master_profile.json`.
- `src/graphs/smokeGraph.js` — M0 LangGraph smoke-test graph.
- `src/graphs/jobPipelineGraph.js` — Stateful LangGraph pipeline: Extraction → Matching → Resume Tailoring → Validator (with automatic retry loop on validation failure, flagging `needs_manual` if retries are exhausted).
- `src/graphs/commsGraph.js` — LangGraph tool-calling workflow with `check_calendar_slots` and `create_gmail_draft` tools.

### Separate Agent Files (`src/agents/`)
1. `src/agents/emailDiscovery.js` — Parses LinkedIn, Indeed, and Naukri Gmail alert HTMLs deterministically; routes unparseable emails to the unmatched list.
2. `src/agents/careerPage.js` — Checks `robots.txt` and fetches public Greenhouse, Lever, or JSON-LD (`JobPosting`) career listings.
3. `src/agents/extraction.js` — Uses LLM structured output to extract clean fields (`company`, `title`, `requiredSkills`, `remoteMode`, etc.) from raw job text.
4. `src/agents/matching.js` — Filters blacklisted companies & stale jobs (`> recencyDays`), then computes hybrid skill-overlap + embedding similarity score.
5. `src/agents/resume.js` — Retrieves top-k relevant bullets via RAG and generates a tailored resume twist while preserving all original roles/projects/skills.
6. `src/agents/applicationPrep.js` — Checks apply URLs lightly for login walls/CAPTCHAs (never bypassing), prepares grounded Q&A answers + PDF link, and formats the Telegram Apply Package.
7. `src/agents/monitoring.js` — Polls Gmail inbox idempotently, classifies replies, matches to `applications` by thread/domain/company/title, updates statuses, and fires urgent Telegram alerts.
8. `src/agents/scheduling.js` — Triggers `commsGraph` for interview availability replies and 7-day silence follow-up drafts (max 2 follow-ups).
9. `src/agents/orchestrator.js` — Coordinates discovery cycles, enforces `dailyCallBudget` & `dailyApplications` cap (`queued_cap`), and dispatches Telegram approval batches.
10. `src/agents/reporter.js` — Generates 24h Daily Summaries, tracks 3-strike consecutive task failures (`createHealthTracker`), and runs `runStartupCatchUp()`.

### External Services (`src/services/`)
- `src/services/google.js` — OAuth2 client, Gmail alert/inbox readers, Google Drive folder/PDF upload, Calendar `freebusy.query`, `createGmailDraft()`, and `sendApprovedGmailDraft()` (hard-gated behind `approved === true`).
- `src/services/telegram.js` — `grammy` long-polling bot sending HTML-escaped match cards, Apply Packages, Draft Approval cards, and Status/Health alerts.
- `src/services/hitlRouter.js` — Handles Telegram button callbacks (`approve`, `skip`, `applied`, `draft:send`, `draft:discard`) and writes audit events.
- `src/services/pdf.js` — Renders `profile/resume_template.html` into a PDF via Playwright.

### Tests, Evals, Scripts & Notes
- `tests/m0.test.js` through `tests/m6.test.js` — Automated unit & integration tests across every milestone.
- `evals/run_evals.js` + `evals/datasets/` — 20-JD extraction benchmark, 20-case adversarial resume attack suite, and labeled email classification benchmark.
- `scripts/` — `auth_google.js`, `check_groq_models.js`, `test_telegram.js`, `verify_m0.js`, `run_m1_slice.js` .. `run_m5_comms.js`, `backup_db.ps1`, `restore_db.ps1`.
- `docs/notes/` — Concept notes `m0-foundation.md` through `m6-hardening-evals.md`.

---

## 5. MongoDB Collections

| Collection | Purpose | Key Unique Index |
| :--- | :--- | :--- |
| `jobs` | Discovered jobs, scores, tailored resume refs, status (`discovered` → `awaiting_approval` → `approved` → `prepared` → `applied`) | `dedupeKey` |
| `applications` | Confirmed applications, status (`applied`, `under_review`, `info_requested`, `interview`, `offer`, `rejected`), follow-up counts, draft IDs | `jobId` |
| `emails` | Processed Gmail `messageId`s (for idempotency) + unmatched emails needing review | `messageId` |
| `events` | Append-only audit log of every agent action, Telegram click, draft approval, and error | `timestamp`, `entityType + entityId` |
| `runs` | Execution history (`agent`, `status`, `startedAt`, `endedAt`, `llmCallsUsed`, `error`) used for daily summaries & startup catch-up | `agent + startedAt` |

---

## 6. Daily Operations Cheat Sheet

```powershell
# 1. Run all unit & safety tests (offline)
npm test

# 2. Run AI evaluation suite (offline mock / live Groq)
npm run evals:mock
npm run evals

# 3. Start the full 24/7 automation
npm start

# 4. Back up or restore MongoDB
.\scripts\backup_db.ps1
.\scripts\restore_db.ps1 -BackupPath .\backups\job_apply_automation_YYYYMMDD_HHMMSS
```
