# Concept Note M2: Job Discovery, Deduplication & Rate-Limited Orchestration

## What We Built
In Milestone 2, we built the automated discovery pipeline that brings jobs into MongoDB safely:
1. **Canonical URL + `dedupeKey` (`src/utils/dedupe.js`, `src/db/jobs.js`):** Strips tracking tags (`utm_*`, `trk`, `refId`) and hashes `(company + title + location + canonicalUrl)` so the same job arriving from two different emails is caught as a `duplicate`.
2. **Agent 1 — Email Discovery (`src/agents/emailDiscovery.js`):** Parses LinkedIn, Indeed, and Naukri job-alert emails from Gmail deterministically using Cheerio (Rs 0 LLM calls!). Unparseable emails are routed to an `unmatched` list rather than dropped silently.
3. **Agent 2 — Career Page Discovery (`src/agents/careerPage.js`, `src/utils/robots.js`):** Checks `robots.txt` per domain, queries public **Greenhouse** and **Lever** JSON APIs, or extracts `<script type="application/ld+json">` (`JobPosting`) from general career pages.
4. **Agent 10 — Macro Orchestrator (`src/agents/orchestrator.js`, `src/index.js`):** Ties Discovery → M1 LangGraph pipeline together on `node-cron`, retries transient errors with exponential backoff, and stops cleanly if the daily LLM call budget runs out.

---

## Why It Matters (Real-World Problems Solved)
1. **Cheap code before expensive AI:** Parsing 50 alert emails with an LLM burns tokens and hits TPM rate limits fast. Deterministic HTML parsing handles standard digests in milliseconds for **Rs 0**, saving Groq calls for extraction and borderline matching.
2. **Idempotency everywhere:** Storing processed `messageId`s in `emails` and unique `dedupeKey`s in `jobs` guarantees that running Discovery twice (or restarting after a crash) produces **zero duplicates**.
3. **No silent failures:** When LinkedIn changes an email template, your parser doesn't crash the whole app or lose jobs quietly—the email is logged in `unmatched` so you see it immediately.

---

## Simple Analogy: The Mailroom Sorting Desk
- **Email & Career Page Agents:** Two **mailroom clerks** opening envelopes (Gmail alerts + public company boards) and ignoring junk/footer links.
- **`dedupeKey`:** A **fingerprint scanner**—if the same job flyer arrives twice with different colored stamps (`?utm_source=...`), the scanner recognizes it immediately and stamps `DUPLICATE`.
- **`unmatched` Tray:** A **special review basket** for envelopes with weird handwriting—never thrown in the trash!
- **Orchestrator:** The **floor manager** watching the daily budget clock so the team never overspends API quota.
