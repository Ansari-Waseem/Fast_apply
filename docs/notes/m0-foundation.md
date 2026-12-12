# Concept Note M0: Building the AI Engine Room (Foundation)

## What We Built
In Milestone 0, we built the core foundation that every future agent relies on:
1. **Fail-fast config & secrets** (`config.json` + `.env` validated by `zod` in `src/config/`)
2. **Database & audit trail** (`MongoDB` connection, unique indexes, `runs`, and append-only `events` in `src/db/`)
3. **Safe logging** (`pino` with automatic redaction of API keys, tokens, and full resume text in `src/utils/logger.js`)
4. **Unified LLM Gateway** (`generateStructured(schema, prompt)` using `@langchain/core` + `@langchain/groq` + `MockLLM` in `src/llm/index.js`)
5. **Stateful Agent Graph Smoke Test** (`@langchain/langgraph` in `src/graphs/smokeGraph.js`)
6. **Human-in-the-Loop & Google OAuth plumbing** (Telegram inline buttons via `grammy` in `src/services/telegram.js` and least-privilege Google OAuth in `src/services/google.js`)

---

## Why It Matters (The Real-World Problem)
Most beginner AI projects put raw `fetch()` calls and prompt strings directly inside business logic. In production, that breaks immediately:
- A tiny typo in config wastes API quota or crashes hours into a run.
- LLMs return chatty paragraphs instead of clean JSON.
- Without a `MockLLM`, you cannot test code without spending API quota or needing internet access.
- Without `runs` and `events`, when something fails at 3 AM, you have no idea what happened.
- Printing full payloads in logs leaks user PII (resumes, emails) and secret keys.

---

## How It Works — Simple Analogy

Think of this system like a **commercial kitchen**:
- **Zod Config (`src/config/`):** The **morning checklist** before opening. If the fridge temperature or oven settings are invalid, you stop *before* cooking.
- **MongoDB `runs` & `events` (`src/db/`):** The **kitchen order ticket board and security camera**. Every dish (job) has a clear status, and every action is recorded so nobody cooks the same order twice.
- **Pino Redaction (`src/utils/logger.js`):** A **receipt printer that masks credit card numbers** (`****1234`), so debugging never exposes secrets or private resumes.
- **`generateStructured` + `MockLLM` (`src/llm/`):** A **standardized food processor with a practice mode**. Whether Groq, Gemini, or a local model is plugged in, every agent receives the exact same clean JSON shape—and `MockLLM` lets us test recipes at zero cost.
- **LangGraph (`src/graphs/`):** The **recipe flowchart with quality checks**. Instead of a blind straight line, the graph can branch (`relevant` vs `ignore`) and loop back if a check fails.
- **Telegram & Least-Privilege Google OAuth (`src/services/`):** A **waiter asking for your confirmation** before serving (`Approve`/`Skip`) and a **valet key** that only opens the specific Gmail/Drive permissions needed.
