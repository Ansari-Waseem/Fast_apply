# End-to-End Building Plan: Personal Multi-Agent Job Application Automation System

**Owner:** Waseem  
**Cost Target:** Rs 0 (100% free tiers, open-source software, local hosting + portable Docker setup)  
**Primary Stack:** Node.js LTS (JavaScript), LangChain.js (`@langchain/core`), LangGraph.js (`@langchain/langgraph`), Zod, MongoDB Community Edition, Google APIs (`googleapis`), Telegram (`grammy`), Playwright (HTML → PDF), Pino, `node:test`, Docker (M6)

> **Non-Negotiable Guardrails**
> 1. **Rs 0 & Verify First:** No paid services. All API endpoints, OAuth scopes, npm package APIs, and free-tier LLM rate limits/training-privacy policies are verified against official documentation during M0/M2 before coding against them.
> 2. **No Scraping LinkedIn / Indeed / Naukri:** Only official Gmail job-alert emails received in your inbox are parsed from those platforms.
> 3. **Human-in-the-Loop (HITL):** Never submits an application and never sends an email without explicit owner approval.
> 4. **100% Resume Truthfulness:** Generated resumes may only reference verified facts in `profile/master_profile.json`, enforced by a deterministic code validator.
> 5. **Headless Only:** Zero web frontend/dashboard. Control and notifications happen via Telegram, Gmail, and `config.json`.
> 6. **Milestone Gate + Learning Notes:** Build one milestone at a time, run acceptance checks, publish a concept note in `docs/notes/`, and wait for your confirmation before starting the next milestone.

---

## 1. Production Architecture Overview

The system is a **single-process modular monolith** designed with stateless, idempotent workers backed by **MongoDB** as the single source of truth, combining **macro scheduling** with **LangGraph stateful multi-agent orchestration**:

```text
┌───────────────────────────────────────────────────────────────────────────┐
│                   MACRO ORCHESTRATOR (node-cron + Catch-up)               │
│   Enforces daily caps, LLM token/call budgets, retries, runs & events     │
└───────────────────────────────┬───────────────────────────────────────────┘
                                │ reads/writes MongoDB status transitions
      ┌─────────────────────────┼─────────────────────────┐
      ▼                         ▼                         ▼
┌──────────────┐       ┌─────────────────┐       ┌──────────────────┐
│ DISCOVERY    │       │ LANGGRAPH       │       │ LANGGRAPH        │
│ AGENTS (M2)  │──────▶│ JOB & RESUME    │──────▶│ COMMS & FOLLOWUP │
│              │       │ PIPELINE (M1/M3)│       │ PIPELINE (M4/M5) │
│ 1. Gmail     │       │ 3. Extract      │       │ 7. Gmail Monitor │
│    Alerts    │       │ 4. Hybrid Match │       │ 8. Calendar +    │
│    (LI/IN/NK)│       │    (+Embeddings)│       │    Draft Reply / │
│ 2. Career    │       │ 5. Tailor+Check │       │    Follow-up     │
│    Pages     │       │    Validator    │       │                  │
└──────────────┘       │ 6. Prep Package │       └────────┬─────────┘
                       └────────┬────────┘                │
                                │                         │
                                ▼                         ▼
                   ┌──────────────────────────────────────────┐
                   │   HUMAN-IN-THE-LOOP (Agent 9: Notify)    │
                   │  • Telegram Approve / Skip / Applied     │
                   │  • Gmail Drafts (never auto-sent)        │
                   │  • Daily Summary & Health Alerts         │
                   └──────────────────────────────────────────┘
```

### Why This Design Is Production-Grade
- **Dual-Layer Multi-Agent Orchestration (10 Components):**
  - **9 Worker Agents + 1 Orchestrator** do not chat in uncontrolled loops. They communicate through MongoDB state transitions (`runs` and `events`).
  - **LangGraph.js** orchestrates the multi-step reasoning pipelines (conditional routing, validation retry loops, tool calling, and HITL pause/resume checkpoints).
