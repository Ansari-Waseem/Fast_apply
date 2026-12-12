import { z } from "zod";
import { loadConfig } from "../src/config/index.js";
import { createLogger } from "../src/utils/logger.js";
import { connectMongo } from "../src/db/client.js";
import { createAuditStore } from "../src/db/audit.js";
import { createLlmClient } from "../src/llm/index.js";
import { buildSmokeGraph } from "../src/graphs/smokeGraph.js";
import { createGoogleService } from "../src/services/google.js";

const PingSchema = z.object({
  status: z.enum(["ok"]),
  summary: z.string().min(1),
});

/**
 * Runs M0 live acceptance checks against local MongoDB, Groq API, and Google OAuth.
 */
async function main() {
  const config = loadConfig();
  const logger = createLogger({ level: config.env.LOG_LEVEL, pretty: true });

  console.log("\n=== Milestone 0 Verification ===");

  // 1. MongoDB + runs/events
  const mongo = await connectMongo({
    uri: config.env.MONGODB_URI,
    dbName: config.env.MONGODB_DB_NAME,
    logger,
  });
  const auditStore = createAuditStore(mongo.db);
  const run = await auditStore.startRun({ agent: "m0_verify" });
  console.log("[PASS] MongoDB connected & run started:", run.runId);

  let llmCallsUsed = 0;
  try {
    // 2. Groq structured output + LangGraph smoke check
    if (!config.env.GROQ_API_KEY) {
      throw new Error("GROQ_API_KEY missing in .env");
    }

    const llm = createLlmClient({
      provider: "groq",
      apiKey: config.env.GROQ_API_KEY,
      model: config.llm.fastModel,
      temperature: 0,
      logger,
    });

    const pingResult = await llm.generateStructured(
      PingSchema,
      'Return status "ok" and a 5-word summary saying Groq structured output is working.'
    );
    llmCallsUsed += 1;
    console.log("[PASS] Groq structured output:", pingResult);

    const graph = buildSmokeGraph(llm);
    const graphResult = await graph.invoke({
      inputText: "Hiring Junior AI Engineer - Node.js & LangGraph",
    });
    llmCallsUsed += 1;
    console.log("[PASS] LangGraph + Groq smoke check:", graphResult.status);

    // 3. Google Gmail + Drive check
    if (!config.env.GOOGLE_CLIENT_ID || !config.env.GOOGLE_CLIENT_SECRET) {
      throw new Error("GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET missing in .env");
    }

    const googleService = createGoogleService({
      clientId: config.env.GOOGLE_CLIENT_ID,
      clientSecret: config.env.GOOGLE_CLIENT_SECRET,
      redirectUri: config.env.GOOGLE_REDIRECT_URI,
      tokenPath: config.env.GOOGLE_TOKEN_PATH,
      scopes: config.google.scopes,
      logger,
    });

    if (!googleService.hasTokens()) {
      throw new Error("No Google OAuth token found. Run `npm run auth:google` first.");
    }

    const latestEmail = await googleService.readLatestGmailMessage();
    console.log("[PASS] Gmail read check:", latestEmail ? latestEmail.subject : "Inbox empty");

    const driveFile = await googleService.uploadTestFileToDrive({
      folderName: config.google.driveRootFolderName,
    });
    console.log("[PASS] Google Drive write check:", driveFile.name, driveFile.id);

    await auditStore.logEvent({
      entityType: "system",
      entityId: "m0",
      action: "m0_verified",
      actor: "verify_m0",
      details: { driveFileId: driveFile.id, gmailChecked: true },
    });
    await auditStore.finishRun(run.runId, { status: "succeeded", itemsProcessed: 1, llmCallsUsed });
    console.log("\nAll M0 live checks passed! Next: run `npm run telegram:test` if not tested yet.\n");
  } catch (err) {
    await auditStore.finishRun(run.runId, {
      status: "failed",
      llmCallsUsed,
      error: err.message,
    });
    console.error("[FAIL] M0 live verification failed:", err.message);
    process.exitCode = 1;
  } finally {
    await mongo.close();
  }
}

main();
