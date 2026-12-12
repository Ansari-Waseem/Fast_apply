import { COLLECTIONS } from "../db/client.js";
import { setAgentLiveState } from "../ui/telemetry.js";

/**
 * Collects 24-hour operational metrics, pending items, LLM quota usage,
 * and all failures from MongoDB for the daily summary report.
 */
export async function buildDailySummary({ db, config, now = new Date() }) {
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);

  const [recentJobs, recentApps, recentEmails, recentRuns, recentEvents] = await Promise.all([
    db.collection(COLLECTIONS.JOBS).find({ createdAt: { $gte: since } }).toArray(),
    db.collection(COLLECTIONS.APPLICATIONS).find({ updatedAt: { $gte: since } }).toArray(),
    db.collection(COLLECTIONS.EMAILS).find({ processedAt: { $gte: since } }).toArray(),
    db.collection(COLLECTIONS.RUNS).find({ startedAt: { $gte: since } }).toArray(),
    db.collection(COLLECTIONS.EVENTS).find({ timestamp: { $gte: since } }).toArray(),
  ]);

  const [awaitingApprovalCount, queuedCapCount, pendingDraftsCount] = await Promise.all([
    db.collection(COLLECTIONS.JOBS).countDocuments({ status: "awaiting_approval" }),
    db.collection(COLLECTIONS.JOBS).countDocuments({ status: "queued_cap" }),
    db.collection(COLLECTIONS.APPLICATIONS).countDocuments({ pendingDraftStatus: "awaiting_send_approval" }),
  ]);

  const llmCallsUsed = recentRuns.reduce((sum, r) => sum + (r.llmCallsUsed ?? 0), 0);
  const failedRuns = recentRuns
    .filter((r) => r.status === "failed")
    .map((r) => ({ agent: r.agent, error: r.error ?? "unknown_error" }));

  const errorEvents = recentEvents
    .filter((e) => String(e.action ?? "").includes("failed") || String(e.action ?? "").includes("error"))
    .map((e) => ({ action: e.action, details: e.details?.error ?? e.entityId ?? "" }));

  return {
    generatedAt: now.toISOString(),
    jobsDiscovered: recentJobs.length,
    jobsMatched: recentJobs.filter((j) =>
      ["matched", "validated", "awaiting_approval", "approved", "prepared", "applied"].includes(j.status)
    ).length,
    jobsFiltered: recentJobs.filter((j) => j.status === "filtered" || j.status === "low_match").length,
    awaitingApproval: awaitingApprovalCount,
    queuedCap: queuedCapCount,
    applicationsUpdated: recentApps.length,
    appliedToday: recentApps.filter((a) => a.status === "applied").length,
    dailyCap: config?.caps?.dailyApplications ?? 10,
    emailsScanned: recentEmails.length,
    unmatchedEmails: recentEmails.filter((e) => e.matched === false).length,
    pendingDrafts: pendingDraftsCount,
    llmCallsUsed,
    dailyLlmBudget: config?.llm?.dailyCallBudget ?? 150,
    failedRuns,
    errorEvents,
  };
}

function summarizeError(raw) {
  const msg = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!msg) return "An unexpected issue occurred";
  if (msg.includes("rate_limit_exceeded") || msg.includes("429")) {
    return "Daily free AI limit reached — will resume automatically";
  }
  if (msg.includes("output_parse_failed") || msg.includes("tool_use_failed")) {
    return "1 email/job could not be read cleanly by AI (skipped safely)";
  }
  if (msg.includes("invalid_grant")) {
    return "Google account needs re-login (run npm run auth:google)";
  }
  if (msg.includes("Invalid To header")) {
    return "Email draft recipient header needed cleanup (already fixed)";
  }
  return msg.length > 85 ? `${msg.slice(0, 82)}...` : msg;
}

/**
 * Formats the daily summary object into a friendly, non-technical report string.
 */
export function formatDailySummaryText(summary) {
  const lines = [
    "Daily Job Assistant Summary (Last 24h)",
    "",
    "Jobs & Applications",
    `• Found: ${summary.jobsDiscovered} (${summary.jobsMatched} strong matches, ${summary.jobsFiltered} skipped)`,
    `• Waiting Approval: ${summary.awaitingApproval} | Queued for Tomorrow: ${summary.queuedCap}`,
    `• Applied Today: ${summary.appliedToday} of ${summary.dailyCap} | Updates: ${summary.applicationsUpdated}`,
    "",
    "Inbox & Drafts",
    `• Emails Checked: ${summary.emailsScanned} (Need Review: ${summary.unmatchedEmails})`,
    `• Reply Drafts Waiting: ${summary.pendingDrafts}`,
    "",
    "System Health",
    `• Daily AI Usage: ${summary.llmCallsUsed}/${summary.dailyLlmBudget}`,
  ];

  const totalFailures = summary.failedRuns.length + summary.errorEvents.length;
  if (totalFailures === 0) {
    lines.push("• Status: Everything ran smoothly with zero issues!");
  } else {
    lines.push(`• Needs Attention (${totalFailures}):`);
    const seen = new Set();
    for (const run of summary.failedRuns.slice(0, 5)) {
      const line = `  - ${summarizeError(run.error)}`;
      if (!seen.has(line)) {
        seen.add(line);
        lines.push(line);
      }
    }
    for (const ev of summary.errorEvents.slice(0, 5)) {
      const line = `  - ${summarizeError(ev.details)}`;
      if (!seen.has(line)) {
        seen.add(line);
        lines.push(line);
      }
    }
  }

  return lines.join("\n");
}

