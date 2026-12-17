import { z } from "zod";
import { setAgentLiveState } from "../ui/telemetry.js";

export const ApplicationPrepSchema = z.object({
  whyGoodFit: z.string().min(1),
  relevantProjectSummary: z.string().min(1),
  experienceAndLocation: z.string().min(1),
  interviewPrep: z
    .object({
      reviseTopics: z.array(z.string()).default([]),
      gapTopics: z.array(z.string()).default([]),
      likelyQuestions: z.array(z.string()).default([]),
      projectToPitch: z.string().default(""),
    })
    .optional()
    .default({
      reviseTopics: [],
      gapTopics: [],
      likelyQuestions: [],
      projectToPitch: "",
    }),
});

const CAPTCHA_RE =
  /g-recaptcha|recaptcha\/api|hcaptcha\.com|cf-turnstile|verify you are human|are you a robot|attention required!\s*\|\s*cloudflare/i;

const LOGIN_URL_RE =
  /\/uas\/login|\/authwall|\/nlogin|\/signin\b|\/login\b|accounts\.google\.com/i;

const LOGIN_HTML_RE =
  /sign in to apply|log in to apply|sign in to view|join linkedin to apply|create an account to apply/i;

/**
 * Inspects HTTP status, final redirected URL, and HTML snippet for login walls or CAPTCHAs.
 * Never bypasses gates—flags them for safe owner handoff (`needs_manual`).
 */
export function detectApplyGateSignals({ status = 200, finalUrl = "", html = "" }) {
  if (status === 401 || status === 403) {
    return { accessible: false, gateReason: `http_${status}_gate` };
  }

  if (CAPTCHA_RE.test(html)) {
    return { accessible: false, gateReason: "captcha_detected" };
  }

  if (LOGIN_URL_RE.test(finalUrl) || LOGIN_HTML_RE.test(html)) {
    return { accessible: false, gateReason: "login_wall" };
  }

  return { accessible: true, gateReason: null };
}

/**
 * Lightly fetches the apply URL to detect login walls or CAPTCHAs before prepping answers.
 */
