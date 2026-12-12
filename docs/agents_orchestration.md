# How All 10 Components (9 Agents + 1 Orchestrator) Work Together

> **Current Build Status:** In **M0**, we built the **Orchestrator skeleton** (`src/index.js`), MongoDB state/audit layer, LangChain/LangGraph core, and Telegram/Google plumbing. The **9 worker agents** are built across **M1–M5**.

---

## Combined Multi-Agent Collaboration Diagram

Notice the golden rule: **Agents do NOT call each other directly.**
- **Component 10 (Orchestrator)** wakes agents up on schedules and checks daily caps/budgets.
- **MongoDB (`jobs`, `applications`, `emails`, `events`, `runs`)** is the shared relay board—each agent picks up records in one status, finishes its work, and writes the next status.
- **LangGraph** coordinates multi-step reasoning, validation retries, and human-approval pauses inside the AI pipelines.

```mermaid
flowchart TB
    ORCH["10. Macro Orchestrator - Schedules, Caps, LLM Budget, Retries"]
    DB[("MongoDB Shared State: jobs, applications, emails, events, runs")]
    OWNER(["You - Owner on Telegram and Gmail"])

    ORCH -->|"Twice daily"| A1["1. Email Discovery Agent - M2"]
    ORCH -->|"Twice daily"| A2["2. Career Page Agent - M2"]
    A1 -->|"writes: discovered or unmatched"| DB
    A2 -->|"writes: discovered"| DB

    ORCH -->|"New discovered jobs"| A3["3. Extraction Agent - M1"]
    A3 -->|"reads: discovered -> writes: extracted"| DB

    A3 -->|"LangGraph Step"| A4["4. Hybrid Matching Agent - M1"]
    A4 -->|"reads: extracted -> writes: matched, filtered, or low_match"| DB

    A4 -->|"LangGraph Step when score >= 70"| A5["5. Resume + Validator Agent - M1"]
    A5 -->|"reads: matched -> PDF to Drive -> writes: resume_ready"| DB

    DB -->|"status: resume_ready"| A9["9. Notification Agent - M0 and M6"]
    A9 -->|"sends Approve or Skip card"| OWNER
    OWNER -->|"taps Approve -> writes: approved"| DB

    ORCH -->|"New approved jobs"| A6["6. Application Prep Agent - M3"]
    A6 -->|"reads: approved -> writes: prepared or needs_manual"| DB
    A6 -->|"sends package via Agent 9"| A9
    OWNER -->|"applies manually + confirms Applied"| DB

    ORCH -->|"Every 15 mins"| A7["7. Gmail Monitoring Agent - M4"]
    A7 -->|"reads inbox -> updates: interview, offer, rejected, info_requested"| DB

    ORCH -->|"On interview invite or 7-day silence"| A8["8. Scheduling and Follow-up Agent - M5"]
    A8 -->|"checks Calendar + creates Gmail Draft -> notifies via Agent 9"| A9
    A8 -->|"logs draft event"| DB

    DB -->|"daily stats, skill gaps, errors"| A9
    A9 -->|"Daily Summary + Health Alerts"| OWNER
```

---

## Quick Roster: All 9 Agents + 1 Orchestrator

| # | Component | Milestone | Reads | Writes / Outputs |
|---|---|---|---|---|
| **1** | **Email Discovery Agent** | M2 | Gmail job alerts (LinkedIn, Indeed, Naukri) | `jobs` (`discovered`) or `unmatched` |
| **2** | **Career Page Agent** | M2 | Greenhouse, Lever, JSON-LD + `robots.txt` | `jobs` (`discovered`) |
| **3** | **Extraction Agent** | M1 | `jobs` (`discovered`) | `jobs` (`extracted`) via Groq + Zod |
| **4** | **Hybrid Matching Agent** | M1 | `jobs` (`extracted`) + `master_profile.json` | `matched`, `filtered`, or `low_match` |
| **5** | **Resume + Validator Agent** | M1 | `jobs` (`matched`) + RAG profile items | Validated PDF on Drive (`resume_ready`) |
| **6** | **Application Prep Agent** | M3 | `jobs` (`approved`) | Apply package (`prepared` or `needs_manual`) |
| **7** | **Gmail Monitoring Agent** | M4 | New Gmail replies + `applications` | Updated status (`interview`, `offer`, `rejected`, etc.) |
| **8** | **Scheduling & Follow-up Agent** | M5 | `interview` invites + 7-day silent apps + Calendar | Gmail Drafts only (never auto-sent) |
| **9** | **Notification Agent** | M0 / M6 | DB status changes, drafts, failures | Telegram buttons/alerts + Daily Gmail/Telegram summary |
| **10** | **Macro Orchestrator** | M0 / M6 | `config.json` schedules, caps, budgets | Triggers 1–9, catches missed runs, logs `runs`/`events` |