/**
 * Agent 9: Daily Reporter Agent.
 * Generates and dispatches the 24h summary via Telegram (and optional Gmail Draft).
 */
export async function runDailySummaryAgent({
  db,
  config,
  profile = null,
  auditStore = null,
  telegramService = null,
  googleService = null,
  logger = null,
  now = new Date(),
}) {
  const run = await auditStore?.startRun({ agent: "daily_summary" });
  setAgentLiveState("reporter", "running", "building 24h summary");

  try {
    const summary = await buildDailySummary({ db, config, now });
    const text = formatDailySummaryText(summary);

    if (telegramService?.sendStatusAlert) {
      await telegramService.sendStatusAlert({
        type: "daily_summary",
        title: "Daily Summary Report",
        details: text,
      });
    }

    if (googleService?.hasTokens?.() && googleService?.createGmailDraft) {
      await googleService.createGmailDraft({
        to: profile?.basics?.email ?? "me",
        subject: `Daily Job Automation Summary — ${now.toISOString().slice(0, 10)}`,
        body: text,
      });
    }

    await auditStore?.logEvent({
      entityType: "system",
      entityId: "daily_summary",
      action: "daily_summary_sent",
      actor: "reporter_agent",
      details: {
        jobsDiscovered: summary.jobsDiscovered,
        appliedToday: summary.appliedToday,
        failures: summary.failedRuns.length + summary.errorEvents.length,
      },
    });

    await auditStore?.finishRun(run?.runId, { status: "succeeded", itemsProcessed: 1 });
    setAgentLiveState("reporter", "done", "daily_summary_sent");
    logger?.info({ appliedToday: summary.appliedToday }, "Daily summary dispatched");
    return summary;
  } catch (err) {
    await auditStore?.finishRun(run?.runId, { status: "failed", error: err.message });
    setAgentLiveState("reporter", "error", err.message);
    logger?.error({ error: err.message }, "Daily summary agent failed");
    throw err;
  }
}

/**
 * Tracks consecutive failures per scheduled task and sends a Telegram health alert
 * once failures reach `threshold`.
 */
export function createHealthTracker({
  threshold = 3,
  telegramService = null,
  auditStore = null,
  logger = null,
} = {}) {
  const consecutiveFailures = new Map();

  return {
    getFailureCount(taskName) {
      return consecutiveFailures.get(taskName) ?? 0;
    },

    recordSuccess(taskName) {
      consecutiveFailures.set(taskName, 0);
    },

    async recordFailure(taskName, error) {
      const next = (consecutiveFailures.get(taskName) ?? 0) + 1;
      consecutiveFailures.set(taskName, next);

      const message = error instanceof Error ? error.message : String(error);
      await auditStore?.logEvent({
        entityType: "system",
        entityId: taskName,
        action: "task_failed",
        actor: "health_tracker",
        details: { consecutiveFailures: next, error: message },
      });

      if (next >= threshold) {
        logger?.error({ taskName, consecutiveFailures: next, error: message }, "Health alert triggered");
        await auditStore?.logEvent({
          entityType: "system",
          entityId: taskName,
          action: "health_alert_triggered",
          actor: "health_tracker",
          details: { consecutiveFailures: next, error: message },
        });
        if (telegramService?.sendStatusAlert) {
          await telegramService.sendStatusAlert({
            type: "health_alert",
            title: `HEALTH ALERT: ${taskName}`,
            details: `Task "${taskName}" failed ${next} times in a row.\nLatest error: ${message}`,
          });
        }
      }

      return next;
    },
  };
}

/**
 * Checks MongoDB `runs` on startup to recover missed discovery or summary runs
 * if the host machine was powered off during scheduled cron windows.
 */
export async function runStartupCatchUp({
  db,
  onMissedDiscovery = null,
  onMissedSummary = null,
  auditStore = null,
  logger = null,
  now = new Date(),
  discoveryMaxAgeHours = 12,
  summaryMaxAgeHours = 24,
}) {
  const discoveryCutoff = new Date(now.getTime() - discoveryMaxAgeHours * 60 * 60 * 1000);
  const summaryCutoff = new Date(now.getTime() - summaryMaxAgeHours * 60 * 60 * 1000);

  const recentRuns = await db
    .collection(COLLECTIONS.RUNS)
    .find({ status: "succeeded" })
    .sort({ startedAt: -1 })
    .limit(50)
    .toArray();

  const hasRecentDiscovery = recentRuns.some(
    (r) => (r.agent === "email_discovery" || r.agent === "orchestrator") && r.startedAt >= discoveryCutoff
  );
  const hasRecentSummary = recentRuns.some(
    (r) => r.agent === "daily_summary" && r.startedAt >= summaryCutoff
  );

  const result = { ranDiscoveryCatchUp: false, ranSummaryCatchUp: false };

  if (!hasRecentDiscovery && typeof onMissedDiscovery === "function") {
    logger?.info("Startup catch-up: running missed discovery cycle");
    await onMissedDiscovery();
    result.ranDiscoveryCatchUp = true;
  }

  if (!hasRecentSummary && typeof onMissedSummary === "function") {
    logger?.info("Startup catch-up: running missed daily summary");
    await onMissedSummary();
    result.ranSummaryCatchUp = true;
  }

  if (result.ranDiscoveryCatchUp || result.ranSummaryCatchUp) {
    await auditStore?.logEvent({
      entityType: "system",
      entityId: "orchestrator",
      action: "startup_catchup",
      actor: "system",
      details: result,
    });
  }

  return result;
}