- **Unified AI Abstraction Layer:**
  - `generateStructured(schema, prompt, options)` built on `@langchain/core` (`withStructuredOutput(zodSchema)`) with swappable provider adapters (verified free-tier adapter in M0 + `MockLLM` for offline deterministic tests, plus an optional non-default Jev classifier/router adapter slot if ever testing with trial credits).
  - `embedTexts(texts)` abstraction for semantic matching and RAG retrieval over your master profile (with a deterministic `MockEmbeddings` adapter for tests).
- **Honest Scope Boundary:** This system is built **single-user, Rs 0, local-first** (and containerized with Docker in M6 so it runs identically on Windows/Linux/VMs). Scaling to thousands of concurrent multi-tenant users would require distributed Redis/BullMQ queues, per-user OAuth isolation, and paid API tiers—which are intentionally out of v1 scope per your SOW, while using the exact same idempotent architecture patterns.

---

## 2. AI Engineering Skills Matrix (Built Into This Project)

| # | AI Engineering Skill | Where You Build & Practice It | Milestone |
|---|---|---|---|
| 1 | **Structured LLM Outputs & Schema Contracts** | `generateStructured(schema, prompt)` with LangChain `withStructuredOutput` + Zod validation + malformed-output retries | M0, M1, M4 |
| 2 | **Stateful Multi-Agent Workflows (LangGraph)** | Conditional edges, validation retry cycles, checkpointed state, and HITL interrupts in `@langchain/langgraph` | M0, M1, M3, M5 |
| 3 | **Multi-Agent Architecture (9 Agents + Orchestrator)** | Decoupled agents coordinated via MongoDB state machine, idempotent re-runs, dead-letter states (`failed`, `needs_manual`) | M1–M5 |
| 4 | **Anti-Hallucination Guardrails & Validators** | Deterministic code validator enforcing ID-anchored facts, skill/number/employer/date/degree verification against `master_profile.json` | M1 |
| 5 | **RAG & Embeddings (Semantic Matching)** | Profile item embeddings + cosine similarity retrieval for top-k relevant bullets/projects + hybrid keyword/semantic job scoring | M1 |
| 6 | **Tool / Function Calling** | Agents invoking typed tools (`calendar.freeBusy`, `gmail.createDraft`, `drive.uploadPdf`, `profile.lookup`) | M3, M5 |
| 7 | **AI Evals & Adversarial Testing** | 20+ real JD golden dataset, labeled recruiter email eval set, adversarial fake-fact injection suite, automated eval report | M1, M4, M6 |
| 8 | **Cost, Rate-Limit & Quota Engineering** | Cheap deterministic rules before LLM calls, response caching, daily LLM call/token budgets, exponential backoff | M0, M2, M3 |
| 9 | **Human-in-the-Loop (HITL) & Safety Gates** | Telegram inline buttons (`Approve`/`Skip`/`Applied`), Gmail Draft-only gate, login/CAPTCHA handoff (`needs_manual`) | M0, M3, M5 |
| 10 | **LLM Observability, Auditability & Ops** | Pino structured logs (PII/secret redaction), `runs` & append-only `events` collections, daily health summaries, alerts | M0, M6 |
| 11 | **Portability ("Runs Everywhere")** | `Dockerfile` + `docker-compose.yml` (App + MongoDB) + Windows startup scheduler + backup/restore scripts | M6 |

---

## 3. Target Repository Layout

