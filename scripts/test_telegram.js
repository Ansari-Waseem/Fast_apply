import dns from "node:dns";
import { loadConfig } from "../src/config/index.js";

dns.setDefaultResultOrder("ipv4first");
import { createLogger } from "../src/utils/logger.js";
import { connectMongo } from "../src/db/client.js";
import { createAuditStore } from "../src/db/audit.js";
import { createTelegramService } from "../src/services/telegram.js";

/**
 * Interactive M0 check: sends an Approve/Skip card via Telegram and waits for 1 click,
 * verifying that the decision is persisted in MongoDB `events`.
 */
async function main() {
  const config = loadConfig();
  const logger = createLogger({ level: config.env.LOG_LEVEL, pretty: true });

  const mongo = await connectMongo({
    uri: config.env.MONGODB_URI,
    dbName: config.env.MONGODB_DB_NAME,
    logger,
  });
  const auditStore = createAuditStore(mongo.db);

  let resolveDecision;
  const decisionPromise = new Promise((resolve) => {
    resolveDecision = resolve;
  });

  let chatId = config.env.TELEGRAM_CHAT_ID;
  let resolveStartChat;
  const startChatPromise = new Promise((resolve) => {
    resolveStartChat = resolve;
  });

  const telegram = createTelegramService({
    token: config.env.TELEGRAM_BOT_TOKEN,
    allowedChatId: "", // validated dynamically during M0 setup
    auditStore,
    logger,
    onDecision: (parsed) => resolveDecision(parsed),
    onStart: (detectedId) => {
      console.log(`\n[DETECTED] Your real TELEGRAM_CHAT_ID is: ${detectedId}`);
      console.log(`Update .env with: TELEGRAM_CHAT_ID=${detectedId}\n`);
      resolveStartChat(detectedId);
    },
  });

  const testId = `m0_test_${Date.now()}`;
  const me = await telegram.bot.api.getMe();
  const pollingPromise = telegram.startPolling();

  try {
    await telegram.sendApprovalPrompt({
      chatId,
      entityId: testId,
      title: "M0 Connectivity Check",
      summary: "Tap Approve or Skip to verify Telegram -> MongoDB event recording.",
    });
  } catch (err) {
    console.warn(
      `\nCould not send directly to TELEGRAM_CHAT_ID="${chatId}": ${err.message}`
    );
    console.log(
      `Fix: Open YOUR bot @${me.username} (https://t.me/${me.username}) in Telegram and send /start now — I will detect your real Chat ID automatically...\n`
    );
    chatId = await startChatPromise;
    await telegram.sendApprovalPrompt({
      chatId,
      entityId: testId,
      title: "M0 Connectivity Check",
      summary: "Tap Approve or Skip to verify Telegram -> MongoDB event recording.",
    });
  }

  console.log(`Sent Telegram test card (${testId}). Tap Approve or Skip in Telegram...`);
  const decision = await decisionPromise;
  console.log("Recorded Telegram decision in MongoDB:", decision);

  await telegram.stop();
  await mongo.close();
  await pollingPromise.catch(() => {});
}

main().catch((err) => {
  console.error("Telegram test failed:", err.message);
  if (err.error) console.error("Underlying error:", err.error.message ?? err.error);
  if (err.cause) console.error("Cause:", err.cause.message ?? err.cause);
  process.exit(1);
});
