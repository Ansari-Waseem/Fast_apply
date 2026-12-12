# Concept Note M1: Vertical Slice — RAG, Hybrid Matching & Anti-Hallucination Guardrails

## What We Built
In Milestone 1, we built the core AI pipeline that takes a raw job description and turns it into a **verified truthful PDF resume** ready for your Telegram approval:
1. **Master Profile Schema & Embeddings (`src/profile/schema.js`, `src/llm/embeddings.js`):** Every skill, experience bullet, project, and degree gets a unique `id`. Local embeddings (`@huggingface/transformers` or `MockEmbeddings` in tests) rank which profile bullets are semantically closest to a job (RAG).
2. **Agent 3 — Extraction (`src/agents/extraction.js`):** Uses `generateStructured(JobExtractionSchema, rawText)` to turn messy job text into clean JSON fields.
3. **Agent 4 — Hybrid Matching (`src/agents/matching.js`):** Runs cheap deterministic rules first (`recencyDays`, blacklist, location), then calculates a weighted score (`Skill Overlap 60 + Semantic Embeddings 25 + Experience 15`), and only asks Groq for a short rationale on borderline scores (`55–75`).
4. **Agent 5 — Resume Tailoring + Truthfulness Validator (`src/agents/resume.js`, `src/validators/resumeValidator.js`):** Tailors wording using verified IDs, then deterministic code blocks **any** invented skill, number/metric, employer, date, ID, or degree.
5. **LangGraph Pipeline + Playwright PDF + Drive + Telegram (`src/graphs/jobPipelineGraph.js`, `src/services/pdf.js`, `google.js`, `telegram.js`):** Wires `extract → match → tailor ↔ validate` with an automatic self-correction retry loop, renders clean HTML → PDF via Playwright, uploads to Google Drive, and sends a Telegram approval card.

---

## Why It Matters (Real-World AI Problems Solved)
1. **Why Hybrid Matching instead of pure LLM scoring?** Calling an LLM on every job wastes free-tier quota and money. Cheap code filters eliminate junk for Rs 0, embeddings catch synonyms (`REST APIs` vs `backend services`), and the LLM is reserved for borderline calls.
2. **Why a deterministic Validator?** Even strong LLMs occasionally hallucinate a skill from the job description (*"Oh, the JD wants Kubernetes, let me sprinkle Kubernetes into their bullet"*). Prompting alone ("please don't lie") is **not** a guardrail—code verification against `master_profile.json` guarantees zero fake resumes ever ship.
3. **Why LangGraph's retry loop?** When the validator catches a mistake, instead of crashing, LangGraph feeds the exact error back to the Resume Agent so it self-corrects automatically—and stops safely (`needs_manual`) if retries run out.

---

## Simple Analogy: The Strict Museum Curator
- **RAG (`embeddings.js`):** The **archivist** who pulls the most relevant verified artifacts out of the museum vault (`master_profile.json`) for today's exhibition.
- **Resume Agent:** The **writer** who writes an engaging plaque for each artifact.
- **Truthfulness Validator:** The **fact-checking curator** holding the original catalog—if the writer mentions a date, number, or material not in the catalog, the curator sends the plaque back to be rewritten before it ever goes to print (**Playwright PDF**).
