import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import { loadConfig } from "../src/config/index.js";
import { loadMasterProfile } from "../src/profile/schema.js";
import { createInMemoryDb, createAuditStore } from "../src/db/audit.js";
import { createJobsRepository } from "../src/db/jobs.js";
import { createApplicationsRepository } from "../src/db/applications.js";
import { createLlmClient } from "../src/llm/index.js";
import { createMockEmbeddings } from "../src/llm/embeddings.js";
import { buildJobPipelineGraph } from "../src/graphs/jobPipelineGraph.js";
import {
  detectApplyGateSignals,
  runApplicationPrepAgent,
} from "../src/agents/applicationPrep.js";
import { dispatchApprovalBatch } from "../src/agents/orchestrator.js";
import { createHitlDecisionHandler } from "../src/services/hitlRouter.js";
import { parseTelegramCallback } from "../src/services/telegram.js";
import { buildDefaultTailoredFromProfile } from "../src/agents/resume.js";

const profile = loadMasterProfile(path.resolve("profile/master_profile.example.json"));
const baseConfig = loadConfig({
  configPath: path.resolve("config.json"),
  envOverride: { NODE_ENV: "test" },
});
baseConfig.matching = {
  ...baseConfig.matching,
  preferredTitles: [],
  preferredLocations: [],
  remotePreference: "any",
  blacklistedCompanies: [],
};