export async function checkApplyPageAccess(
  applyUrl,
  { fetchFn = globalThis.fetch, timeoutMs = 6000 } = {}
) {
  if (!applyUrl) {
    return { accessible: false, gateReason: "missing_apply_url" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchFn(applyUrl, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: { "User-Agent": "JobApplyAutomation/1.0" },
    });
    const html = typeof res.text === "function" ? await res.text() : "";
    return detectApplyGateSignals({
      status: res.status,
      finalUrl: res.url ?? applyUrl,
      html: html.slice(0, 30000),
    });
  } catch {
    return { accessible: false, gateReason: "page_unreachable" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Agent 6: Application Prep Agent (approved -> prepared | needs_manual).
 * Detects login walls/CAPTCHAs and builds profile-grounded answers + apply package.
 */
export async function runApplicationPrepAgent({
  job,
  profile,
  llmClient,
  auditStore = null,
  fetchFn = globalThis.fetch,
  logger = null,
  mockResponse = null,
}) {
  if (!job?.jobId) {
    throw new Error("Application Prep Agent requires job.jobId.");
  }
  setAgentLiveState("application_prep", "running", `preparing ${job.company ?? "apply package"}`);

  const access = await checkApplyPageAccess(job.applyUrl, { fetchFn });
  if (!access.accessible) {
    await auditStore?.logEvent({
      entityType: "job",
      entityId: job.jobId,
      action: "apply_page_needs_manual",
      actor: "application_prep_agent",
      details: { gateReason: access.gateReason, applyUrl: job.applyUrl ?? null },
    });

    logger?.warn(
      { jobId: job.jobId, gateReason: access.gateReason },
      "Apply page gated; marking needs_manual"
    );
    setAgentLiveState("application_prep", "done", "needs_manual");

    return {
      status: "needs_manual",
      gateReason: access.gateReason,
      prepPackage: {
        applyUrl: job.applyUrl ?? null,
        resumeDriveUrl: job.resumeDriveUrl ?? null,
        answers: null,
      },
    };
  }

  const company = job.extracted?.company ?? job.company ?? "Company";
  const title = job.extracted?.title ?? job.title ?? "Role";
  const reqSkills = job.extracted?.requiredSkills ?? job.requiredSkills ?? [];
  const missingSkills = job.matchDetails?.breakdown?.missingSkills ?? [];

  const prompt = [
    "Answer common job application questions AND create a crisp 10-minute interview cheat sheet by returning structured JSON strictly grounded in master_profile:",
    "- whyGoodFit: 2 concise sentences explaining fit based only on profile skills/projects.",
    "- relevantProjectSummary: 1-2 sentences highlighting the single most relevant project from master_profile.",
    "- experienceAndLocation: 1 short sentence stating exact yearsOfExperience and location from master_profile.",
    "- interviewPrep:",
    "  * reviseTopics: 4-5 short bullet topics from the JD stack to revise 10 minutes before the interview.",
    "  * gapTopics: 1-3 short brush-up topics for missing/adjacent skills (empty array if none).",
    "  * likelyQuestions: 3 short likely interview questions for this role.",
    "  * projectToPitch: 1 sentence naming the best verified project from master_profile to explain.",
    "STRICT RULES: Never invent years of experience, notice period, salary, or skills not in master_profile.",
    "",
    `TARGET ROLE: ${title} at ${company}`,
    `REQUIRED SKILLS: ${reqSkills.join(", ") || "See job summary"}`,
    `MISSING / BRUSH-UP SKILLS: ${missingSkills.join(", ") || "None"}`,
    "",
    "MASTER PROFILE:",
    JSON.stringify({
      name: profile.basics.fullName,
      headline: profile.basics.headline,
      location: profile.basics.location,
      yearsOfExperience: profile.basics.yearsOfExperience,
      summary: profile.basics.summary,
      skills: profile.skills.map((s) => s.name),
      experience: profile.experience.map((e) => ({
        title: e.title,
        company: e.company,
        startDate: e.startDate,
        endDate: e.endDate,
      })),
      projects: profile.projects.map((p) => ({ name: p.name, summary: p.summary })),
    }),
  ].join("\n");

  const defaultMock = {
    whyGoodFit: `${profile.basics.headline} with ${profile.basics.yearsOfExperience} years of experience building Node.js, React, MongoDB, and AI agent workflows relevant to ${title}.`,
    relevantProjectSummary:
      profile.projects?.[0]?.summary ?? profile.basics.summary,
    experienceAndLocation: `${profile.basics.yearsOfExperience} years of experience; based in ${profile.basics.location}.`,
    interviewPrep: {
      reviseTopics: reqSkills.length ? reqSkills.slice(0, 5) : ["Node.js", "REST APIs", "MongoDB", "React"],
      gapTopics: missingSkills.slice(0, 3),
      likelyQuestions: [
        `Walk me through your ${profile.projects?.[0]?.name ?? "key"} architecture.`,
        "How do you handle API validation, errors, and database indexing?",
        "How do you prevent LLM hallucinations in production?",
      ],
      projectToPitch: profile.projects?.[0]?.name ?? profile.basics.headline,
    },
  };

  const answers = await llmClient.generateStructured(ApplicationPrepSchema, prompt, {
    mockResponse: mockResponse ?? (llmClient.provider === "mock" ? defaultMock : undefined),
  });

  await auditStore?.logEvent({
    entityType: "job",
    entityId: job.jobId,
    action: "application_prepared",
    actor: "application_prep_agent",
    details: { company, title },
  });

  logger?.info({ jobId: job.jobId, company, title }, "Application Prep Agent built package");
  setAgentLiveState("application_prep", "done", "application_prepared");

  return {
    status: "prepared",
    gateReason: null,
    prepPackage: {
      applyUrl: job.applyUrl ?? null,
      resumeDriveUrl: job.resumeDriveUrl ?? null,
      answers,
    },
  };
}
