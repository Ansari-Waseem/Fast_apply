# Concept Note M4: Inbox Intelligence, Confidence Thresholds & Idempotent Polling

## What We Built
In Milestone 4, we built **Agent 7 (Gmail Monitoring Agent)** (`src/agents/monitoring.js`) and wired it to poll every 15 minutes (`src/index.js`):
1. **Idempotent Inbox Polling (`src/services/google.js`):** Fetches recent non-alert inbox messages and checks `emails.messageId` before doing any AI work—so no email is ever classified twice.
2. **Structured Email Classifier:** Uses `generateStructured(EmailClassificationSchema, prompt)` to classify each email into `interview_invite`, `offer`, `info_request`, `rejection`, `acknowledgement`, or `unrelated`, extracting company, role, recruiter contact, and proposed interview dates.
3. **Confidence-Gated Application Matcher:** Matches emails to active `applications` using `threadId`, recruiter email, company domain, and title overlap.
4. **Urgent Alerts & Unmatched Safety Net:** Updates `applications.status`, fires instant Telegram alerts for interviews/offers/info requests, and routes low-confidence emails (`< 0.70`) to `unmatched` so you decide instead of the AI guessing.

---

## Why It Matters (Real-World AI Problems Solved)
1. **Why separate classification from entity matching?** An LLM is great at reading messy prose (*"Let's chat next Tuesday"* → `interview_invite`), while deterministic scoring (`threadId`, sender domain, normalized company name) is much more reliable and auditable for linking that email to the right database record.
2. **Why a confidence threshold (`0.70`)?** A false update (e.g., marking the wrong company as `rejected`!) is worse than asking the user. When confidence is below `0.70`, the system refuses to guess and puts it in `unmatched`.

---

## Simple Analogy: The Front-Desk Receptionist
- **Idempotency (`messageId`):** Stamping **"LOGGED"** on every envelope as soon as it arrives so nobody reads the same letter twice.
- **Classifier:** Sorting mail into labeled trays (*Interviews*, *Offers*, *Rejections*, *Spam/Unrelated*).
- **Confidence Gate:** If a letter has no company letterhead (`alex99@gmail.com`), the receptionist doesn't guess which folder it belongs in—they hand it to you directly (`unmatched`).
