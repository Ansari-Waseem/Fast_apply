# Concept Note M3: Application Prep, Cap Queues & Human-in-the-Loop Tracking

## What We Built
In Milestone 3, we built the bridge between **matching a job** and **recording a real application**:
1. **Applications Repository & Duplicate Lock (`src/db/applications.js`):** Stores every submitted application (`applications` collection) and checks both `jobId` and `dedupeKey` so you can never accidentally apply to the same job twice.
2. **Daily Cap Priority Queue (`dispatchApprovalBatch` in `src/agents/orchestrator.js`):** Counts today’s applications/in-flight cards against `caps.dailyApplications` (`10`), sends **highest `matchScore` jobs first**, and places overflow jobs into `queued_cap` for tomorrow.
3. **Agent 6 — Application Prep (`src/agents/applicationPrep.js`):** Lightly checks the target URL for login walls (`401/403`, `/login`, `/authwall`) or CAPTCHAs (`reCAPTCHA`, `hCaptcha`, `Turnstile`). If gated, marks `needs_manual` cleanly (never bypasses!). If open, prepares grounded Q&A answers strictly from `master_profile.json`.
4. **Two-Step Telegram HITL Router (`src/services/telegram.js`, `src/services/hitlRouter.js`, `src/index.js`):**
   - Step 1: You tap **Approve** or **Skip** on the Match Card.
   - Step 2: Agent 6 sends the Apply Package (`Apply Link`, `Drive PDF`, `Q&A Answers`) with **I Applied** and **Skip** buttons.

---

## Why It Matters (The Main Motive Behind Phase 3)
Most job-automation scripts fail in two opposite ways: either they **spam-apply blindly** (getting accounts banned and sending wrong answers), OR they **just dump links** and leave you doing repetitive copy-paste with zero tracking.

Phase 3 solves both with **Human-in-the-Loop (HITL) Leverage**:
- **AI does the prep work:** Checks whether the link is open or login-gated, attaches your tailored Drive PDF, and drafts honest Q&A answers.
- **You keep 100% control over Submit:** No form is ever submitted automatically, and CAPTCHAs/logins never crash the system—they gracefully become `needs_manual`.
- **Clean tracking from Day 1:** The moment you tap **I Applied**, MongoDB creates the `applications` record that Phase 4 (Gmail Monitoring) and Phase 5 (Follow-Up Drafts) will track automatically.

---

## Simple Analogy: The Executive Assistant Before a Meeting
Think of Phase 3 like an **executive assistant** preparing your desk each morning:
- **Daily Cap Queue:** If 25 meeting requests arrive today, your assistant only puts the **top 10 highest-priority folders** (`dailyApplications`) on your desk and files the rest for tomorrow (`queued_cap`).
- **Application Prep (Agent 6):** For every folder you approve, the assistant checks if the door requires a badge/security gate (`needs_manual`), attaches your tailored resume, and clips sticky-notes with your exact pre-written answers (`prepared`).
- **I Applied Lock:** Once you sign and submit the form, the assistant stamps **"APPLIED"** in the ledger (`applications`) so nobody ever submits the same form twice.
