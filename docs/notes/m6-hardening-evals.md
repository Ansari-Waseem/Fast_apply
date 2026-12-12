# Milestone 6 — Evals, Hardening, Observability & Portability

## Why Milestone 6 Exists
An AI project is not "done" when a demo works once. In real life:
- Prompts or models can silently degrade.
- Your laptop can sleep past a 9:00 AM cron job.
- An API token can expire at 3:00 AM without anyone noticing.

Milestone 6 adds the engineering safety net around your agents.

## 1. AI Evaluations (`evals/run_evals.js`)
Evals are automated benchmarks run against fixed datasets:
- **Extraction Golden Set (20 JDs)**: Measures how accurately the Extraction Agent reads `company`, `title`, `remoteMode`, and `requiredSkills`.
- **Adversarial Resume Suite (20 attacks)**: Tests fake skills, fake metrics, fake employers, fake dates, fake IDs, fake degrees, and prompt injections. Target = **100% blocked**.
- **Email Classification Benchmark**: Measures accuracy on recruiter emails (`interview_invite`, `rejection`, `info_request`, `offer`, `acknowledgement`, `unrelated`).

## 2. Observability & Health Alerts (`src/agents/reporter.js`)
- **Daily Summary (`dailySummaryCron`)**: Aggregates the last 24h from MongoDB (`jobs`, `applications`, `emails`, `runs`, `events`) and sends a single clean digest to Telegram (plus a Gmail draft). Every failure is surfaced—never hidden.
- **Health Tracker (`createHealthTracker`)**: Counts consecutive errors per scheduled task. If a task fails **3 times in a row**, it fires an immediate Telegram **HEALTH ALERT**.

## 3. Startup Catch-Up (`runStartupCatchUp`)
When `npm start` boots up, it checks `runs` in MongoDB. If no successful discovery ran in the last 12 hours (or no daily summary in the last 24 hours), it catches up automatically.

## 4. Portability & Backups
- `Dockerfile` + `docker-compose.yml` package Node.js + Playwright Chromium + MongoDB cleanly.
- `scripts/backup_db.ps1` and `scripts/restore_db.ps1` protect your MongoDB data.
