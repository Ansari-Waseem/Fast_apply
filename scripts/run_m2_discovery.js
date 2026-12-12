import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "../src/config/index.js";
import { createLogger } from "../src/utils/logger.js";
import { connectMongo } from "../src/db/client.js";
import { createAuditStore, createInMemoryDb } from "../src/db/audit.js";
import { createJobsRepository } from "../src/db/jobs.js";
import { createLlmClient } from "../src/llm/index.js";
import { createEmbeddingsClient } from "../src/llm/embeddings.js";
import { createGoogleService } from "../src/services/google.js";
import { loadMasterProfile } from "../src/profile/schema.js";
import { runDiscoveryCycle } from "../src/agents/orchestrator.js";

/**
 * M2 Discovery Cycle runner.
 * Usage:
 *   npm run run:m2:mock   (uses fixture HTML emails + in-memory DB + MockLLM)
 *   npm run run:m2        (uses live MongoDB + Gmail + configured careerPages + Groq)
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
    const fixturesDir = path.resolve("tests/fixtures");

    const sampleEmails = [
      {
        messageId: "mock_li_1",
        from: "jobalerts-noreply@linkedin.com",
        subject: "AI Engineer alert",
        html: fs.readFileSync(path.join(fixturesDir, "alert_linkedin.html"), "utf8"),
        receivedAt: new Date(),
      },
      {
        messageId: "mock_in_1",
        from: "alert@indeed.com",
        subject: "Indeed alert",
        html: fs.readFileSync(path.join(fixturesDir, "alert_indeed.html"), "utf8"),
        receivedAt: new Date(),
      },
      {
        messageId: "mock_bad_1",
        from: "jobalerts-noreply@linkedin.com",
        subject: "Unparseable alert",
        html: fs.readFileSync(path.join(fixturesDir, "alert_unparseable.html"), "utf8"),
        receivedAt: new Date(),
      },
    ];

    const summary = await runDiscoveryCycle({
      config,
      db,
      jobsRepo,
      auditStore,
      emails: sampleEmails,
      processDiscovered: false,
      logger,
    });

    console.log("\n=== M2 Discovery Summary (MOCK) ===");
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

    const llmClient = createLlmClient({
      provider: config.llm.provider,
      apiKey: config.env.GROQ_API_KEY,
      model: config.llm.model,
      temperature: config.llm.temperature,
      maxRetries: config.caps.maxRetries,
      logger,
    });

    const embeddingsClient = createEmbeddingsClient({
      provider: config.embeddings.provider,
      model: config.embeddings.model,
    });

    const googleService = createGoogleService({
      clientId: config.env.GOOGLE_CLIENT_ID,
      clientSecret: config.env.GOOGLE_CLIENT_SECRET,
      redirectUri: config.env.GOOGLE_REDIRECT_URI,
      tokenPath: config.env.GOOGLE_TOKEN_PATH,
      scopes: config.google.scopes,
      logger,
    });

    const summary = await runDiscoveryCycle({
      config,
      db: mongo.db,
      jobsRepo,
      auditStore,
      llmClient,
      embeddingsClient,
      profile,
      googleService,
      logger,
    });

    console.log("\n=== M2 Discovery Summary (LIVE) ===");
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await mongo.close();
  }
}

main().catch((err) => {
  console.error("M2 discovery failed:", err.message);
  process.exit(1);
});
