import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { createInMemoryDb, createAuditStore } from "../src/db/audit.js";
import { createJobsRepository } from "../src/db/jobs.js";
import { createApplicationsRepository } from "../src/db/applications.js";
import { createLlmClient } from "../src/llm/index.js";
import {
  matchEmailToApplication,
  runMonitoringAgent,
} from "../src/agents/monitoring.js";

const labeledEmails = JSON.parse(
  fs.readFileSync(path.resolve("evals/datasets/m4_labeled_emails.json"), "utf8")
);

describe("M4 Gmail Monitoring, Classification & Matching", () => {
  it("matches applications by threadId, sender domain, and company/title with confidence gate", () => {
    const apps = [
      {
        applicationId: "app_1",
        company: "NovaAI Labs",
        title: "Full Stack AI Engineer",
        applyUrl: "https://novaai.com/careers/1",
        lastThreadId: "thr_known_1",
        recruiterContact: { name: "Priya", email: "priya@novaai.com" },
      },
    ];

    const byThread = matchEmailToApplication({
      email: { threadId: "thr_known_1", from: "other@gmail.com", subject: "Hi" },
      classified: { companyName: null, roleTitle: null },
      applications: apps,
    });
    assert.equal(byThread.matched, true);
    assert.equal(byThread.confidence, 0.98);

    const byCompany = matchEmailToApplication({
      email: { threadId: "thr_new", from: "hr@novaai.com", subject: "Full Stack AI Engineer" },
      classified: { companyName: "NovaAI Labs", roleTitle: "Full Stack AI Engineer" },
      applications: apps,
    });
    assert.equal(byCompany.matched, true);
    assert.ok(byCompany.confidence >= 0.7);

    const lowConf = matchEmailToApplication({
      email: { threadId: "thr_other", from: "recruiter@gmail.com", subject: "Quick chat" },
      classified: { companyName: "Unknown Startup", roleTitle: "Developer" },
      applications: apps,
    });
    assert.equal(lowConf.matched, false);
    assert.ok(lowConf.confidence < 0.7);
  });

  it("evaluates labeled recruiter emails, updates statuses, sends urgent alerts, and is idempotent", async () => {
    const db = createInMemoryDb();
    const auditStore = createAuditStore(db);
    const jobsRepo = createJobsRepository(db);
    const applicationsRepo = createApplicationsRepository(db, { jobsRepo, auditStore });

    const seedApps = [
      { jobId: "app_job_nova", company: "NovaAI Labs", title: "Full Stack AI Engineer", applyUrl: "https://novaai.com/jobs/1" },
      { jobId: "app_job_stack", company: "StackPulse", title: "Full Stack AI Developer", applyUrl: "https://stackpulse.io/jobs/2" },
      { jobId: "app_job_agentic", company: "AgenticFlow", title: "Junior AI Systems Engineer", applyUrl: "https://agenticflow.ai/jobs/3" },
      { jobId: "app_job_fin", company: "FinServe Tech", title: "Node.js API Engineer", applyUrl: "https://finserve.in/jobs/4" },
      { jobId: "app_job_cloud", company: "CloudScale Systems", title: "Backend Node.js Engineer", applyUrl: "https://cloudscale.dev/jobs/5" },
    ];

    for (const s of seedApps) {
      const { job } = await jobsRepo.upsertDiscoveredJob({ ...s, source: "manual" });
      await applicationsRepo.createApplication({ job });
    }

    const llm = createLlmClient({
      provider: "mock",
      responder: ({ prompt }) => {
        if (prompt.includes("NovaAI Labs")) {
          return {
            classification: "interview_invite",
            companyName: "NovaAI Labs",
            roleTitle: "Full Stack AI Engineer",
            recruiterName: "Priya Sharma",
            recruiterEmail: "priya@novaai.com",
            proposedDates: ["Next Tuesday 3 PM IST", "Wednesday 11 AM IST"],
            summary: "Technical interview invitation from NovaAI Labs.",
          };
        }
        if (prompt.includes("StackPulse")) {
          return {
            classification: "acknowledgement",
            companyName: "StackPulse",
            roleTitle: "Full Stack AI Developer",
            summary: "Application received by StackPulse.",
          };
        }
        if (prompt.includes("AgenticFlow")) {
          return {
            classification: "info_request",
            companyName: "AgenticFlow",
            roleTitle: "Junior AI Systems Engineer",
            summary: "Asked for notice period and start date.",
          };
        }
        if (prompt.includes("FinServe")) {
          return {
            classification: "rejection",
            companyName: "FinServe Tech",
            roleTitle: "Node.js API Engineer",
            summary: "Rejection update from FinServe Tech.",
          };
        }
        if (prompt.includes("CloudScale")) {
          return {
            classification: "offer",
            companyName: "CloudScale Systems",
            roleTitle: "Backend Node.js Engineer",
            summary: "Full-time job offer from CloudScale Systems.",
          };
        }
        if (prompt.includes("50% off cloud hosting")) {
          return {
            classification: "unrelated",
            summary: "Promotional hosting newsletter.",
          };
        }
        return {
          classification: "info_request",
          companyName: null,
          roleTitle: null,
          summary: "Ambiguous recruiter inquiry from personal Gmail.",
        };
      },
    });

    const alerts = [];
    const mockTelegram = {
      async sendStatusAlert(payload) {
        alerts.push(payload);
      },
    };

    const pass1 = await runMonitoringAgent({
      emails: labeledEmails,
      jobsRepo,
      applicationsRepo,
      llmClient: llm,
      auditStore,
      telegramService: mockTelegram,
    });

    assert.equal(pass1.emailsScanned, 7);
    assert.equal(pass1.updatedCount, 5);
    assert.equal(pass1.unmatchedCount, 1);
    assert.equal(pass1.urgentAlertsSent, 3); // interview, info_request, offer

    // Verify exact status updates in applications
    assert.equal((await applicationsRepo.findByJobId("app_job_nova")).status, "interview");
    assert.equal((await applicationsRepo.findByJobId("app_job_stack")).status, "under_review");
    assert.equal((await applicationsRepo.findByJobId("app_job_agentic")).status, "info_requested");
    assert.equal((await applicationsRepo.findByJobId("app_job_fin")).status, "rejected");
    assert.equal((await applicationsRepo.findByJobId("app_job_cloud")).status, "offer");

    // Verify ambiguous email landed in unmatched list
    const unmatched = await jobsRepo.getUnmatchedEmails();
    assert.equal(unmatched.length, 1);
    assert.equal(unmatched[0].messageId, "eval_em_7");

    // Pass 2 on exact same inbox must skip all 7 emails (idempotent!)
    const pass2 = await runMonitoringAgent({
      emails: labeledEmails,
      jobsRepo,
      applicationsRepo,
      llmClient: llm,
      auditStore,
      telegramService: mockTelegram,
    });
    assert.equal(pass2.emailsScanned, 0);
    assert.equal(pass2.emailsSkipped, 7);
    assert.equal(pass2.updatedCount, 0);
  });
});
