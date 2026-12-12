import { buildCommsGraph } from "../graphs/commsGraph.js";
import { setAgentLiveState } from "../ui/telemetry.js";

/**
 * Agent 8: Scheduling & Follow-Up Agent.
 * - For `interview` applications without a draft, checks Calendar free/busy and creates a Gmail Draft.
 * - For silent active applications (>= daysBeforeFollowUp, < maxFollowUps), creates a follow-up Gmail Draft.
 * Never sends emails automatically.
 */
export async function runSchedulingAndFollowUpAgent({
  applicationsRepo,
  googleService,
  llmClient,
  profile,
  followUpConfig = { daysBeforeFollowUp: 7, maxFollowUps: 2 },
  auditStore = null,
  telegramService = null,
  logger = null,
  now = new Date(),
}) {
  setAgentLiveState("scheduling", "running", "checking Calendar & follow-ups");
  const graph = buildCommsGraph({ llmClient, googleService, now });

  let interviewDraftsCreated = 0;
  let followUpDraftsCreated = 0;

  // 1. Interview scheduling drafts
  const interviewApps = await applicationsRepo.findByStatus("interview", { limit: 50 });
  for (const app of interviewApps) {
    if (app.interviewDetails?.draftId || !app.recruiterContact?.email) continue;

    const out = await graph.invoke({
      mode: "interview_reply",
      application: app,
      profile,
    });

    if (out.status === "draft_created" && out.draftResult?.draftId) {
      interviewDraftsCreated += 1;
      await applicationsRepo.updateApplication(app.applicationId, {
        interviewDetails: {
          ...(app.interviewDetails ?? {}),
          draftId: out.draftResult.draftId,
          proposedSlots: out.availableSlots,
        },
      });

      await auditStore?.logEvent({
        entityType: "application",
        entityId: app.applicationId,
        action: "interview_draft_created",
        actor: "scheduling_agent",
        details: { draftId: out.draftResult.draftId, slots: out.availableSlots.length },
      });

      await telegramService?.sendDraftApprovalCard({
        draftId: out.draftResult.draftId,
        application: app,
        kind: "Interview Reply Draft",
        subject: out.draftContent.subject,
        body: out.draftContent.body,
      });
    }
  }

  // 2. Silence follow-up drafts
  const activeApps = await applicationsRepo.findAllActive({ limit: 200 });
  const daysThreshold = followUpConfig.daysBeforeFollowUp ?? 7;
  const maxFollowUps = followUpConfig.maxFollowUps ?? 2;

  for (const app of activeApps) {
    if (app.status !== "applied" && app.status !== "under_review") continue;
    if ((app.followUps?.length ?? 0) >= maxFollowUps) continue;
    if (!app.recruiterContact?.email) continue;

    const lastTouch = new Date(app.lastEmailAt ?? app.appliedAt);
    const silentDays = (now.getTime() - lastTouch.getTime()) / 86400000;
    if (silentDays < daysThreshold) continue;

    const out = await graph.invoke({
      mode: "follow_up",
      application: app,
      profile,
    });

    if (out.status === "draft_created" && out.draftResult?.draftId) {
      followUpDraftsCreated += 1;
      const updatedFollowUps = [
        ...(app.followUps ?? []),
        {
          draftId: out.draftResult.draftId,
          createdAt: now,
          sentAt: null,
          status: "draft_pending",
        },
      ];

      await applicationsRepo.updateApplication(app.applicationId, {
        followUps: updatedFollowUps,
        lastEmailAt: now,
      });

      await auditStore?.logEvent({
        entityType: "application",
        entityId: app.applicationId,
        action: "followup_draft_created",
        actor: "scheduling_agent",
        details: {
          draftId: out.draftResult.draftId,
          followUpNumber: updatedFollowUps.length,
        },
      });

      await telegramService?.sendDraftApprovalCard({
        draftId: out.draftResult.draftId,
        application: app,
        kind: `Follow-up #${updatedFollowUps.length} Draft`,
        subject: out.draftContent.subject,
        body: out.draftContent.body,
      });
    }
  }

  logger?.info(
    { interviewDraftsCreated, followUpDraftsCreated },
    "Scheduling & Follow-Up Agent finished"
  );
  setAgentLiveState("scheduling", "done", `drafts: ${interviewDraftsCreated + followUpDraftsCreated}`);

  return {
    interviewDraftsCreated,
    followUpDraftsCreated,
  };
}
