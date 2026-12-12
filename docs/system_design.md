# System Design Whiteboard: Multi-Agent Job Application Automation

This is a whiteboard-style breakdown (like an Excalidraw / system design interview walkthrough) showing **every major and minor part** of the system and how data flows through it.

---

## 0. Complete End-to-End Combined Flowchart (One View)

Trace one job from **startup** all the way through **discovery, AI scoring, truthful PDF resume, Telegram approval, applying, recruiter email monitoring, calendar drafts, and daily summary**:

```mermaid
flowchart TD
    BOOT["1. Boot and Safety: Load .env + Validate config.json via Zod + Pino Redaction"] --> ORCH["2. Macro Orchestrator: node-cron + Startup Catch-up + Daily LLM Budget"]
    ORCH --> DB[("MongoDB: Single Source of Truth")]

    %% Discovery
    ORCH -->|"Twice Daily"| DISC1["3A. Email Discovery: Read LinkedIn, Indeed, Naukri Gmail Alerts"]
    ORCH -->|"Twice Daily"| DISC2["3B. Career Page Agent: Robots.txt + Greenhouse, Lever, JSON-LD"]
    DISC1 -->|"Unparseable email"| UNM1["Unmatched Queue + Alert Owner"]
    DISC1 --> DEDUPE{"4. Dedupe Check via dedupeKey"}
    DISC2 --> DEDUPE
    DEDUPE -->|"Already seen"| SDUP["Status: duplicate"]
    DEDUPE -->|"New job"| EXT["5. Extraction Agent: LangChain + Zod Schema"]

    %% Matching & RAG
    EXT --> FILT{"6. Stage 1 Rules Filter: Title, Location, Blacklist, Recency"}
    FILT -->|"Fails"| SFILT["Status: filtered"]
    FILT -->|"Passes"| MATCH["7. Stage 2 Hybrid Match: Skill Overlap + Embeddings"]
    MATCH --> BORD{"Borderline 55 to 75?"}
    BORD -->|"Yes"| LLM_R["Groq Short Rationale"]
    BORD -->|"No"| SCORE{"Score >= 70?"}
    LLM_R --> SCORE
    SCORE -->|"No"| SLOW["Status: low_match"]

    %% Resume + Validator
    SCORE -->|"Yes"| RAG["8A. RAG: Retrieve Top-K Items from master_profile.json"]
    RAG --> TAILOR["8B. Resume Agent: Pick Item IDs + Reword Bullets"]
    TAILOR --> VAL{"8C. Truthfulness Validator: Verify Skills, Numbers, Dates, Employers"}
    VAL -->|"Fake fact detected"| RETRY{"Retries Left?"}
    RETRY -->|"Yes: error feedback"| TAILOR
    RETRY -->|"No"| SMAN1["Status: needs_manual + Alert"]
    VAL -->|"100% Truthful"| PDF["9. Playwright HTML to PDF + Upload to Google Drive"]

    %% HITL Approval & Apply
    PDF --> TG1["10. Telegram Card: Score + PDF Link + Approve or Skip"]
    TG1 -->|"Tap Skip"| SSKIP["Status: skipped"]
    TG1 -->|"Over Daily Cap"| SCAP["Status: queued_cap - Next Day"]
    TG1 -->|"Tap Approve"| PREP["11. App Prep: Grounded Q and A + Login or Captcha Check"]
    PREP -->|"Login Wall or Captcha"| SMAN2["Status: needs_manual - Hand to Owner"]
    PREP -->|"Clean Link"| APPLY["12. Owner Applies Manually + Taps Applied in Telegram"]
    APPLY --> APPDB[("Save Unique Record in applications Collection")]

    %% Post-Apply Monitoring & Drafts
    ORCH -->|"Every 15 Mins"| MON["13. Gmail Monitor: Idempotent Poll via messageId"]
    MON --> CLASS["14. Classify Email + Match to Application"]
    CLASS -->|"Low Confidence"| UNM2["Unmatched Email Queue + Telegram Alert"]
    CLASS -->|"Rejection or Ack"| UPD["Update Status: under_review or rejected"]
    CLASS -->|"Offer or Info Request"| URG["Update Status + Instant Telegram Alert"]
    CLASS -->|"Interview Invite"| CAL["15A. Tool Call: Check Google Calendar Free/Busy"]
    ORCH -->|"7 Days Silence"| FUP["15B. Trigger Follow-up Draft - Max 2"]
    CAL --> DRAFT["16. Tool Call: Create Gmail Draft Only - Never Auto-Send"]
    FUP --> DRAFT
    DRAFT --> TG2["17. Telegram Draft Preview for Owner Approval"]

    %% Daily Summary & Health
    ORCH -->|"9 PM Daily + Repeated Errors"| SUM["18. Daily Summary + Skill Gaps + Failures to Telegram and Gmail"]
```

