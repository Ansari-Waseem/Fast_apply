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
import { createGoogleService } from "../src/services/google.js";
import { createTelegramService } from "../src/services/telegram.js";
import { loadMasterProfile } from "../src/profile/schema.js";
import { runSchedulingAndFollowUpAgent } from "../src/agents/scheduling.js";

dns.setDefaultResultOrder("ipv4first");

/**
 * M5 Scheduling & Follow-Up Runner.
 * Usage:
 *   npm run run:m5:mock   (offline check using MockLLM & mock Calendar/Drafts)
 *   npm run run:m5        (live MongoDB + Google Calendar + Gmail Drafts + Telegram preview)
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
      jobId: "m5_mock_1",
      source: "manual",
      company: "NovaAI Labs",
      title: "Full Stack AI Engineer",
    });
    const { application } = await applicationsRepo.createApplication({ job });
    await applicationsRepo.updateApplication(application.applicationId, {
      status: "interview",
      recruiterContact: { name: "Priya", email: "priya@novaai.com" },
      interviewDetails: { summary: "Technical interview next week" },
    });

    const mockGoogle = {
      async getCalendarBusySlots() {
        return [];
      },
      async createGmailDraft(payload) {
        return { draftId: "mock_draft_1", threadId: payload.threadId };
      },
    };

    const summary = await runSchedulingAndFollowUpAgent({
      applicationsRepo,
      googleService: mockGoogle,
      llmClient,
      profile,
      followUpConfig: config.followUp,
      auditStore,
      logger,
    });

    console.log("\n=== M5 Scheduling & Follow-Up Summary (MOCK) ===");
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  const mongo = await connectMongo({
    uri: config.env.MONGODB_URI,
    dbName: config.env.MONGODB_DB_NAME,
    logger,
  });

  try {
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

    const googleService = createGoogleService({
      clientId: config.env.GOOGLE_CLIENT_ID,
      clientSecret: config.env.GOOGLE_CLIENT_SECRET,
      redirectUri: config.env.GOOGLE_REDIRECT_URI,
      tokenPath: config.env.GOOGLE_TOKEN_PATH,
      scopes: config.google.scopes,
      logger,
    });

    const telegramService =
      config.env.TELEGRAM_BOT_TOKEN && config.env.TELEGRAM_CHAT_ID
        ? createTelegramService({
            token: config.env.TELEGRAM_BOT_TOKEN,
            allowedChatId: config.env.TELEGRAM_CHAT_ID,
            auditStore,
            logger,
          })
        : null;

    const summary = await runSchedulingAndFollowUpAgent({
      applicationsRepo,
      googleService,
      llmClient,
      profile,
      followUpConfig: config.followUp,
      auditStore,
      telegramService,
      logger,
    });

    console.log("\n=== M5 Scheduling & Follow-Up Summary (LIVE) ===");
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await mongo.close();
  }
}

main().catch((err) => {
  console.error("M5 comms run failed:", err.message);
  process.exit(1);
});