```text
automation-for-job-apply/
├── config.json                     # Tunable rules, caps, schedules, company URLs
├── .env.example                    # Template for secrets (never commit .env)
├── package.json
├── Dockerfile                      # Added in M6
├── docker-compose.yml              # Added in M6 (app + MongoDB)
├── profile/
│   ├── master_profile.json         # Owner's single source of truth (gitignored or local)
│   └── resume_template.html        # Clean ATS-friendly HTML template for Playwright PDF
├── docs/
│   └── notes/                      # Concept notes (m0..m6) with simple analogies
├── evals/
│   ├── datasets/                   # Golden 20+ JDs, adversarial cases, labeled emails
│   └── run_evals.js                # Eval runner generating accuracy/guardrail report
├── scripts/
│   ├── auth_google.js              # One-time OAuth consent & token storage
│   ├── backup_db.ps1               # MongoDB backup & restore scripts (M6)
│   └── restore_db.ps1
├── src/
│   ├── index.js                    # Entrypoint + startup catch-up + orchestrator
│   ├── config/                     # Zod config schema & loader
│   ├── db/                         # MongoDB client, indexes, repositories, audit events
│   ├── llm/                        # LangChain wrapper, provider adapters, embeddings, mock
│   ├── graphs/                     # LangGraph workflows (jobPipelineGraph, commsGraph)
│   ├── agents/                     # 9 specialized agents + orchestrator
│   ├── validators/                 # Deterministic Resume Truthfulness Validator
│   ├── services/                   # Gmail, Drive, Calendar, Telegram, Playwright PDF
│   └── utils/                      # Pino logger (with redaction), dedupe, backoff, robots.txt
└── tests/                          # node:test unit, integration, and adversarial suites
```

---

## 4. Data Model & Job State Machine (MongoDB)

### Collections
- **`jobs`**: `dedupeKey` (unique hash of normalized company + title + location + canonical URL), `source`, `company`, `title`, `rawText`, `description`, `requiredSkills[]`, `experience`, `location`, `employmentType`, `postedAt`, `applyUrl`, `matchScore`, `matchDetails`, `status`, `resumeDriveUrl`, `resumeItemsUsed[]`, `error`, `createdAt`, `updatedAt`.
- **`applications`**: `jobId` (unique index—prevents double-applying), `appliedAt`, `status`, `recruiterContact`, `interviewDetails`, `followUps[]`, `outcome`, `lastEmailAt`.
- **`emails`**: `messageId` (unique—idempotent polling), `threadId`, `from`, `subject`, `receivedAt`, `kind` (`job_alert` | `recruiter_reply` | `unmatched`), `classification`, `confidence`, `matchedApplicationId`, `processedAt`.
- **`events`**: Append-only audit log (`timestamp`, `entityType`, `entityId`, `action`, `actor`, `details`).
- **`runs`**: Execution telemetry (`runId`, `agent`, `startedAt`, `endedAt`, `status`, `itemsProcessed`, `llmCallsUsed`, `error`).
- **`checkpoints`**: LangGraph checkpoint state & unmatched/manual queues.

### Job Status Lifecycle
```text
Main Flow:
discovered → extracted → matched → resume_ready → awaiting_approval
→ approved → prepared → applied → under_review / info_requested / interview / offer / rejected / withdrawn

Side / Guardrail Statuses:
• filtered      (failed deterministic config rules: title/location/recency/blacklist)
• duplicate     (matched existing dedupeKey)
• low_match     (below matchThreshold, default 70/100)
• skipped       (owner tapped Skip in Telegram)
• needs_manual  (login wall, CAPTCHA, or low-confidence parser/match)
• queued_cap    (daily application/LLM cap reached; resumes next day highest-score first)
• failed        (error after max retries; surfaced in daily summary)
```

---

## 5. Milestone-by-Milestone Build Plan (M0 → M6)

### Milestone 0 — Foundation, Verification & Connectivity
**Goal:** Verify all free-tier tools/policies and prove end-to-end connectivity across MongoDB, LLM/LangGraph, Telegram, and Google OAuth.