describe("M3 Application Prep, Cap Queue & Tracking", () => {
  it("parses both decision and applied Telegram callback payloads", () => {
    assert.deepEqual(parseTelegramCallback("decision:approve:job_1"), {
      actionType: "decision",
      decision: "approve",
      entityId: "job_1",
    });
    assert.deepEqual(parseTelegramCallback("applied:confirm:job_1"), {
      actionType: "applied",
      decision: "confirm",
      entityId: "job_1",
    });
    assert.deepEqual(parseTelegramCallback("applied:skip:job_1"), {
      actionType: "applied",
      decision: "skip",
      entityId: "job_1",
    });
    assert.equal(parseTelegramCallback("invalid:payload"), null);
  });

  it("detects login walls and CAPTCHAs cleanly without bypassing them", () => {
    assert.deepEqual(
      detectApplyGateSignals({ status: 403, finalUrl: "https://site.com", html: "" }),
      { accessible: false, gateReason: "http_403_gate" }
    );
    assert.deepEqual(
      detectApplyGateSignals({
        status: 200,
        finalUrl: "https://www.linkedin.com/uas/login",
        html: "<form>Sign in to apply</form>",
      }),
      { accessible: false, gateReason: "login_wall" }
    );
    assert.deepEqual(
      detectApplyGateSignals({
        status: 200,
        finalUrl: "https://boards.greenhouse.io/acme/jobs/1",
        html: '<div class="g-recaptcha" data-sitekey="xyz"></div>',
      }),
      { accessible: false, gateReason: "captcha_detected" }
    );
    assert.deepEqual(
      detectApplyGateSignals({
        status: 200,
        finalUrl: "https://boards.greenhouse.io/acme/jobs/1",
        html: "<h1>Apply for AI Engineer</h1><form><input name='name' /></form>",
      }),
      { accessible: true, gateReason: null }
    );
  });

  it("marks needs_manual when apply page has CAPTCHA and prepares Q&A on clean page", async () => {
    const db = createInMemoryDb();
    const auditStore = createAuditStore(db);
    const llm = createLlmClient({ provider: "mock" });

    const gatedRes = await runApplicationPrepAgent({
      job: {
        jobId: "job_captcha",
        company: "CloudCo",
        title: "AI Engineer",
        applyUrl: "https://example.com/apply",
      },
      profile,
      llmClient: llm,
      auditStore,
      fetchFn: async () => ({
        status: 200,
        url: "https://example.com/apply",
        text: async () => "<html>Please verify you are human (cf-turnstile)</html>",
      }),
    });
    assert.equal(gatedRes.status, "needs_manual");
    assert.equal(gatedRes.gateReason, "captcha_detected");

    const cleanRes = await runApplicationPrepAgent({
      job: {
        jobId: "job_clean",
        company: "NovaAI",
        title: "AI Engineer",
        applyUrl: "https://boards.greenhouse.io/novaai/jobs/1",
        resumeDriveUrl: "https://drive.google.com/file/d/abc/view",
      },
      profile,
      llmClient: llm,
      auditStore,
      fetchFn: async () => ({
        status: 200,
        url: "https://boards.greenhouse.io/novaai/jobs/1",
        text: async () => "<html><h1>Apply</h1></html>",
      }),
    });
    assert.equal(cleanRes.status, "prepared");
    assert.ok(cleanRes.prepPackage.answers.whyGoodFit.length > 10);
    assert.ok(cleanRes.prepPackage.answers.interviewPrep.reviseTopics.length > 0);
    assert.ok(cleanRes.prepPackage.answers.interviewPrep.likelyQuestions.length > 0);
  });

  it("dispatches highest-score jobs first up to dailyApplications cap and queues overflow", async () => {
    const db = createInMemoryDb();
    const auditStore = createAuditStore(db);
    const jobsRepo = createJobsRepository(db);
    const applicationsRepo = createApplicationsRepository(db, { jobsRepo, auditStore });

    const scores = [
      { jobId: "j_72", score: 72 },
      { jobId: "j_95", score: 95 },
      { jobId: "j_80", score: 80 },
      { jobId: "j_88", score: 88 },
    ];

    for (const s of scores) {
      await jobsRepo.upsertDiscoveredJob({
        jobId: s.jobId,
        source: "manual",
        company: `Co_${s.score}`,
        title: "AI Engineer",
        applyUrl: `https://example.com/jobs/${s.jobId}`,
      });
      await jobsRepo.updateJobState(s.jobId, {
        status: "resume_ready",
        matchScore: s.score,
      });
    }

    const dispatchedIds = [];
    const mockTelegram = {
      async sendJobMatchCard({ jobId }) {
        dispatchedIds.push(jobId);
      },
    };

    const config = structuredClone(baseConfig);
    config.caps.dailyApplications = 2;

    const res = await dispatchApprovalBatch({
      config,
      jobsRepo,
      applicationsRepo,
      auditStore,
      telegramService: mockTelegram,
    });

    assert.equal(res.dispatchedCount, 2);
    assert.equal(res.queuedCapCount, 2);
    assert.deepEqual(dispatchedIds, ["j_95", "j_88"]);

    assert.equal((await jobsRepo.findByJobId("j_95")).status, "awaiting_approval");
    assert.equal((await jobsRepo.findByJobId("j_88")).status, "awaiting_approval");
    assert.equal((await jobsRepo.findByJobId("j_80")).status, "queued_cap");
    assert.equal((await jobsRepo.findByJobId("j_72")).status, "queued_cap");
  });

  it("blocks duplicate applications for the same jobId or dedupeKey", async () => {
    const db = createInMemoryDb();
    const auditStore = createAuditStore(db);
    const jobsRepo = createJobsRepository(db);
    const applicationsRepo = createApplicationsRepository(db, { jobsRepo, auditStore });

    const job1 = (
      await jobsRepo.upsertDiscoveredJob({
        jobId: "job_dup_1",
        dedupeKey: "same_hash_123",
        source: "email:linkedin",
        company: "NovaAI",
        title: "Full Stack AI Engineer",
        applyUrl: "https://example.com/jobs/1",
      })
    ).job;

    const first = await applicationsRepo.createApplication({ job: job1 });
    assert.equal(first.created, true);
    assert.equal(first.duplicate, false);

    // Attempt 2 on exact same jobId
    const second = await applicationsRepo.createApplication({ job: job1 });
    assert.equal(second.created, false);
    assert.equal(second.duplicate, true);

    // Attempt 3 on a different jobId sharing the same dedupeKey
    const third = await applicationsRepo.createApplication({
      job: { ...job1, jobId: "job_dup_2" },
    });
    assert.equal(third.created, false);
    assert.equal(third.duplicate, true);

    const events = await db.collection("events").findAll();
    const blockedCount = events.filter((e) => e.action === "duplicate_application_blocked").length;
    assert.equal(blockedCount, 2);
  });

  it("runs a full M3 pass from discovered job to applied record with owner approvals only", async () => {
    const db = createInMemoryDb();
    const auditStore = createAuditStore(db);
    const jobsRepo = createJobsRepository(db);
    const applicationsRepo = createApplicationsRepository(db, { jobsRepo, auditStore });
    const embeddings = createMockEmbeddings();

    const llm = createLlmClient({
      provider: "mock",
      responder: ({ prompt }) => {
        if (prompt.includes("Extract structured job")) {
          return {
            company: "NovaAI Labs",
            title: "Full Stack AI Engineer",
            description: "Build Node.js, MongoDB, LangChain, LangGraph, React APIs.",
            requiredSkills: ["Node.js", "MongoDB", "LangChain", "LangGraph", "React"],
            niceToHaveSkills: [],
            minExperienceYears: 1,
            maxExperienceYears: 3,
            location: "Remote",
            employmentType: "full_time",
            remoteMode: "remote",
            postedAt: null,
            applyUrl: "https://boards.greenhouse.io/novaai/jobs/99",
          };
        }
        if (prompt.includes("common job application questions")) {
          return {
            whyGoodFit: "Built Node.js, React, MongoDB, and LangGraph pipelines.",
            relevantProjectSummary: "Multi-Agent Job Automation System using LangGraph and Zod.",
            experienceAndLocation: "2 years experience; Bengaluru, India.",
          };
        }
        return buildDefaultTailoredFromProfile(profile);
      },
    });

    // 1. Discover job
    const { job } = await jobsRepo.upsertDiscoveredJob({
      jobId: "job_e2e_1",
      source: "email:linkedin",
      company: "NovaAI Labs",
      title: "Full Stack AI Engineer",
      applyUrl: "https://boards.greenhouse.io/novaai/jobs/99",
      rawText: "Full Stack AI Engineer at NovaAI Labs using Node.js, MongoDB, LangChain, LangGraph, React.",
    });

    // 2. Run M1 LangGraph pipeline -> validated -> resume_ready
    const graph = buildJobPipelineGraph({
      llmClient: llm,
      embeddingsClient: embeddings,
      profile,
      config: baseConfig,
      auditStore,
    });
    const out = await graph.invoke({ jobId: job.jobId, rawText: job.rawText });
    assert.equal(out.status, "validated");

    await jobsRepo.updateJobState(job.jobId, {
      extracted: out.extracted,
      matchScore: out.matchScore,
      matchDetails: out.matchDetails,
      applyUrl: out.extracted.applyUrl,
      resumeDriveUrl: "https://drive.google.com/file/d/mock_pdf/view",
      status: "resume_ready",
    });

    // 3. Dispatch approval card -> awaiting_approval
    const sentMessages = [];
    const mockTelegram = {
      async sendJobMatchCard({ jobId }) {
        sentMessages.push({ type: "match", jobId });
      },
      async sendApplyPackageCard({ job, prepPackage }) {
        sentMessages.push({ type: "prep", jobId: job.jobId, prepPackage });
      },
      async sendText(msg) {
        sentMessages.push({ type: "text", msg });
      },
    };

    await dispatchApprovalBatch({
      config: baseConfig,
      jobsRepo,
      applicationsRepo,
      auditStore,
      telegramService: mockTelegram,
    });
    assert.equal((await jobsRepo.findByJobId(job.jobId)).status, "awaiting_approval");

    // 4. Owner taps Approve -> triggers Agent 6 -> prepared
    const handleDecision = createHitlDecisionHandler({
      jobsRepo,
      applicationsRepo,
      profile,
      llmClient: llm,
      auditStore,
      telegramService: mockTelegram,
      fetchFn: async () => ({
        status: 200,
        url: "https://boards.greenhouse.io/novaai/jobs/99",
        text: async () => "<html><h1>Apply for Full Stack AI Engineer</h1></html>",
      }),
    });

    const approveOut = await handleDecision({
      actionType: "decision",
      decision: "approve",
      entityId: job.jobId,
    });
    assert.equal(approveOut.status, "prepared");
    assert.equal((await jobsRepo.findByJobId(job.jobId)).status, "prepared");

    // 5. Owner submits manually and taps "I Applied" -> recorded in applications!
    const applyOut = await handleDecision({
      actionType: "applied",
      decision: "confirm",
      entityId: job.jobId,
    });
    assert.equal(applyOut.status, "applied");
    assert.equal((await jobsRepo.findByJobId(job.jobId)).status, "applied");

    const appRecord = await applicationsRepo.findByJobId(job.jobId);
    assert.equal(appRecord.status, "applied");
    assert.equal(appRecord.company, "NovaAI Labs");
  });
});
