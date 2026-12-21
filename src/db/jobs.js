import crypto from "node:crypto";
import { COLLECTIONS } from "./client.js";
import { canonicalizeUrl, computeDedupeKey } from "../utils/dedupe.js";

/**
 * Repository for reading and updating jobs & emails cleanly in MongoDB (or in-memory test DB).
 */
export function createJobsRepository(db, { userId = "owner" } = {}) {
  const jobsCol = db.collection(COLLECTIONS.JOBS);
  const emailsCol = db.collection(COLLECTIONS.EMAILS);

  return {
    /**
     * Inserts a discovered job only if its dedupeKey has not been seen before for this user.
     * Returns { inserted: boolean, duplicate: boolean, job }.
     */
    async upsertDiscoveredJob(input) {
      const canonicalUrl = canonicalizeUrl(input.applyUrl);
      const dedupeKey = input.dedupeKey ?? computeDedupeKey({ ...input, applyUrl: canonicalUrl });

      const existing = await jobsCol.findOne({ userId, dedupeKey });
      if (existing) {
        return { inserted: false, duplicate: true, job: existing };
      }

      const now = new Date();
      const doc = {
        jobId: input.jobId ?? `job_${crypto.randomUUID().slice(0, 12)}`,
        userId,
        dedupeKey,
        source: input.source,
        company: input.company || "Unknown Company",
        title: input.title || "Untitled Role",
        location: input.location || "Unspecified",
        rawText: input.rawText ?? "",
        description: input.description ?? "",
        requiredSkills: input.requiredSkills ?? [],
        experience: input.experience ?? null,
        employmentType: input.employmentType ?? "unknown",
        postedAt: input.postedAt ?? null,
        applyUrl: canonicalUrl || input.applyUrl || null,
        matchScore: null,
        matchDetails: null,
        status: "discovered",
        resumePath: null,
        resumeDriveUrl: null,
        createdAt: now,
        updatedAt: now,
      };

      try {
        await jobsCol.insertOne(doc);
        return { inserted: true, duplicate: false, job: doc };
      } catch (err) {
        // Handle MongoDB E11000 duplicate key race cleanly
        if (err?.code === 11000) {
          const raced = await jobsCol.findOne({ userId, dedupeKey });
          return { inserted: false, duplicate: true, job: raced };
        }
        throw err;
      }
    },

    async findByJobId(jobId) {
      return jobsCol.findOne({ userId, jobId });
    },

    async findByStatus(status, { limit = 50, sortByScoreDesc = false } = {}) {
      const sort = sortByScoreDesc ? { matchScore: -1, createdAt: 1 } : { createdAt: 1 };
      return jobsCol.find({ userId, status }).sort(sort).limit(limit).toArray();
    },

    async findByStatuses(statuses, { limit = 50, sortByScoreDesc = false } = {}) {
      const sort = sortByScoreDesc ? { matchScore: -1, createdAt: 1 } : { createdAt: 1 };
      return jobsCol.find({ userId, status: { $in: statuses } }).sort(sort).limit(limit).toArray();
    },

    async updateJobState(jobId, fields) {
      await jobsCol.updateOne(
        { userId, jobId },
        { $set: { ...fields, updatedAt: new Date() } }
      );
    },

    async hasProcessedEmail(messageId) {
      const found = await emailsCol.findOne({ userId, messageId });
      return Boolean(found);
    },

    async recordEmail(emailDoc) {
      const existing = await emailsCol.findOne({ userId, messageId: emailDoc.messageId });
      if (existing) return existing;
      const doc = {
        ...emailDoc,
        userId,
        processedAt: new Date(),
      };
      await emailsCol.insertOne(doc);
      return doc;
    },

    async getUnmatchedEmails() {
      return emailsCol.find({ userId, kind: "unmatched" }).sort({ processedAt: -1 }).toArray();
    },
  };
}
