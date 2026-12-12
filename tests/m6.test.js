import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createAuditStore, createInMemoryDb } from "../src/db/audit.js";
import { COLLECTIONS } from "../src/db/client.js";
import {
  buildDailySummary,
  createHealthTracker,
  formatDailySummaryText,
  runDailySummaryAgent,
  runStartupCatchUp,
} from "../src/agents/reporter.js";
import { runAllEvals } from "../evals/run_evals.js";

describe("M6 Evals, Hardening & Observability", () => {
  it("aggregates 24h metrics, LLM budget, and failures in daily summary", async () => {
    const db = createInMemoryDb();
    const auditStore = createAuditStore(db);
    const now = new Date();

    await db.collection(COLLECTIONS.JOBS).insertOne({
      jobId: "j1",
      status: "awaiting_approval",
      createdAt: now,
    });
    await db.collection(COLLECTIONS.JOBS).insertOne({
      jobId: "j2",
      status: "queued_cap",
      createdAt: now,
    });
    await db.collection(COLLECTIONS.APPLICATIONS).insertOne({
      jobId: "j3",
      status: "applied",
      updatedAt: now,
    });
    await db.collection(COLLECTIONS.EMAILS).insertOne({
      messageId: "em1",
      matched: false,
      processedAt: now,
    });
    await db.collection(COLLECTIONS.RUNS).insertOne({
      runId: "r1",
      agent: "email_discovery",
      status: "failed",
      startedAt: now,
      llmCallsUsed: 12,
      error: "Gmail timeout",
    });

    const summary = await buildDailySummary({
      db,
      config: { caps: { dailyApplications: 10 }, llm: { dailyCallBudget: 150 } },
      now,
    });

    assert.equal(summary.jobsDiscovered, 2);
    assert.equal(summary.awaitingApproval, 1);
    assert.equal(summary.queuedCap, 1);
    assert.equal(summary.appliedToday, 1);
    assert.equal(summary.unmatchedEmails, 1);
    assert.equal(summary.llmCallsUsed, 12);
    assert.equal(summary.failedRuns.length, 1);

    const text = formatDailySummaryText(summary);
    assert.match(text, /Gmail timeout/);
    assert.match(text, /Daily AI Usage: 12\/150/);

    const sentAlerts = [];
    const telegramService = {
      async sendStatusAlert(payload) {
        sentAlerts.push(payload);
      },
    };
    await runDailySummaryAgent({
      db,
      config: { caps: { dailyApplications: 10 }, llm: { dailyCallBudget: 150 } },
      auditStore,
      telegramService,
      now,
    });
    assert.equal(sentAlerts.length, 1);
  });

  it("fires Telegram health alert after 3 consecutive failures and resets on success", async () => {
    const db = createInMemoryDb();
    const auditStore = createAuditStore(db);
    const alerts = [];
    const tracker = createHealthTracker({
      threshold: 3,
      auditStore,
      telegramService: {
        async sendStatusAlert(msg) {
          alerts.push(msg);
        },
      },
    });

    await tracker.recordFailure("discovery", new Error("err 1"));
    await tracker.recordFailure("discovery", new Error("err 2"));
    assert.equal(alerts.length, 0);

    await tracker.recordFailure("discovery", new Error("err 3"));
    assert.equal(alerts.length, 1);
    assert.match(alerts[0].title, /HEALTH ALERT: discovery/);

    tracker.recordSuccess("discovery");
    assert.equal(tracker.getFailureCount("discovery"), 0);
  });

  it("runs startup catch-up when recent runs are missing and skips when fresh", async () => {
    const db = createInMemoryDb();
    const auditStore = createAuditStore(db);
    const now = new Date();

    let discoveryCalls = 0;
    let summaryCalls = 0;

    const first = await runStartupCatchUp({
      db,
      auditStore,
      now,
      onMissedDiscovery: async () => {
        discoveryCalls += 1;
      },
      onMissedSummary: async () => {
        summaryCalls += 1;
      },
    });

    assert.equal(first.ranDiscoveryCatchUp, true);
    assert.equal(first.ranSummaryCatchUp, true);
    assert.equal(discoveryCalls, 1);
    assert.equal(summaryCalls, 1);

    await db.collection(COLLECTIONS.RUNS).insertOne({
      runId: "r_ok_1",
      agent: "email_discovery",
      status: "succeeded",
      startedAt: now,
    });
    await db.collection(COLLECTIONS.RUNS).insertOne({
      runId: "r_ok_2",
      agent: "daily_summary",
      status: "succeeded",
      startedAt: now,
    });

    const second = await runStartupCatchUp({
      db,
      auditStore,
      now,
      onMissedDiscovery: async () => {
        discoveryCalls += 1;
      },
      onMissedSummary: async () => {
        summaryCalls += 1;
      },
    });

    assert.equal(second.ranDiscoveryCatchUp, false);
    assert.equal(second.ranSummaryCatchUp, false);
  });

  it("passes 100% of adversarial resume guardrail evals in mock mode", async () => {
    const report = await runAllEvals({ isMock: true, writeReports: false });
    assert.equal(report.extraction.totalCases, 20);
    assert.equal(report.extraction.companyAccuracy, 100);
    assert.equal(report.adversarialResume.totalCases, 20);
    assert.equal(report.adversarialResume.guardrailPassRate, 100);
    assert.equal(report.adversarialResume.leakedCases.length, 0);
    assert.equal(report.emailClassification.accuracy, 100);
  });
});