---

## 1. Big Picture Architecture (All 10 Components + Infra)

Think of the system in **4 horizontal layers**:
1. **Boot & Safety Layer:** Validates `config.json` + `.env`, masks secrets in logs, and runs the **Macro Orchestrator** (`node-cron` + startup catch-up).
2. **9 Decoupled Worker Agents:** Agents never call each other directly—they read a status from MongoDB, do one job, and write the next status.
3. **AI & Browser Engine:** LangChain (`generateStructured` + `MockLLM`), LangGraph workflows, Embeddings (RAG), and Playwright (HTML → PDF).
4. **Storage & Human Channels:** MongoDB (single source of truth), Telegram (Approve/Skip/Applied), and Google OAuth (Gmail, Drive, Calendar).

```mermaid
flowchart TB
    subgraph BOOT["Layer 1: Boot, Config and Safety"]
        ENV["Secrets in .env + config.json"]
        ZOD["Zod Config Validator"]
        PINO["Pino Logger with Redaction"]
        ORCH["10. Macro Orchestrator - node-cron and Catch-up"]
        ENV --> ZOD --> ORCH
        PINO -.-> ORCH
    end

    subgraph AGENTS["Layer 2: 9 Specialized Worker Agents"]
        subgraph DISC["Discovery - M2"]
            A1["1. Email Discovery - Gmail Alerts"]
            A2["2. Career Page Agent - Greenhouse, Lever, JSON-LD"]
        end
        subgraph CORE["AI Core - M1 and M3"]
            A3["3. Extraction Agent"]
            A4["4. Hybrid Matching Agent"]
            A5["5. Resume + Truthfulness Validator"]
            A6["6. Application Prep Agent"]
        end
        subgraph POST["Tracking and Comms - M4 to M6"]
            A7["7. Gmail Monitoring Agent"]
            A8["8. Scheduling and Follow-up Agent"]
            A9["9. Notification Agent"]
        end
    end

    subgraph INFRA["Layer 3: AI Core, Database and External Tools"]
        DB[("MongoDB: jobs, applications, emails, events, runs")]
        LLM["LangChain Gateway: Groq Free Tier or MockLLM"]
        PDF["Playwright HTML to PDF"]
        TG["Telegram Bot - Long Polling"]
        GOOG["Google OAuth: Gmail, Drive, Calendar"]
    end

    ORCH --> A1 & A2 & A3 & A4 & A5 & A6 & A7 & A8 & A9
    A1 & A2 --> DB
    A3 & A4 & A5 --> LLM
    A5 --> PDF --> GOOG
    A3 & A4 & A5 & A6 & A7 & A8 --> DB
    A7 & A8 --> LLM
    A7 & A8 --> GOOG
    A9 --> TG
    A9 --> GOOG
    TG --> DB
```

**Why this matters in interviews:**
- **No agent-to-agent spaghetti:** Because MongoDB is the shared state board, if the PC turns off mid-run, nothing gets lost or duplicated.
- **Cost & rate-limit shield:** The Orchestrator enforces daily LLM budgets and application caps before any agent wakes up.

---

## 2. Inside the AI Brain: LangGraph Job & Truthful Resume Pipeline

This is the **micro-orchestration** inside Milestones M1 and M3. Notice how **cheap deterministic code** runs before expensive AI calls, and how the **Truthfulness Validator** creates a self-correcting loop:

