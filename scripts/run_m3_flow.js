import fs from "node:fs";
import path from "node:path";
import dns from "node:dns";
import { loadConfig } from "../src/config/index.js";
import { createLogger } from "../src/utils/logger.js";
import { connectMongo } from "../src/db/client.js";
import { createAuditStore, createInMemoryDb } from "../src/db/audit.js";
import { createJobsRepository } from "../src/db/jobs.js";
import { createApplicationsRepository } from "../src/db/applications.js";
import { createLlmClient } from "../src/llm/index.js";
import { createTelegramService } from "../src/services/telegram.js";
import { createHitlDecisionHandler } from "../src/services/hitlRouter.js";
import { loadMasterProfile } from "../src/profile/schema.js";
import { dispatchApprovalBatch } from "../src/agents/orchestrator.js";

dns.setDefaultResultOrder("ipv4first");

/**
 * M3 Application Flow Runner.
 * Usage:
 *   npm run run:m3:mock   (offline walkthrough using MockLLM & in-memory DB)
 *   npm run run:m3        (live MongoDB + Groq + Telegram interactive Approve -> I Applied flow)
 */
async function main() {
  const useMock = process.argv.includes("--mock");
  const config = loadConfig();
  const logger = createLogger({ level: config.env.LOG_LEVEL, pretty: true });

  const profilePath = fs.existsSync(path.resolve("profile/master_profile.json"))
    ? path.resolve("profile/master_profile.json")
    : path.resolve("profile/master_profile.example.json");
  const profile = loadMasterProfile(profilePath);

  if (useMock) {
    const db = createInMemoryDb();
    const auditStore = createAuditStore(db);
    const jobsRepo = createJobsRepository(db);
    const applicationsRepo = createApplicationsRepository(db, { jobsRepo, auditStore });
    const llmClient = createLlmClient({ provider: "mock", logger });

    const { job } = await jobsRepo.upsertDiscoveredJob({
      jobId: "m3_mock_job_1",
      source: "manual",
      company: "NovaAI Labs",
      title: "Full Stack AI Engineer",
      location: "Remote",
      applyUrl: "https://boards.greenhouse.io/novaai/jobs/1",
    });
    await jobsRepo.updateJobState(job.jobId, {
      status: "resume_ready",
      matchScore: 92,
      resumeDriveUrl: "https://drive.google.com/file/d/mock_resume/view",
    });

    const handleDecision = createHitlDecisionHandler({
      jobsRepo,
      applicationsRepo,
      profile,
      llmClient,
      auditStore,
      fetchFn: async () => ({
        status: 200,
        url: "https://boards.greenhouse.io/novaai/jobs/1",
        text: async () => "<html><h1>Apply</h1></html>",
      }),
      logger,
    });

    await dispatchApprovalBatch({ config, jobsRepo, applicationsRepo, auditStore, logger });
    const prepOut = await handleDecision({
      actionType: "decision",
      decision: "approve",
      entityId: job.jobId,
    });
    const appOut = await handleDecision({
      actionType: "applied",
      decision: "confirm",
      entityId: job.jobId,
    });

    console.log("\n=== M3 Flow Summary (MOCK) ===");
    console.log(JSON.stringify({ prepStatus: prepOut.status, finalStatus: appOut.status, applicationId: appOut.application?.applicationId }, null, 2));
    return;
  }

  const mongo = await connectMongo({
    uri: config.env.MONGODB_URI,
    dbName: config.env.MONGODB_DB_NAME,
    logger,
  });

  const auditStore = createAuditStore(mongo.db);
  const jobsRepo = createJobsRepository(mongo.db);
  const applicationsRepo = createApplicationsRepository(mongo.db, { jobsRepo, auditStore });
  const llmClient = createLlmClient({
    provider: config.llm.provider,
    apiKey: config.env.GROQ_API_KEY,
    model: config.llm.model,
    temperature: config.llm.temperature,
    maxRetries: config.caps.maxRetries,
    logger,
  });

  let hitlHandler = null;
  let resolveFinal;
  const donePromise = new Promise((resolve) => {
    resolveFinal = resolve;
  });

  const telegramService = createTelegramService({
    token: config.env.TELEGRAM_BOT_TOKEN,
    allowedChatId: config.env.TELEGRAM_CHAT_ID,
    auditStore,
    logger,
    onDecision: async (parsed) => {
      const out = await hitlHandler(parsed);
      if (parsed.actionType === "applied" || parsed.decision === "skip") {
        resolveFinal(out);
      }
    },
  });

  hitlHandler = createHitlDecisionHandler({
    jobsRepo,
    applicationsRepo,
    profile,
    llmClient,
    auditStore,
    telegramService,
    logger,
  });

  const pollingPromise = telegramService.startPolling();

  // Seed or pick a resume_ready job for interactive testing
  let candidates = await jobsRepo.findByStatuses(["resume_ready"], { limit: 1 });
  if (candidates.length === 0) {
    const seeded = await jobsRepo.upsertDiscoveredJob({
      jobId: `m3_live_${Date.now()}`,
      source: "manual_m3_test",
      company: "NovaAI Labs",
      title: "Full Stack AI Engineer",
      location: "Remote",
      applyUrl: "https://example.com/careers/ai-engineer",
    });
    await jobsRepo.updateJobState(seeded.job.jobId, {
      status: "resume_ready",
      matchScore: 90,
      matchDetails: {
        rationale: "Live M3 walkthrough job.",
        breakdown: { skillScore: 55, semanticScore: 20, experienceScore: 15, missingSkills: [] },
      },
      resumeDriveUrl: "https://drive.google.com",
    });
  }

  await dispatchApprovalBatch({
    config,
    jobsRepo,
    applicationsRepo,
    auditStore,
    telegramService,
    logger,
  });

  console.log("\nCheck Telegram! Tap Approve -> review Apply Package -> tap 'I Applied' or 'Skip'...\n");
  const finalResult = await donePromise;
  console.log("M3 Live Flow finished:", finalResult.status);

  await telegramService.stop();
  await mongo.close();
  await pollingPromise.catch(() => {});
}

main().catch((err) => {
  console.error("M3 flow failed:", err.message);
  process.exit(1);
});
