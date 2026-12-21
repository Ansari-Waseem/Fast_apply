import path from "node:path";
import { COLLECTIONS } from "../db/client.js";
import { runEmailDiscoveryAgent } from "./emailDiscovery.js";
import {
  fetchCareerPagesFromSheet,
  routeCentralJobsToUser,
  runCareerPageAgent,
  syncCentralAtsPool,
} from "./careerPage.js";
import { createCentralJobsRepository } from "../db/centralJobsRepo.js";
import { buildJobPipelineGraph } from "../graphs/jobPipelineGraph.js";
import { buildResumeHtml, renderResumePdf } from "../services/pdf.js";
import { buildUserContext } from "../services/userContext.js";
import { setAgentLiveState } from "../ui/telemetry.js";

/**
 * Returns local midnight Date for daily quota and cap calculations.
 */
export function getStartOfDay(now = new Date()) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d;
}

/**
 * Computes today's LLM call usage from the `runs` collection and remaining daily budget.
 */
export async function getRemainingLlmBudget({
  db,
  dailyCallBudget,
  userId = null,
  now = new Date(),
}) {
  const startOfDay = getStartOfDay(now);
  const query = userId ? { userId, startedAt: { $gte: startOfDay } } : { startedAt: { $gte: startOfDay } };
  const runs = await db
    .collection(COLLECTIONS.RUNS)
    .find(query)
    .toArray();

  const used = runs.reduce((sum, r) => sum + (Number(r.llmCallsUsed) || 0), 0);
  return {
    used,
    remaining: Math.max(0, dailyCallBudget - used),
  };
}

/**
 * Retries transient async operations with exponential backoff.
 */
export async function withRetry(fn, { maxRetries = 2, baseDelayMs = 150, logger = null } = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastErr = err;
      logger?.warn({ attempt, error: err.message }, "Transient operation failed");
      if (attempt < maxRetries && baseDelayMs > 0) {
        const delay = baseDelayMs * 2 ** attempt;
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }
  throw lastErr;
}

/**
 * Agent 10: Macro Orchestrator Discovery Cycle.
 * Runs Email Discovery (Agent 1) -> Career Page Discovery (Agent 2) ->
 * optionally processes new `discovered` jobs through the M1 LangGraph pipeline
 * while enforcing daily caps and LLM budgets.
 */
