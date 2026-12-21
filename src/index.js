import dns from "node:dns";
import fs from "node:fs";
import path from "node:path";
import cron from "node-cron";
import { loadConfig } from "./config/index.js";
import { createLogger } from "./utils/logger.js";
import { connectMongo } from "./db/client.js";
import { createAuditStore } from "./db/audit.js";
import { createJobsRepository } from "./db/jobs.js";
import { createApplicationsRepository } from "./db/applications.js";
import { createUsersRepository } from "./db/usersRepo.js";
import { buildUserContext } from "./services/userContext.js";
import { createApiApp } from "./api/app.js";
import { createLlmClient } from "./llm/index.js";
import { createEmbeddingsClient } from "./llm/embeddings.js";
import { createGoogleService } from "./services/google.js";
import { createTelegramService } from "./services/telegram.js";
import { createHitlDecisionHandler } from "./services/hitlRouter.js";
import { loadMasterProfile } from "./profile/schema.js";
import { dispatchApprovalBatch, runDiscoveryCycle, runMultiUserDiscoveryCycle } from "./agents/orchestrator.js";
import { buildJobPipelineGraph } from "./graphs/jobPipelineGraph.js";
import { runMonitoringAgent } from "./agents/monitoring.js";
import { runSchedulingAndFollowUpAgent } from "./agents/scheduling.js";
import {
  createHealthTracker,
  runDailySummaryAgent,
  runStartupCatchUp,
} from "./agents/reporter.js";
import { createUiServer } from "./ui/server.js";

dns.setDefaultResultOrder("ipv4first");

/**
 * Application entrypoint (Macro Orchestrator).
 * Validates config, connects to MongoDB, starts Telegram HITL listener,
 * and schedules discovery + cap-aware approval dispatches.
 */
