import { COLLECTIONS } from "./client.js";
import { canonicalizeUrl, computeDedupeKey } from "../utils/dedupe.js";

/**
 * Shared `central_jobs` repository:
 * Stores fresh ATS jobs & cached LinkedIn full JDs once across all users.
 */
export function createCentralJobsRepository(db) {
  const col = db.collection(COLLECTIONS.CENTRAL_JOBS);

  return {
    async findByDedupeKey(dedupeKey) {
      if (!dedupeKey) return null;
      return col.findOne({ dedupeKey });
    },

    async findByApplyUrl(applyUrl) {
      const canonical = canonicalizeUrl(applyUrl);
      if (!canonical) return null;
      return col.findOne({ applyUrl: canonical });
    },

    /**
     * Inserts or refreshes a job in `central_jobs` deduplicated by `dedupeKey`.
     */
    async upsertCentralJob(input) {
      const canonicalUrl = canonicalizeUrl(input.applyUrl);
      const dedupeKey = input.dedupeKey ?? computeDedupeKey({ ...input, applyUrl: canonicalUrl });
      const existing = await col.findOne({ dedupeKey });
      const now = new Date();

      if (existing) {
        if (input.description && (!existing.description || input.description.length > existing.description.length)) {
          await col.updateOne(
            { dedupeKey },
            {
              $set: {
                description: input.description,
                rawText: input.rawText ?? existing.rawText,
                postedAt: input.postedAt ?? existing.postedAt,
                updatedAt: now,
              },
            }
          );
          return { inserted: false, cached: true, updated: true, job: await col.findOne({ dedupeKey }) };
        }
        return { inserted: false, cached: true, updated: false, job: existing };
      }

      const doc = {
        dedupeKey,
        source: input.source || "ats",
        company: input.company || "Unknown Company",
        title: input.title || "Untitled Role",
        location: input.location || "Unspecified",
        description: input.description ?? "",
        rawText: input.rawText ?? "",
        applyUrl: canonicalUrl || input.applyUrl || null,
        postedAt: input.postedAt ? new Date(input.postedAt) : now,
        fetchedAt: now,
        updatedAt: now,
      };

      try {
        await col.insertOne(doc);
        return { inserted: true, cached: false, updated: false, job: doc };
      } catch (err) {
        if (err?.code === 11000) {
          return { inserted: false, cached: true, updated: false, job: await col.findOne({ dedupeKey }) };
        }
        throw err;
      }
    },

    /**
     * Counts how many jobs from a source prefix (e.g. "apify:linkedin") were fetched today.
     */
    async countFetchedToday({ source = "apify:linkedin", now = new Date() } = {}) {
      const startOfDay = new Date(now);
      startOfDay.setHours(0, 0, 0, 0);
      return col.countDocuments({ source, fetchedAt: { $gte: startOfDay } });
    },

    /**
     * Returns fresh jobs (within `maxAgeHours`) matching any user's target roles and locations.
     */
    async findRecentMatchingJobs({
      roles = [],
      locations = [],
      maxAgeHours = 48,
      limit = 50,
      now = new Date(),
    } = {}) {
      const cutoff = new Date(now.getTime() - maxAgeHours * 60 * 60 * 1000);
      const allRecent = await col
        .find({ postedAt: { $gte: cutoff } })
        .sort({ postedAt: -1 })
        .limit(500)
        .toArray();

      const roleTerms = (roles ?? []).map((r) => String(r).toLowerCase().trim()).filter(Boolean);
      const locTerms = (locations ?? []).map((l) => String(l).toLowerCase().trim()).filter(Boolean);

      const matched = allRecent.filter((job) => {
        const titleLoc = `${job.title ?? ""} ${job.description ?? ""}`.toLowerCase();
        const locStr = String(job.location ?? "").toLowerCase();

        const roleOk =
          roleTerms.length === 0 ||
          roleTerms.some((term) => titleLoc.includes(term));

        const locOk =
          locTerms.length === 0 ||
          locStr.includes("remote") ||
          locTerms.some((term) => locStr.includes(term));

        return roleOk && locOk;
      });

      return matched.slice(0, limit);
    },
  };
}