export async function runDiscoveryCycle({
  config,
  db,
  jobsRepo,
  auditStore,
  llmClient = null,
  embeddingsClient = null,
  profile = null,
  googleService = null,
  emails = null,
  fetchFn = globalThis.fetch,
  robotsChecker = null,
  logger = null,
  processDiscovered = true,
  now = new Date(),
}) {
  const run = await auditStore.startRun({ agent: "orchestrator_discovery" });
  const maxDiscovery = config.caps?.maxDiscoveryPerRun ?? 50;
  let llmCallsUsed = 0;

  try {
    let emailStats = {
      emailsProcessed: 0,
      emailsSkipped: 0,
      insertedCount: 0,
      duplicateCount: 0,
      unmatchedCount: 0,
    };

    if (emails || googleService?.hasTokens?.()) {
      setAgentLiveState("email_discovery", "running", "scanning Gmail alerts");
      const centralJobsRepo = db ? createCentralJobsRepository(db) : null;
      emailStats = await withRetry(
        () =>
          runEmailDiscoveryAgent({
            emails,
            googleService,
            jobsRepo,
            centralJobsRepo,
            fetchFn,
            auditStore,
            logger,
            maxJobs: maxDiscovery,
          }),
        { maxRetries: config.caps?.maxRetries ?? 2, baseDelayMs: 50, logger }
      );
      setAgentLiveState("email_discovery", "done", `found ${emailStats.insertedCount} jobs`);
    }

    const centralJobsRepo = db ? createCentralJobsRepository(db) : null;
    if (centralJobsRepo && config.useCentralPool !== false) {
      const routed = await routeCentralJobsToUser({
        centralJobsRepo,
        jobsRepo,
        auditStore,
        targetRoles: config.matching?.preferredTitles ?? [],
        locations: config.matching?.preferredLocations ?? [],
        maxAgeHours: (config.matching?.recencyDays ?? 2) * 24,
        limit: Math.max(0, maxDiscovery - emailStats.insertedCount),
        now,
      });
      if (routed.insertedCount > 0) {
        logger?.info({ routedCount: routed.insertedCount }, "Routed fresh jobs from central_jobs pool");
      }
    }

    const remainingDiscoverySlots = Math.max(0, maxDiscovery - emailStats.insertedCount);
    let careerStats = { pagesChecked: 0, robotsBlocked: 0, insertedCount: 0, duplicateCount: 0 };

    let allCareerPages = [...(config.careerPages ?? [])];
    if (config.careerPagesSheetUrl && remainingDiscoverySlots > 0) {
      try {
        const sheetEntries = await fetchCareerPagesFromSheet(config.careerPagesSheetUrl, {
          fetchFn,
          logger,
        });
        allCareerPages = [...allCareerPages, ...sheetEntries];
      } catch (sheetErr) {
        logger?.warn({ error: sheetErr.message }, "Failed to fetch careerPagesSheetUrl; using config.careerPages only");
      }
    }

    if (allCareerPages.length > 0 && remainingDiscoverySlots > 0) {
      setAgentLiveState("career_page", "running", "checking career pages");
      careerStats = await withRetry(
        () =>
          runCareerPageAgent({
            careerPages: allCareerPages,
            jobsRepo,
            db,
            auditStore,
            fetchFn,
            robotsChecker,
            logger,
            maxJobs: remainingDiscoverySlots,
            maxPages: config.maxCareerPagesPerRun ?? 500,
            preferredTitles: config.matching?.preferredTitles ?? [],
            recencyDays: config.matching?.recencyDays ?? 2,
            now,
          }),
        { maxRetries: config.caps?.maxRetries ?? 2, baseDelayMs: 50, logger }
      );
      setAgentLiveState("career_page", "done", `found ${careerStats.insertedCount} jobs`);
    }

    let processedJobs = 0;
    if (processDiscovered && llmClient && embeddingsClient && profile) {
      const budget = await getRemainingLlmBudget({
        db,
        dailyCallBudget: config.caps?.dailyLlmCalls ?? config.llm?.dailyCallBudget ?? 150,
        userId: run?.userId ?? null,
        now,
      });

      const batchLimit = Math.min(maxDiscovery, 10);
      const discoveredJobs = await jobsRepo.findByStatus("discovered", {
        limit: batchLimit,
      });

      const graph = buildJobPipelineGraph({
        llmClient,
        embeddingsClient,
        profile,
        config,
        auditStore,
        logger,
        now,
      });

      let remainingBudget = budget.remaining;
      for (const job of discoveredJobs) {
        // Reserve at least 3 calls budget per job (extract + optional borderline + tailor)
        if (remainingBudget < 1) {
          await auditStore.logEvent({
            entityType: "system",
            entityId: "orchestrator",
            action: "llm_budget_exhausted",
            actor: "orchestrator",
            details: { dailyCallBudget: config.llm?.dailyCallBudget },
          });
          logger?.warn("Daily LLM call budget exhausted; pausing remaining discovered jobs");
          break;
        }

        try {
          const out = await graph.invoke({
            jobId: job.jobId,
            rawText: job.rawText,
          });

          // Estimate calls used: extract (1) + tailor (1 + retries if reached)
          const estCalls =
            out.status === "filtered" || out.status === "low_match"
              ? 1
              : 2 + (out.retryCount ?? 0);
          llmCallsUsed += estCalls;
          remainingBudget = Math.max(0, remainingBudget - estCalls);
          processedJobs += 1;

          const nextStatus = out.status === "validated" ? "resume_ready" : out.status;
          await jobsRepo.updateJobState(job.jobId, {
            extracted: out.extracted,
            company: out.extracted?.company ?? job.company,
            title: out.extracted?.title ?? job.title,
            location: out.extracted?.location ?? job.location,
            applyUrl: out.extracted?.applyUrl ?? job.applyUrl,
            requiredSkills: out.extracted?.requiredSkills ?? job.requiredSkills,
            matchScore: out.matchScore,
            matchDetails: out.matchDetails,
            tailoredResume: out.tailored ?? null,
            status: nextStatus,
          });
        } catch (jobErr) {
          await jobsRepo.updateJobState(job.jobId, {
            status: "failed",
            error: jobErr.message,
          });
          await auditStore.logEvent({
            entityType: "job",
            entityId: job.jobId,
            action: "job_pipeline_failed",
            actor: "orchestrator",
            details: { error: jobErr.message },
          });
        }
      }
    }

    const totalInserted = emailStats.insertedCount + careerStats.insertedCount;
    await auditStore.finishRun(run.runId, {
      status: "succeeded",
      itemsProcessed: totalInserted + processedJobs,
      llmCallsUsed,
    });

    return {
      runId: run.runId,
      emailStats,
      careerStats,
      processedJobs,
      llmCallsUsed,
    };
  } catch (err) {
    await auditStore.finishRun(run.runId, {
      status: "failed",
      llmCallsUsed,
      error: err.message,
    });
    throw err;
  }
}

