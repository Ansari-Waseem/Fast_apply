# Concept Note M5: Tool Calling, Calendar Free/Busy & Draft-Only Safety

## What We Built
In Milestone 5, we built **Agent 8 (Scheduling & Follow-Up Agent)** (`src/agents/scheduling.js`) powered by a **LangGraph Tool-Calling Workflow** (`src/graphs/commsGraph.js`):
1. **Calendar Free-Slot Finder (`src/utils/calendar.js` + `src/services/google.js`):** Queries `calendar.freebusy.query` (`calendar.readonly` scope) and deterministically computes 2–3 conflict-free weekday interview slots.
2. **LangGraph Tool Calling (`src/graphs/commsGraph.js`):** Defines typed LangChain tools (`check_calendar_slots`, `create_gmail_draft`) using Zod schemas inside a `StateGraph` that branches between `interview_reply` (checks Calendar first) and `follow_up` (skips Calendar).
3. **7-Day Silence Follow-Up Limit (`src/agents/scheduling.js`):** Tracks `lastEmailAt` and `followUps.length`, creating at most `maxFollowUps` (`2`) polite follow-up drafts.
4. **Hard Draft-Only Approval Gate (`sendApprovedGmailDraft` + `hitlRouter.js`):** Emails are **always saved as Gmail Drafts**. Sending is blocked by code unless an explicit owner approval event exists from Telegram (`Send Draft`).

---

## Why It Matters (Real-World AI Problems Solved)
1. **Tool Calling vs. Hallucinated Times:** Never let an LLM guess your availability. Deterministic code reads Google Calendar's real `freebusy` intervals first, and the LLM only formats the verified open slots into polite prose.
2. **Draft-Only Gate for Irreversible Actions:** Sending an email to a recruiter cannot be undone. Separating `createGmailDraft()` from `sendApprovedGmailDraft()` guarantees zero embarrassing or premature emails ever leave your inbox without your review.

---

## Simple Analogy: Writing on Postcards Without Mailing Them
- **Agent 8 + LangGraph Tools:** Your assistant checks your wall calendar (`check_calendar_slots`), writes neat reply/follow-up postcards, and places them in your **Outgoing Drafts Tray** (`create_gmail_draft`)—never dropping a single postcard into the mailbox until you sign off (`Send Draft`).
