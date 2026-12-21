import crypto from "node:crypto";
import { COLLECTIONS } from "./client.js";
import { getStartOfDay } from "../agents/orchestrator.js";

/**
 * Repository for submitted applications with strict duplicate-application protection.
 */
export function createApplicationsRepository(
  db,
  { jobsRepo = null, auditStore = null, userId = "owner" } = {}
) {
  const appsCol = db.collection(COLLECTIONS.APPLICATIONS);

  return {
    async findByJobId(jobId) {
      return appsCol.findOne({ userId, jobId });
    },

    async findByDedupeKey(dedupeKey) {
      if (!dedupeKey) return null;
      return appsCol.findOne({ userId, dedupeKey });
    },

    async findByStatus(status, { limit = 100 } = {}) {
      return appsCol.find({ userId, status }).sort({ appliedAt: -1 }).limit(limit).toArray();
    },

    async findAllActive({ limit = 200 } = {}) {
      return appsCol
        .find({ userId, status: { $in: ["applied", "under_review", "info_requested", "interview"] } })
        .sort({ appliedAt: -1 })
        .limit(limit)
        .toArray();
    },

    async countTodayApplications(now = new Date()) {
      const startOfDay = getStartOfDay(now);
      return appsCol.countDocuments({ userId, appliedAt: { $gte: startOfDay } });
    },

    /**
     * Records a confirmed application for `job`, blocking any second application
     * matching either the same jobId or the same dedupeKey.
     */
    async createApplication({ job, actor = "owner" }) {
      if (!job?.jobId) {
        throw new Error("createApplication requires a valid job with jobId.");
      }

      const existingByJob = await this.findByJobId(job.jobId);
      const existingByDedupe = existingByJob ? null : await this.findByDedupeKey(job.dedupeKey);
      const existing = existingByJob ?? existingByDedupe;

      if (existing) {
        await auditStore?.logEvent({
          entityType: "application",
          entityId: existing.applicationId,
          action: "duplicate_application_blocked",
          actor,
          details: { attemptedJobId: job.jobId, dedupeKey: job.dedupeKey ?? null },
        });
        return { created: false, duplicate: true, application: existing };
      }

      const now = new Date();
      const application = {
        applicationId: `app_${crypto.randomUUID().slice(0, 12)}`,
        userId,
        jobId: job.jobId,
        dedupeKey: job.dedupeKey ?? null,
        company: job.company ?? "Unknown Company",
        title: job.title ?? "Untitled Role",
        applyUrl: job.applyUrl ?? null,
        resumeDriveUrl: job.resumeDriveUrl ?? null,
        appliedAt: now,
        status: "applied",
        recruiterContact: null,
        interviewDetails: null,
        followUps: [],
        outcome: null,
        lastEmailAt: now,
      };

      try {
        await appsCol.insertOne(application);
      } catch (err) {
        if (err?.code === 11000) {
          const raced = await this.findByJobId(job.jobId);
          return { created: false, duplicate: true, application: raced };
        }
        throw err;
      }

      if (jobsRepo) {
        await jobsRepo.updateJobState(job.jobId, { status: "applied" });
      }

      await auditStore?.logEvent({
        entityType: "application",
        entityId: application.applicationId,
        action: "application_recorded",
        actor,
        details: { jobId: job.jobId, company: application.company, title: application.title },
      });

      return { created: true, duplicate: false, application };
    },

    async updateApplication(applicationId, fields) {
      await appsCol.updateOne(
        { userId, applicationId },
        { $set: { ...fields, updatedAt: new Date() } }
      );
    },
  };
}
