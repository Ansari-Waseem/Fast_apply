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
import { runMonitoringAgent } from "../src/agents/monitoring.js";

dns.setDefaultResultOrder("ipv4first");

/**
 * M4 Gmail Monitoring Runner.
 * Usage:
 *   npm run run:m4:mock   (evaluates labeled dataset in-memory using MockLLM)
 *   npm run run:m4        (polls real Gmail + MongoDB + Groq + Telegram alerts)
 */
async function main() {
  const useMock = process.argv.includes("--mock");
  const config = loadConfig();
  const logger = createLogger({ level: config.env.LOG_LEVEL, pretty: true });

  if (useMock) {
    const db = createInMemoryDb();
    const auditStore = createAuditStore(db);
    const jobsRepo = createJobsRepository(db);
    const applicationsRepo = createApplicationsRepository(db, { jobsRepo, auditStore });
    const labeled = JSON.parse(
      fs.readFileSync(path.resolve("evals/datasets/m4_labeled_emails.json"), "utf8")
    );

    const { job } = await jobsRepo.upsertDiscoveredJob({
      jobId: "app_job_nova",
      source: "manual",
      company: "NovaAI Labs",
      title: "Full Stack AI Engineer",
      applyUrl: "https://novaai.com/jobs/1",
    });
    await applicationsRepo.createApplication({ job });

    const llmClient = createLlmClient({
      provider: "mock",
      responder: ({ prompt }) =>
        prompt.includes("NovaAI Labs")
          ? {
              classification: "interview_invite",
              companyName: "NovaAI Labs",
              roleTitle: "Full Stack AI Engineer",
              proposedDates: ["Next Tuesday 3 PM IST"],
              summary: "Interview invite from NovaAI Labs.",
            }
          : { classification: "unrelated", summary: "Other email." },
    });

    const summary = await runMonitoringAgent({
      emails: labeled.slice(0, 2),
      jobsRepo,
      applicationsRepo,
      llmClient,
      auditStore,
      logger,
    });

    console.log("\n=== M4 Monitoring Summary (MOCK) ===");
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

    const summary = await runMonitoringAgent({
      googleService,
      jobsRepo,
      applicationsRepo,
      llmClient,
      auditStore,
      telegramService,
      logger,
    });

    console.log("\n=== M4 Monitoring Summary (LIVE) ===");
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await mongo.close();
  }
}

main().catch((err) => {
  console.error("M4 monitoring failed:", err.message);
  process.exit(1);
});