/**
 * Enforces dailyApplications cap: dispatches highest-scoring resume_ready / queued_cap
 * jobs up to remaining daily slots (`awaiting_approval`) and queues overflow (`queued_cap`).
 */
export async function dispatchApprovalBatch({
  config,
  jobsRepo,
  applicationsRepo,
  profile = null,
  googleService = null,
  renderPdfFn = renderResumePdf,
  auditStore = null,
  telegramChatId = null,
  telegramService = null,
  logger = null,
  now = new Date(),
}) {
  setAgentLiveState("orchestrator", "running", "rendering PDF & dispatching");
  const dailyCap = config.caps?.dailyApplications ?? 10;
  const appliedToday = await applicationsRepo.countTodayApplications(now);
  const inFlight = await jobsRepo.findByStatuses(["awaiting_approval", "approved", "prepared"], {
    limit: 200,
  });

  const remainingSlots = Math.max(0, dailyCap - appliedToday - inFlight.length);
  const candidates = await jobsRepo.findByStatuses(["resume_ready", "queued_cap"], {
    limit: 100,
    sortByScoreDesc: true,
  });

  let dispatchedCount = 0;
  let queuedCapCount = 0;

  for (const job of candidates) {
    if (dispatchedCount < remainingSlots) {
      const extracted = job.extracted ?? {
        company: job.company,
        title: job.title,
        location: job.location,
      };

      let driveUrl = job.resumeDriveUrl ?? "";
      let localPdfPath = job.localPdfPath ?? null;

      if (profile && job.tailoredResume && (!localPdfPath || !driveUrl)) {
        try {
          const safeCompany = String(extracted.company ?? "Company").replace(/[^a-z0-9]/gi, "_");
          const safeJobId = String(job.jobId ?? "job").replace(/[^a-z0-9_-]/gi, "_");
          if (!localPdfPath) {
            const outputPath = path.resolve("tmp", `${safeJobId}_${safeCompany}.pdf`);
            const html = buildResumeHtml({ tailored: job.tailoredResume, profile });
            await renderPdfFn({ html, outputPath });
            localPdfPath = outputPath;
          }
          if (!driveUrl && googleService?.hasTokens?.()) {
            const uploaded = await googleService.uploadResumePdf({
              company: extracted.company ?? "Company",
              position: extracted.title ?? "Role",
              filePath: localPdfPath,
              fileName: `${safeCompany}_Resume.pdf`,
            });
            driveUrl = uploaded.webViewLink ?? "";
          }
          await jobsRepo.updateJobState(job.jobId, {
            localPdfPath,
            resumeDriveUrl: driveUrl || null,
          });
        } catch (pdfErr) {
          logger?.warn({ jobId: job.jobId, error: pdfErr.message }, "Auto PDF/Drive step failed; continuing dispatch");
        }
      }

      if (telegramService) {
        await telegramService.sendJobMatchCard({
          ...(telegramChatId ? { chatId: telegramChatId } : {}),
          jobId: job.jobId,
          extracted,
          matchScore: job.matchScore ?? 0,
          matchDetails: job.matchDetails,
          driveUrl,
        });
      }

      await jobsRepo.updateJobState(job.jobId, { status: "awaiting_approval" });
      await auditStore?.logEvent({
        entityType: "job",
        entityId: job.jobId,
        action: "approval_card_dispatched",
        actor: "orchestrator",
        details: { matchScore: job.matchScore },
      });
      dispatchedCount += 1;
    } else {
      if (job.status !== "queued_cap") {
        await jobsRepo.updateJobState(job.jobId, { status: "queued_cap" });
        await auditStore?.logEvent({
          entityType: "job",
          entityId: job.jobId,
          action: "job_queued_cap",
          actor: "orchestrator",
          details: { matchScore: job.matchScore, dailyCap },
        });
      }
      queuedCapCount += 1;
    }
  }

  logger?.info(
    { dailyCap, appliedToday, remainingSlots, dispatchedCount, queuedCapCount },
    "Approval batch dispatch finished"
  );

  setAgentLiveState("orchestrator", "done", `dispatched ${dispatchedCount}`);
  return {
    dailyCap,
    appliedToday,
    remainingSlots,
    dispatchedCount,
    queuedCapCount,
  };
}