1. **Pre-Build Verification (Rule #2):**
   - Check local Node.js LTS & MongoDB Community Edition installation.
   - Audit free-tier LLM options (Gemini API free tier vs. Groq free tier vs. local Ollama)—specifically verifying current rate limits and **whether free-tier prompts/resumes are used for model training**.
   - Audit free-tier embedding options (local OSS embeddings vs. Gemini embedding free tier) and Google OAuth app status (*Testing* 7-day refresh-token expiry vs. keeping a personal integration persistent).
   - Verify exact npm compatibility for `@langchain/core`, `@langchain/langgraph`, `googleapis`, `grammy`, `zod`, `pino`, `node-cron`, `playwright`.
2. **Core Scaffolding:**
   - Initialize repo, `.gitignore`, `.env.example`, and `config.json` validated by `zod`.
   - Set up MongoDB connection, collection indexes, `runs` tracker, and append-only `events` logger.
   - Set up `pino` logger with strict redaction so tokens, API keys, and full resume text are never logged.
3. **LLM + Graph + Channels:**
   - Implement `generateStructured(schema, prompt)` using LangChain.js with **1 verified real provider adapter** and **1 `MockLLM` adapter**.
   - Implement a minimal LangGraph.js state-graph smoke test.
   - Build Telegram bot (`grammy` long polling) sending a test message with inline **Approve / Skip** buttons and recording button presses in MongoDB `events`.
   - Implement Google OAuth helper (`scripts/auth_google.js`) with least-privilege scopes to read 1 Gmail message and upload 1 test file to Google Drive.
4. **Acceptance Checks & Learning Note:**
   - `node --test` passes unit tests (config validation, mock LLM, DB event write).
   - Interactive check: Telegram button click recorded in MongoDB; 1 Gmail message read; 1 file written to Google Drive.
   - Write `docs/notes/m0-foundation.md`.

---

### Milestone 1 — Vertical Slice: AI Core, RAG, LangGraph & Hallucination Guardrail
**Goal:** Feed a manual job description text and produce a truthfully tailored PDF resume on Google Drive + a Telegram approval card.

1. **Master Profile & RAG Index:**
   - Define `profile/master_profile.json` schema (every skill, project, job role, bullet, metric, date, degree gets a unique `id`) and populate it with Waseem's verified data.
   - Build embedding index over profile items + projects (`embedTexts()`) so the system retrieves top-k relevant bullets/projects semantically.
2. **LangGraph Job & Resume Pipeline (`jobPipelineGraph`):**
   - **Node 1 — Extraction Agent:** `discovered → extracted` via `generateStructured(JobExtractionSchema, rawText)` with schema retry on malformed output.
   - **Node 2 — Hybrid Matching Agent:** `extracted → matched | filtered | low_match`:
     - Stage 1 (Free/Deterministic): Title, location, remote/hybrid, recency, experience range, company blacklist filters.
     - Stage 2 (Hybrid Score): Deterministic skill-overlap score + embedding semantic similarity score. Calls LLM for a short rationale **only on borderline scores** (e.g., 55–75) to save quota.
   - **Node 3 — Resume Tailoring Agent (RAG + LangChain):** Selects profile item IDs and tailors bullet phrasing for the target job.
   - **Node 4 — Deterministic Truthfulness Validator (Critical Guardrail):**
     - Verifies every rendered item ID exists in `master_profile.json`.
     - Extracts technologies/skills, numbers/metrics, employers, titles, dates, and degrees from the LLM output and **rejects** anything not grounded in the referenced source profile items.
     - LangGraph conditional edge: `invalid → retry (up to N times with error feedback) → exceeded → flag owner (failed/needs_manual)`. Unvalidated resumes are **never** rendered or uploaded.
3. **PDF & Drive & Telegram:**
   - Render validated HTML template to PDF using Playwright.
   - Upload PDF to Google Drive under `Job Applications/<Company>/<Position>/`.
   - Send Telegram match card (Score, Rationale, Drive PDF link, **Approve / Skip** buttons).
4. **Acceptance Checks & Learning Note:**
   - 5 real sample job descriptions produce validated PDFs uploaded to Drive.
   - Adversarial unit tests injecting fake skills, fake numbers, fake employers, and fake dates into mock LLM output are **100% rejected** by the validator.
   - Write `docs/notes/m1-vertical-slice.md`.

---

### Milestone 2 — Job Discovery (LinkedIn / Indeed / Naukri Alerts First + Career Pages)
**Goal:** Automatically discover jobs twice daily without scraping restricted platforms and without creating duplicates.

1. **Priority 1 — Email Discovery Agent (LinkedIn, Indeed, Naukri via Gmail):**
   - Inspect Waseem's 3–5 real redacted alert emails per platform.
   - Build deterministic HTML/link parsers (no LLM for standard alert digests) for LinkedIn, Indeed, and Naukri job-alert emails.
   - Unparseable or changed-format emails are saved to an **unmatched/manual review list** and logged in `events`—never silently dropped.
2. **Priority 2 — Career Page Agent:**
   - Reads configured target companies from `config.json`.
   - Checks `robots.txt` before fetching.
   - Uses official/public job-board JSON endpoints for **Greenhouse** and **Lever** where applicable, and falls back to embedded `<script type="application/ld+json">` (`JobPosting`) on general career pages.
3. **Deduplication & Caps:**
   - Compute deterministic `dedupeKey` (hash of normalized company, title, location, canonical URL).
   - Enforce daily discovery & LLM-call budget caps in the Orchestrator (`queued_cap`).
4. **Acceptance Checks & Learning Note:**
   - Parser unit tests against sample LinkedIn, Indeed, and Naukri alert emails pass.
   - Running two scheduled discovery passes back-to-back creates **zero duplicate jobs** in MongoDB.
   - Unparseable test email lands cleanly in the unmatched review list.
   - Write `docs/notes/m2-discovery.md`.

---

### Milestone 3 — Application Prep & Human-in-the-Loop Approval Flow
**Goal:** Turn approved matches into complete application packages and track actual submissions safely.

1. **Telegram Approval & LangGraph HITL Resume:**
   - Pressing **Approve** transitions `awaiting_approval → approved` and triggers Application Prep; pressing **Skip** marks `skipped`.
2. **Application Prep Agent (`approved → prepared` or `needs_manual`):**
   - Checks target apply page lightly for login walls or CAPTCHA signals; if detected, marks `needs_manual` and hands off to owner cleanly (zero bypass).
   - Generates apply package: direct apply URL, tailored PDF link, and answers to standard application questions (work authorization, notice period, summary, relevant project) strictly grounded in `master_profile.json`.
   - Sends package to Telegram with an **"I Applied" / "Skip"** action.
3. **Application Recording & Guardrails:**
   - Owner confirms **"Applied"** in Telegram → creates `applications` document (`status: "applied"`) and logs event.
   - **Duplicate Application Block:** Database unique index + pre-check blocks applying twice to the same job (`dedupeKey` / `jobId`).
   - **Daily Application Cap Queue:** Over-cap jobs wait in `queued_cap` and release next day highest `matchScore` first.
4. **Acceptance Checks & Learning Note:**
   - End-to-end test pass: `discovered` job → `approved` → `prepared` → `applied` record with only owner clicks; duplicate apply attempt is blocked; login/CAPTCHA fixture marks `needs_manual`.
   - Write `docs/notes/m3-application-flow.md`.

---

### Milestone 4 — Gmail Monitoring, Email Classification & Application Matching
**Goal:** Monitor incoming Gmail every 15 minutes, detect recruiter responses, and keep application statuses automatically up to date.

1. **Idempotent Gmail Polling:**
   - Stores processed `messageId`s in `emails` collection so no email is ever processed twice.
2. **Classification & Entity Extraction Agent:**
   - Uses `generateStructured(EmailClassificationSchema, emailBody)` to classify into:
     `interview_invite` | `rejection` | `info_request` | `offer` | `acknowledgement` | `unrelated`
   - Extracts dates, proposed times, recruiter name/email, and action items.
3. **Application Matcher:**
   - Matches email to `applications` using thread ID, sender domain, company name, and job title with a confidence threshold.
   - High-confidence matches update `applications.status` (`under_review`, `info_requested`, `interview`, `offer`, `rejected`) and fire instant Telegram alerts for urgent updates (`interview_invite`, `offer`, `info_request`).
   - Low-confidence matches go to the `unmatched` list and alert the owner on Telegram rather than guessing.
4. **Acceptance Checks & Learning Note:**
   - Evaluated against a labeled dataset of recruiter-style emails; classification accuracy & matching precision meet agreed target threshold; unmatched emails are surfaced, not lost.
   - Write `docs/notes/m4-monitoring.md`.

---

### Milestone 5 — Calendar Tool Calling, Scheduling & Follow-Up Drafts
**Goal:** Automate interview availability replies and 7-day follow-ups as **Gmail Drafts only**, never sending anything automatically.

1. **LangGraph Comms Graph with Tool Calling (`commsGraph`):**
   - **Tool 1 (`calendar.getFreeBusy`):** Reads Google Calendar free/busy slots for upcoming days when an `interview_invite` arrives.
   - **Tool 2 (`gmail.createDraft`):** Creates a formatted reply draft in Gmail attached to the recruiter's thread.
2. **Two Automated Drafting Flows:**
   - **Interview Scheduling Draft:** Proposes 2–3 open calendar slots matching owner preferences in `config.json`.
   - **Silence Follow-Up Draft:** Triggers when an active application has no email activity for `followUpDays` (default: 7 days, max 2 follow-ups per application).
3. **Strict Approval Gate:**
   - System notifies Waseem on Telegram with the draft preview and Gmail Draft link.
   - Sending happens only if Waseem clicks **Send Draft** in Telegram (or hits Send manually in Gmail). Hard guardrail blocks `gmail.send` without an approved token/event in DB.
4. **Acceptance Checks & Learning Note:**
   - Automated tests verify **zero emails are ever sent** across all code paths without an explicit approval record; calendar conflicts are respected in proposed slots; follow-up max-count (2) is enforced.
   - Write `docs/notes/m5-scheduling-followups.md`.

---

### Milestone 6 — Full Evals, Hardening, Observability & Portability
**Goal:** Make the system observable, self-recovering, benchmarked by AI evals, and runnable anywhere.

1. **AI Evaluation Suite (`evals/run_evals.js`):**
   - Golden set of **20+ real job descriptions** measuring field extraction precision/recall.
   - Adversarial resume suite (20+ fake-skill, fake-metric, fake-employer, prompt-injection cases).
   - Labeled email classification & matching benchmark.
   - Outputs a markdown/JSON evaluation report (accuracy, guardrail pass rate, avg tokens/latency per job).
2. **Observability, Catch-Up & Resilience:**
   - Daily summary sent via **Telegram + Gmail** (jobs discovered, matched, applied, status changes, pending approvals/unmatched items, LLM quota usage, and **all failures**).
   - Health alert triggered on Telegram after repeated consecutive agent failures.
   - Startup catch-up logic runs missed scheduled jobs when the PC boots up.
3. **Portability ("Runs Everywhere") & Operations:**
   - `Dockerfile` + `docker-compose.yml` (Node.js + Playwright + MongoDB) so the whole stack runs identically across Windows, macOS, Linux, or any cloud VM.
   - Windows Task Scheduler setup guide + MongoDB `backup_db.ps1` / `restore_db.ps1` scripts.
   - Complete `README.md` operational runbook.
4. **Acceptance Checks & Learning Note:**
   - System runs **1 full unattended week** on real data; all failures appear in daily summaries; backup/restore verified; Waseem can restart/operate using `README.md` alone.
   - Write `docs/notes/m6-hardening-evals.md`.

---

## 6. Inputs Needed From You (Staged — Only M0 Needed Now)

**Needed right now to start M0:**
1. Confirm **Node.js LTS** and **MongoDB Community Edition** status on your Windows PC (or if we should check/install them).
2. Preferred free-tier **LLM provider** to verify first (Gemini API free tier, Groq free tier, or local Ollama if your hardware supports it).
3. **Telegram Bot Token** (from `@BotFather`) + your Telegram Chat ID (can create during M0).
4. **Google Cloud Project** with Gmail, Drive, and Calendar APIs enabled + OAuth Client credentials (`credentials.json`).

**Needed later (not required today):**
- **M1:** Your resume/career facts so we can structure `profile/master_profile.json` + your job preferences (titles, locations, remote/hybrid, experience range).
- **M2:** 3–5 redacted sample job-alert emails each from LinkedIn, Indeed, and Naukri + target company career page URLs.
