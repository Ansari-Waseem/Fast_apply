import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import { loadMasterProfile } from "../src/profile/schema.js";
import { createInMemoryDb, createAuditStore } from "../src/db/audit.js";
import { createJobsRepository } from "../src/db/jobs.js";
import { createApplicationsRepository } from "../src/db/applications.js";
import { createLlmClient } from "../src/llm/index.js";
import { createGoogleService } from "../src/services/google.js";
import { findAvailableSlots } from "../src/utils/calendar.js";
import { runSchedulingAndFollowUpAgent } from "../src/agents/scheduling.js";
import { createHitlDecisionHandler } from "../src/services/hitlRouter.js";
import { parseTelegramCallback } from "../src/services/telegram.js";

const profile = loadMasterProfile(path.resolve("profile/master_profile.example.json"));

describe("M5 Calendar Tool Calling, Scheduling & Follow-Up Drafts", () => {
  it("parses draft:send and draft:discard Telegram callbacks", () => {
    assert.deepEqual(parseTelegramCallback("draft:send:r_12345"), {
      actionType: "draft",
      decision: "send",
      entityId: "r_12345",
    });
    assert.deepEqual(parseTelegramCallback("draft:discard:r-987"), {
      actionType: "draft",
      decision: "discard",
      entityId: "r-987",
    });
  });

  it("computes conflict-free weekday interview slots excluding busy intervals", () => {
    // Monday 2026-12-07 09:00 UTC -> next day is Tuesday 2026-12-08
    const start = new Date("2026-12-07T09:00:00Z");
    const tuesday10 = new Date(start);
    tuesday10.setDate(start.getDate() + 1);
    tuesday10.setHours(10, 0, 0, 0);
    const tuesday12 = new Date(tuesday10);
    tuesday12.setHours(12, 0, 0, 0);

    const slots = findAvailableSlots({
      busySlots: [{ start: tuesday10.toISOString(), end: tuesday12.toISOString() }],
      startDate: start,
      daysAhead: 3,
      workStartHour: 10,
      workEndHour: 18,
      slotMinutes: 45,
      maxSlots: 3,
    });

    assert.equal(slots.length, 3);
    // 10:00 and 11:00 on Tuesday were busy, so first open slot must be >= 12:00
    assert.equal(new Date(slots[0].startIso).getHours(), 12);
  });

  it("blocks sendApprovedGmailDraft unless explicit approvalEventId is present", async () => {
    const googleService = createGoogleService({
      clientId: "test_id",
      clientSecret: "test_secret",
      redirectUri: "http://127.0.0.1:3847/oauth2callback",
      tokenPath: "./tokens/nonexistent_test.json",
      scopes: ["https://www.googleapis.com/auth/gmail.compose"],
    });

    await assert.rejects(
      () => googleService.sendApprovedGmailDraft({ draftId: "d1", approved: false }),
      /without explicit owner approval/
    );
    await assert.rejects(
      () =>
        googleService.sendApprovedGmailDraft({
          draftId: "d1",
          approved: true,
          approvalEventId: null,
        }),
      /without explicit owner approval/
    );
  });

  it("creates interview & 7-day follow-up Gmail drafts ONLY, enforces maxFollowUps, and sends ZERO emails", async () => {
    const db = createInMemoryDb();
    const auditStore = createAuditStore(db);
    const jobsRepo = createJobsRepository(db);
    const applicationsRepo = createApplicationsRepository(db, { jobsRepo, auditStore });
    const llm = createLlmClient({ provider: "mock" });

    const now = new Date("2026-12-10T12:00:00Z");
    const eightDaysAgo = new Date("2026-12-02T12:00:00Z");
    const twoDaysAgo = new Date("2026-12-08T12:00:00Z");

    // 1. Interview app needing availability draft
    const j1 = (await jobsRepo.upsertDiscoveredJob({ jobId: "j_int", source: "manual", company: "NovaAI", title: "AI Engineer" })).job;
    const appInt = (await applicationsRepo.createApplication({ job: j1 })).application;
    await applicationsRepo.updateApplication(appInt.applicationId, {
      status: "interview",
      recruiterContact: { name: "Priya", email: "priya@novaai.com" },
      interviewDetails: { summary: "Technical round next week" },
      lastThreadId: "thr_nova_1",
    });

    // 2. Silent app (>7 days, 0 follow-ups) -> should create follow-up #1 draft
    const j2 = (await jobsRepo.upsertDiscoveredJob({ jobId: "j_sil", source: "manual", company: "StackPulse", title: "Full Stack AI" })).job;
    const appSilent = (await applicationsRepo.createApplication({ job: j2 })).application;
    await applicationsRepo.updateApplication(appSilent.applicationId, {
      status: "under_review",
      recruiterContact: { name: "HR", email: "hr@stackpulse.io" },
      lastEmailAt: eightDaysAgo,
      followUps: [],
    });

    // 3. Recent app (2 days ago) -> should NOT follow up
    const j3 = (await jobsRepo.upsertDiscoveredJob({ jobId: "j_rec", source: "manual", company: "RecentCo", title: "Node Engineer" })).job;
    const appRecent = (await applicationsRepo.createApplication({ job: j3 })).application;
    await applicationsRepo.updateApplication(appRecent.applicationId, {
      status: "applied",
      recruiterContact: { name: "HR", email: "hr@recent.co" },
      lastEmailAt: twoDaysAgo,
    });

    // 4. Maxed-out app (already 2 follow-ups) -> should NOT create 3rd follow-up
    const j4 = (await jobsRepo.upsertDiscoveredJob({ jobId: "j_max", source: "manual", company: "MaxCo", title: "Backend Dev" })).job;
    const appMax = (await applicationsRepo.createApplication({ job: j4 })).application;
    await applicationsRepo.updateApplication(appMax.applicationId, {
      status: "under_review",
      recruiterContact: { name: "HR", email: "hr@maxco.dev" },
      lastEmailAt: eightDaysAgo,
      followUps: [
        { draftId: "d_old_1", createdAt: eightDaysAgo },
        { draftId: "d_old_2", createdAt: eightDaysAgo },
      ],
    });

    const createdDrafts = [];
    let emailsSentCount = 0;
    const mockGoogle = {
      async getCalendarBusySlots() {
        return [];
      },
      async createGmailDraft(payload) {
        const draftId = `draft_${createdDrafts.length + 1}`;
        createdDrafts.push({ draftId, ...payload });
        return { draftId, threadId: payload.threadId };
      },
      async sendApprovedGmailDraft() {
        emailsSentCount += 1;
      },
    };

    const previewCards = [];
    const mockTelegram = {
      async sendDraftApprovalCard(card) {
        previewCards.push(card);
      },
      async sendText() {},
    };

    const summary = await runSchedulingAndFollowUpAgent({
      applicationsRepo,
      googleService: mockGoogle,
      llmClient: llm,
      profile,
      followUpConfig: { daysBeforeFollowUp: 7, maxFollowUps: 2 },
      auditStore,
      telegramService: mockTelegram,
      now,
    });

    assert.equal(summary.interviewDraftsCreated, 1);
    assert.equal(summary.followUpDraftsCreated, 1);
    assert.equal(createdDrafts.length, 2);
    assert.equal(previewCards.length, 2);
    // Critical M5 guarantee: ZERO emails sent without explicit owner approval
    assert.equal(emailsSentCount, 0);

    // Only when owner explicitly taps Send Draft in Telegram does sendApprovedGmailDraft run
    const handleDecision = createHitlDecisionHandler({
      jobsRepo,
      applicationsRepo,
      profile,
      llmClient: llm,
      auditStore,
      telegramService: mockTelegram,
      googleService: mockGoogle,
    });

    await handleDecision({ actionType: "draft", decision: "discard", entityId: "draft_2" });
    assert.equal(emailsSentCount, 0);

    await handleDecision({ actionType: "draft", decision: "send", entityId: "draft_1" });
    assert.equal(emailsSentCount, 1);
  });
});