/**
 * Runs discovery + approval batch sequentially/staggered for all active users in MongoDB.
 * Errors on one user are recorded on that user's status without blocking other users.
 */
export async function runMultiUserDiscoveryCycle({
  db,
  usersRepo,
  baseConfig,
  embeddingsClient = null,
  telegramService = null,
  encryptionKey = process.env.ENCRYPTION_KEY,
  staggerDelayMs = 1500,
  fetchFn = globalThis.fetch,
  logger = null,
}) {
  const users = await usersRepo.listActiveUsers();
  const centralJobsRepo = db ? createCentralJobsRepository(db) : null;
  if (centralJobsRepo && (baseConfig.careerPages?.length || baseConfig.careerPagesSheetUrl)) {
    try {
      let allPages = [...(baseConfig.careerPages ?? [])];
      if (baseConfig.careerPagesSheetUrl) {
        const sheetEntries = await fetchCareerPagesFromSheet(baseConfig.careerPagesSheetUrl, {
          fetchFn,
          logger,
        });
        allPages = [...allPages, ...sheetEntries];
      }
      if (allPages.length > 0) {
        await syncCentralAtsPool({
          centralJobsRepo,
          careerPages: allPages,
          recencyDays: baseConfig.matching?.recencyDays ?? 2,
          fetchFn,
          logger,
        });
      }
    } catch (err) {
      logger?.warn({ error: err.message }, "Central ATS pool sync failed; continuing per-user runs");
    }
  }
  const results = [];

  for (let i = 0; i < users.length; i += 1) {
    const userDoc = users[i];
    if (i > 0 && staggerDelayMs > 0) {
      await new Promise((r) => setTimeout(r, staggerDelayMs));
    }

    try {
      const ctx = buildUserContext({
        userDoc,
        db,
        baseConfig,
        embeddingsClient,
        encryptionKey,
        logger,
      });

      const discovery = await runDiscoveryCycle({
        config: ctx.config,
        db,
        jobsRepo: ctx.jobsRepo,
        auditStore: ctx.auditStore,
        llmClient: ctx.llmClient,
        embeddingsClient: ctx.embeddingsClient,
        profile: ctx.profile,
        googleService: ctx.googleService,
        fetchFn,
        logger,
      });

      const dispatch = await dispatchApprovalBatch({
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

      await usersRepo.updateRunStatus(ctx.userId, {
        lastRunAt: new Date(),
        lastRunStatus: "succeeded",
        lastError: null,
      });

      results.push({ userId: ctx.userId, status: "succeeded", discovery, dispatch });
    } catch (err) {
      await usersRepo.updateRunStatus(userDoc.userId, {
        lastRunAt: new Date(),
        lastRunStatus: "failed",
        lastError: err.message,
      });
      logger?.warn({ userId: userDoc.userId, error: err.message }, "User discovery run failed");
      results.push({ userId: userDoc.userId, status: "failed", error: err.message });
    }
  }

  return results;
}
