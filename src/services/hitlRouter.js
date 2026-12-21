import { runApplicationPrepAgent } from "../agents/applicationPrep.js";

/**
 * Handles owner button clicks from Telegram (Approve/Skip match cards, and I Applied/Skip prep cards).
 * Ensures every state transition and application confirmation goes through explicit owner action.
 */
export function createHitlDecisionHandler({
  jobsRepo,
  applicationsRepo,
  profile,
  llmClient,
  auditStore = null,
  telegramService = null,
  googleService = null,
  chatId = null,
  fetchFn = globalThis.fetch,
  logger = null,
}) {
  return async function handleTelegramDecision({
    actionType = "decision",
    decision,
    entityId,
    chatId: decisionChatId = null,
  }) {
    const targetChatId = decisionChatId ?? chatId;
    if (actionType === "draft") {
      if (decision === "discard") {
        await auditStore?.logEvent({
          entityType: "draft",
          entityId,
          action: "draft_discarded",
          actor: "owner",
        });
        await telegramService?.sendText(
          `Draft ${entityId} marked as discarded (kept unsent).`,
          targetChatId ?? undefined
        );
        return { status: "discarded" };
      }

      if (decision === "send") {
        if (!googleService) {
          throw new Error("Google service is required to send an approved draft.");
        }
        const approvalEvent = await auditStore?.logEvent({
          entityType: "draft",
          entityId,
          action: "draft_approved_for_send",
          actor: "owner",
        });

        await googleService.sendApprovedGmailDraft({
          draftId: entityId,
          approved: true,
          approvalEventId: approvalEvent?.eventId ?? `owner_${Date.now()}`,
        });

        await telegramService?.sendText(
          `Approved Gmail draft ${entityId} has been sent.`,
          targetChatId ?? undefined
        );
        return { status: "draft_sent" };
      }

      return { status: "ignored" };
    }

    const job = await jobsRepo.findByJobId(entityId);
    if (!job) {
      logger?.warn({ entityId }, "Telegram decision received for unknown jobId");
      await telegramService?.sendText(
        `Could not find job ${entityId} in database.`,
        targetChatId ?? undefined
      );
      return { status: "not_found" };
    }

    if (actionType === "decision") {
      if (decision === "skip") {
        await jobsRepo.updateJobState(entityId, { status: "skipped" });
        await auditStore?.logEvent({
          entityType: "job",
          entityId,
          action: "job_skipped",
          actor: "owner",
        });
        return { status: "skipped" };
      }

      if (decision === "approve") {
        await jobsRepo.updateJobState(entityId, { status: "approved" });
        await auditStore?.logEvent({
          entityType: "job",
          entityId,
          action: "job_approved",
          actor: "owner",
        });

        const prep = await runApplicationPrepAgent({
          job,
          profile,
          llmClient,
          auditStore,
          fetchFn,
          logger,
        });

        await jobsRepo.updateJobState(entityId, {
          status: prep.status,
          prepPackage: prep.prepPackage,
          gateReason: prep.gateReason,
        });

        await telegramService?.sendApplyPackageCard({
          ...(targetChatId ? { chatId: targetChatId } : {}),
          job,
          prepPackage: prep.prepPackage,
          gateReason: prep.gateReason,
        });

        return { status: prep.status, prepPackage: prep.prepPackage };
      }
    }

    if (actionType === "applied") {
      if (decision === "skip") {
        await jobsRepo.updateJobState(entityId, { status: "skipped" });
        await auditStore?.logEvent({
          entityType: "job",
          entityId,
          action: "job_skipped_after_prep",
          actor: "owner",
        });
        return { status: "skipped" };
      }

      if (decision === "confirm") {
        const res = await applicationsRepo.createApplication({ job, actor: "owner" });
        if (res.duplicate) {
          await telegramService?.sendText(
            `Duplicate blocked: you already applied to ${job.title} at ${job.company}.`,
            targetChatId ?? undefined
          );
          return { status: "duplicate_blocked", application: res.application };
        }

        await telegramService?.sendText(
          `Application recorded for ${job.title} at ${job.company}. Tracking replies in Gmail.`,
          targetChatId ?? undefined
        );
        return { status: "applied", application: res.application };
      }
    }

    return { status: "ignored" };
  };
}