async function main() {
  const config = loadConfig();
  const logger = createLogger({
    level: config.env.LOG_LEVEL,
    pretty: config.env.NODE_ENV !== "production",
  });

  const mongo = await connectMongo({
    uri: config.env.MONGODB_URI,
    dbName: config.env.MONGODB_DB_NAME,
    logger,
  });

  const auditStore = createAuditStore(mongo.db);
  const jobsRepo = createJobsRepository(mongo.db);
  const applicationsRepo = createApplicationsRepository(mongo.db, { jobsRepo, auditStore });
  const usersRepo = createUsersRepository(mongo.db);

  await auditStore.logEvent({
    entityType: "system",
    entityId: "orchestrator",
    action: "startup",
    actor: "system",
    details: { llmProvider: config.llm.provider },
  });

  const profilePath = fs.existsSync(path.resolve("profile/master_profile.json"))
    ? path.resolve("profile/master_profile.json")
    : path.resolve("profile/master_profile.example.json");
  const profile = fs.existsSync(profilePath) ? loadMasterProfile(profilePath) : null;

  const llmClient =
    config.llm.provider === "mock" || config.env.GROQ_API_KEY
      ? createLlmClient({
          provider: config.llm.provider,
          apiKey: config.env.GROQ_API_KEY,
          model: config.llm.model,
          temperature: config.llm.temperature,
          maxRetries: config.caps.maxRetries,
          logger,
        })
      : null;

  const embeddingsClient = createEmbeddingsClient({
    provider: config.embeddings.provider,
    model: config.embeddings.model,
  });

  const googleService =
    config.env.GOOGLE_CLIENT_ID && config.env.GOOGLE_CLIENT_SECRET
      ? createGoogleService({
          clientId: config.env.GOOGLE_CLIENT_ID,
          clientSecret: config.env.GOOGLE_CLIENT_SECRET,
          redirectUri: config.env.GOOGLE_REDIRECT_URI,
          tokenPath: config.env.GOOGLE_TOKEN_PATH,
          scopes: config.google.scopes,
          logger,
        })
      : null;

  let telegramService = null;
  if (config.env.TELEGRAM_BOT_TOKEN) {
    let hitlHandler = null;
    telegramService = createTelegramService({
      token: config.env.TELEGRAM_BOT_TOKEN,
      allowedChatId: config.env.TELEGRAM_CHAT_ID,
      auditStore,
      logger,
      onStartToken: async ({ token, chatId }) => usersRepo.linkTelegramChat({ token, chatId }),
      isAuthorizedChat: async (chatId) => {
        const users = await usersRepo.listActiveUsers();
        return users.some((u) => u.telegramChatId === String(chatId));
      },
      onDecision: async (parsed, senderChatId) => {
        const userDoc = senderChatId ? await usersRepo.findByTelegramChatId(senderChatId) : null;
        if (userDoc) {
          const ctx = buildUserContext({
            userDoc,
            db: mongo.db,
            baseConfig: config,
            embeddingsClient,
            logger,
          });
          const userHitlHandler = createHitlDecisionHandler({
            jobsRepo: ctx.jobsRepo,
            applicationsRepo: ctx.applicationsRepo,
            profile: ctx.profile,
            llmClient: ctx.llmClient,
            auditStore: ctx.auditStore,
            telegramService,
            googleService: ctx.googleService,
            chatId: String(senderChatId),
            logger,
          });
          await userHitlHandler(parsed);
          return;
        }
        if (hitlHandler) await hitlHandler({ ...parsed, chatId: senderChatId ? String(senderChatId) : null });
      },
    });

    hitlHandler = createHitlDecisionHandler({
      jobsRepo,
      applicationsRepo,
      profile,
      llmClient,
      auditStore,
      telegramService,
      googleService,
      logger,
    });

    telegramService.startPolling().catch((err) => {
      logger.error({ error: err.message }, "Telegram polling exited unexpectedly");
    });
  }

  const healthTracker = createHealthTracker({
    threshold: 3,
    telegramService,
    auditStore,
    logger,
  });

  const executeDiscoveryCycle = async () => {
    try {
      const activeUsers = await usersRepo.listActiveUsers();
      if (activeUsers.length > 0) {
        await runMultiUserDiscoveryCycle({
          db: mongo.db,
          usersRepo,
          baseConfig: config,
          embeddingsClient,
          telegramService,
          logger,
        });
      } else {
        await runDiscoveryCycle({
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

        await dispatchApprovalBatch({
          config,
          jobsRepo,
          applicationsRepo,
          profile,
          googleService,
          auditStore,
          telegramService,
          logger,
        });
      }

      healthTracker.recordSuccess("discovery");
    } catch (err) {
      logger.error({ error: err.message }, "Scheduled discovery/dispatch cycle failed");
      await healthTracker.recordFailure("discovery", err);
    }
  };

  const executeMonitorCycle = async () => {
    try {
      const activeUsers = await usersRepo.listActiveUsers();
      if (activeUsers.length > 0) {
        for (const userDoc of activeUsers) {
          try {
            const ctx = buildUserContext({
              userDoc,
              db: mongo.db,
              baseConfig: config,
              embeddingsClient,
              logger,
            });
            if (!ctx.googleService?.hasTokens?.() || !ctx.llmClient) continue;
            await runMonitoringAgent({
              googleService: ctx.googleService,
              jobsRepo: ctx.jobsRepo,
              applicationsRepo: ctx.applicationsRepo,
              llmClient: ctx.llmClient,
              auditStore: ctx.auditStore,
              telegramService,
              logger,
            });
          } catch (userErr) {
            logger.warn({ userId: userDoc.userId, error: userErr.message }, "User Gmail monitoring failed");
          }
        }
      } else if (googleService?.hasTokens?.() && llmClient) {
        await runMonitoringAgent({
          googleService,
          jobsRepo,
          applicationsRepo,
          llmClient,
          auditStore,
          telegramService,
          logger,
        });
      }

      healthTracker.recordSuccess("monitoring");
    } catch (err) {
      logger.error({ error: err.message }, "Scheduled Gmail monitoring cycle failed");
      await healthTracker.recordFailure("monitoring", err);
    }
  };

  const executeDailySummary = async () => {
    try {
      const activeUsers = await usersRepo.listActiveUsers();
      if (activeUsers.length > 0) {
        for (const userDoc of activeUsers) {
          try {
            const ctx = buildUserContext({
              userDoc,
              db: mongo.db,
              baseConfig: config,
              embeddingsClient,
              logger,
            });
            await runDailySummaryAgent({
              db: mongo.db,
              config: ctx.config,
              profile: ctx.profile,
              auditStore: ctx.auditStore,
              telegramService,
              googleService: ctx.googleService,
              logger,
            });
          } catch (userErr) {
            logger.warn({ userId: userDoc.userId, error: userErr.message }, "User daily summary failed");
          }
        }
      } else {
        await runDailySummaryAgent({
          db: mongo.db,
          config,
          profile,
          auditStore,
          telegramService,
          googleService,
          logger,
        });
      }
      healthTracker.recordSuccess("daily_summary");
    } catch (err) {
      logger.error({ error: err.message }, "Scheduled daily summary failed");
      await healthTracker.recordFailure("daily_summary", err);
    }
  };

  const discoveryTask = cron.schedule(config.schedules.discoveryCron, executeDiscoveryCycle);
  const monitorTask = cron.schedule(config.schedules.gmailPollCron, executeMonitorCycle);
  const dailySummaryTask = cron.schedule(config.schedules.dailySummaryCron, executeDailySummary);

  const injectDemoJob = async (body = {}) => {
    if (!llmClient) throw new Error("GROQ_API_KEY is required to run AI pipeline.");
    const stamp = Date.now();
    const hasCustomText = Boolean(body.rawText?.trim());
    const company = body.company?.trim() || (hasCustomText ? "Extracting..." : "NovaAI Labs");
    const title = body.title?.trim() || (hasCustomText ? "Extracting..." : "Full Stack & AI Engineer");
    const rawText =
      body.rawText?.trim() ||
      `Company: ${company}\nRole: ${title}\nLocation: Pune, India (Hybrid)\n` +
        `Requirements: 1+ years experience building React frontends, Node.js/Express REST APIs, TypeScript, MongoDB, Redis, Docker, and AI/LLM multi-agent workflows (RAG, MCP).`;

    const { job } = await jobsRepo.upsertDiscoveredJob({
      jobId: `demo_${stamp}`,
      source: hasCustomText ? "manual:ui" : "demo:ui",
      company,
      title,
      location: hasCustomText ? "Unspecified" : "Pune, India",
      applyUrl: body.applyUrl?.trim() || `https://boards.greenhouse.io/novaai/jobs/${stamp}`,
      rawText,
    });

    const graph = buildJobPipelineGraph({
      llmClient,
      embeddingsClient,
      profile,
      config,
      auditStore,
      logger,
    });

    const out = await graph.invoke({
      jobId: job.jobId,
      rawText: job.rawText,
    });

    const nextStatus = out.status === "validated" ? "resume_ready" : out.status;
    await jobsRepo.updateJobState(job.jobId, {
      extracted: out.extracted,
      company: out.extracted?.company ?? job.company,
      title: out.extracted?.title ?? job.title,
      location: out.extracted?.location ?? job.location,
      applyUrl: out.extracted?.applyUrl ?? job.applyUrl,
      requiredSkills: out.extracted?.requiredSkills ?? [],
      matchScore: out.matchScore,
      matchDetails: out.matchDetails,
      tailoredResume: out.tailored ?? null,
      status: nextStatus,
    });

    const dispatchRes = await dispatchApprovalBatch({
      config,
      jobsRepo,
      applicationsRepo,
      profile,
      googleService,
      auditStore,
      telegramService,
      logger,
    });

    return { jobId: job.jobId, status: nextStatus, matchScore: out.matchScore, dispatchRes };
  };

  const uiServer = await createUiServer({
    db: mongo.db,
    config,
    logger,
    port: Number(process.env.UI_PORT ?? 3848),
    actions: {
      injectDemoJob,
      runDiscovery: executeDiscoveryCycle,
      runMonitor: executeMonitorCycle,
      runSummary: executeDailySummary,
    },
  });

  const apiPort = Number(process.env.PORT ?? process.env.API_PORT ?? 3849);
  const apiApp = createApiApp({
    db: mongo.db,
    usersRepo,
    config,
    adminEmails: String(process.env.ADMIN_EMAILS || "").split(",").map((s) => s.trim()).filter(Boolean),
    triggerUserScan: async (userDoc) => {
      const ctx = buildUserContext({ userDoc, db: mongo.db, baseConfig: config, embeddingsClient, logger });
      await runDiscoveryCycle({
        config: ctx.config,
        db: mongo.db,
        jobsRepo: ctx.jobsRepo,
        auditStore: ctx.auditStore,
        llmClient: ctx.llmClient,
        embeddingsClient: ctx.embeddingsClient,
        profile: ctx.profile,
        googleService: ctx.googleService,
        logger,
      });
      await dispatchApprovalBatch({
        config: ctx.config,
        jobsRepo: ctx.jobsRepo,
        applicationsRepo: ctx.applicationsRepo,
        profile: ctx.profile,
        googleService: ctx.googleService,
        auditStore: ctx.auditStore,
        telegramService,
        telegramChatId: ctx.telegramChatId,
        logger,
      });
      await usersRepo.updateRunStatus(ctx.userId, { lastRunAt: new Date(), lastRunStatus: "succeeded", lastError: null });
    },
  });
  const apiServer = apiApp.listen(apiPort, "127.0.0.1", () => {
    logger.info({ url: `http://127.0.0.1:${apiPort}` }, "Multi-user Express SaaS API listening");
  });

  console.log(`\n==================================================`);
  console.log(`Live Agent Canvas UI: ${uiServer.url}`);
  console.log(`Multi-User Express API: http://127.0.0.1:${apiPort}`);
  console.log(`==================================================\n`);

  await runStartupCatchUp({
    db: mongo.db,
    onMissedDiscovery: executeDiscoveryCycle,
    onMissedSummary: executeDailySummary,
    auditStore,
    logger,
  });

  logger.info(
    { schedules: config.schedules, provider: config.llm.provider, uiUrl: uiServer.url },
    "Orchestrator ready (Discovery, HITL, Gmail Monitoring, Scheduling & Daily Summary active)"
  );

  const shutdown = async () => {
    logger.info("Shutting down orchestrator...");
    discoveryTask.stop();
    monitorTask.stop();
    dailySummaryTask.stop();
    await uiServer.close();
    apiServer.close();
    if (telegramService) await telegramService.stop();
    await mongo.close();
    process.exit(0);
    
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("Fatal startup error:", err.message);
  process.exit(1);
});