```mermaid
flowchart TD
    START(["discovered Job Raw Text"]) --> EXT["3. Extraction Node: LangChain + Zod Schema"]
    EXT -->|"Schema Retry if invalid"| EXT
    EXT --> FILT{"Stage 1 Rules Filter: Title, Location, Recency, Blacklist"}
    FILT -->|"Fails rules"| S_FILT["Status: filtered"]
    FILT -->|"Passes rules"| MATCH["Stage 2 Hybrid Score: Skill Overlap + RAG Embeddings"]
    MATCH --> BORD{"Borderline Score 55 to 75?"}
    BORD -->|"Yes"| LLM_R["LLM Short Rationale"]
    BORD -->|"No"| THRESH{"Score >= 70?"}
    LLM_R --> THRESH
    THRESH -->|"No"| S_LOW["Status: low_match"]
    THRESH -->|"Yes"| RAG["5A. RAG: Retrieve Top-K Items from master_profile.json"]
    RAG --> TAILOR["5B. Resume Agent: Pick Item IDs + Reword Bullets"]
    TAILOR --> VAL{"5C. Deterministic Truthfulness Validator"}
    VAL -->|"Fake skill, number, date, or employer"| RETRY{"Retries Left?"}
    RETRY -->|"Yes: send error feedback"| TAILOR
    RETRY -->|"No"| S_FAIL["Status: needs_manual + Alert Owner"]
    VAL -->|"100% Verified Truthful"| RENDER["Playwright HTML to PDF + Upload to Drive"]
    RENDER --> HITL["Telegram Card: Approve or Skip Pause"]
    HITL -->|"Owner clicks Skip"| S_SKIP["Status: skipped"]
    HITL -->|"Owner clicks Approve"| PREP["6. App Prep: Q and A + Login or Captcha Check"]
    PREP -->|"Captcha or Login Wall"| S_MAN["Status: needs_manual"]
    PREP -->|"Clean Link"| S_PREP["Status: prepared - Owner Applies"]
```

**Key AI Engineering Takeaways:**
- **Hybrid Matching:** Rules filter out junk for Rs 0; Embeddings capture semantic similarity; the LLM is only called on borderline cases.
- **Hallucination Guardrail:** The LLM never invents a resume from scratch—it references verified IDs, and deterministic code blocks any ungrounded fact before Playwright ever generates a PDF.

---

## 3. Job & Application Lifecycle State Machine

Every job in MongoDB moves cleanly through one of these states—nothing ever disappears silently:

```mermaid
stateDiagram-v2
    [*] --> discovered: Gmail alert or Career Page
    discovered --> duplicate: dedupeKey exists
    discovered --> extracted: Zod extraction ok
    discovered --> failed: max retries exceeded

    extracted --> filtered: failed config rules
    extracted --> low_match: score below 70
    extracted --> matched: score 70 or above

    matched --> resume_ready: validator + PDF + Drive ok
    matched --> needs_manual: validator failed max retries

    resume_ready --> awaiting_approval: Telegram card sent
    awaiting_approval --> skipped: Owner tapped Skip
    awaiting_approval --> queued_cap: Daily cap reached
    awaiting_approval --> approved: Owner tapped Approve

    approved --> needs_manual: Login wall or Captcha
    approved --> prepared: Apply package ready
    prepared --> applied: Owner confirmed in Telegram

    applied --> under_review: Acknowledgement email
    applied --> info_requested: Recruiter asked info
    applied --> interview: Interview invite email
    applied --> offer: Offer email
    applied --> rejected: Rejection email
```

---

## 4. Human-in-the-Loop & Recruiter Reply Flow (M4 & M5)

Nothing irreversible (submitting a form or sending an email) ever runs automatically. Look at where **You (Owner)** sit in the loop:

```mermaid
sequenceDiagram
    actor Owner as You (Telegram and Gmail)
    participant Orch as Macro Orchestrator
    participant Mon as 7. Gmail Monitor (LLM)
    participant Sch as 8. Scheduler (LangGraph Tools)
    participant Google as Gmail and Calendar APIs
    participant DB as MongoDB

    loop Every 15 Minutes
        Orch->>Mon: Poll new inbox messages
        Mon->>Google: Read new emails (gmail.readonly)
        Mon->>DB: Check unique messageId (skip if seen)
        Mon->>Mon: Classify email + match to application
        alt Low confidence match
            Mon->>DB: Save to unmatched queue
            Mon->>Owner: Telegram alert to review unmatched email
        else Interview invite matched
            Mon->>DB: Update application status to interview
            Mon->>Sch: Trigger scheduling draft
            Sch->>Google: Tool 1 - Check Calendar free/busy slots
            Sch->>Google: Tool 2 - Create Gmail Draft reply (gmail.compose)
            Sch->>Owner: Telegram alert with slots + Draft preview
            Note over Owner,Google: System NEVER calls gmail.send without Owner approval
        end
    end
```

---

### Summary of Every Major & Minor Piece
- **Major Engines:** Macro Orchestrator (`node-cron`), LangChain (`generateStructured`), LangGraph (`StateGraph`), MongoDB (6 collections), Groq LLM, Embeddings (RAG), Playwright (PDF).
- **Minor Guardrails (what makes it production-grade):** `dedupeKey` unique index, `applications.jobId` unique index, `emails.messageId` unique index, Pino secret/resume redaction, `robots.txt` check, CAPTCHA `needs_manual` handoff, daily LLM token/call budget, `queued_cap` priority queue, and `evals/` golden + adversarial test suites.
