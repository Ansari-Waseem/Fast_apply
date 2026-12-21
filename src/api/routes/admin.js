import { Router } from "express";
import { COLLECTIONS } from "../../db/client.js";
import { getStartOfDay } from "../../agents/orchestrator.js";
import { requireAdmin, requireAuth } from "../middleware/auth.js";

/**
 * Admin-only monitoring & control routes (`/api/admin/*`).
 * Never exposes encrypted tokens or raw user secrets.
 */
export function createAdminRouter({ db, usersRepo, sessionSecret = null }) {
  const router = Router();
  const auth = requireAuth({ sessionSecret });

  router.get("/api/admin/users", auth, requireAdmin, async (req, res) => {
    const users = await usersRepo.listAllUsers();
    const startOfDay = getStartOfDay();

    const summaries = await Promise.all(
      users.map(async (u) => {
        const [jobsMatched, appliedCount, runsToday] = await Promise.all([
          db.collection(COLLECTIONS.JOBS).countDocuments({ userId: u.userId }),
          db.collection(COLLECTIONS.APPLICATIONS).countDocuments({ userId: u.userId }),
          db
            .collection(COLLECTIONS.RUNS)
            .find({ userId: u.userId, startedAt: { $gte: startOfDay } })
            .toArray(),
        ]);

        const llmCallsToday = runsToday.reduce((s, r) => s + (Number(r.llmCallsUsed) || 0), 0);

        return {
          userId: u.userId,
          email: u.email,
          name: u.name,
          role: u.role,
          isActive: u.status?.isActive !== false,
          onboardingComplete: Boolean(u.status?.onboardingComplete),
          lastRunAt: u.status?.lastRunAt ?? null,
          lastRunStatus: u.status?.lastRunStatus ?? null,
          lastError: u.status?.lastError ?? null,
          jobsMatched,
          appliedCount,
          llmCallsToday,
          dailyLlmLimit: u.preferences?.dailyLlmCalls ?? 30,
        };
      })
    );

    res.json({
      totalUsers: summaries.length,
      activeUsers: summaries.filter((u) => u.isActive).length,
      usersWithErrors: summaries.filter((u) => Boolean(u.lastError)).length,
      users: summaries,
    });
  });

  router.post("/api/admin/users/:userId/toggle", auth, requireAdmin, async (req, res) => {
    const target = await usersRepo.findByUserId(req.params.userId);
    if (!target) {
      res.status(404).json({ error: "User not found." });
      return;
    }
    const nextActive = !(target.status?.isActive !== false);
    await usersRepo.updateRunStatus(target.userId, { isActive: nextActive });
    res.json({ ok: true, userId: target.userId, isActive: nextActive });
  });

  router.get("/api/admin/system", auth, requireAdmin, async (req, res) => {
    const centralCol = db.collection(COLLECTIONS.CENTRAL_JOBS);
    const runsCol = db.collection(COLLECTIONS.RUNS);

    const [totalCentralJobs, bySource, recentCentralJobs, recentRuns] = await Promise.all([
      centralCol.countDocuments({}),
      centralCol
        .aggregate([
          { $group: { _id: { $ifNull: ["$source", "unknown"] }, count: { $sum: 1 } } },
          { $sort: { count: -1 } },
        ])
        .toArray(),
      centralCol
        .find({})
        .sort({ postedAt: -1, createdAt: -1 })
        .limit(12)
        .project({ jobId: 1, title: 1, company: 1, location: 1, source: 1, postedAt: 1 })
        .toArray(),
      runsCol
        .find({})
        .sort({ startedAt: -1 })
        .limit(12)
        .project({ userId: 1, agent: 1, status: 1, llmCallsUsed: 1, startedAt: 1, endedAt: 1, error: 1 })
        .toArray(),
    ]);

    res.json({
      totalCentralJobs,
      bySource: bySource.map((s) => ({ source: s._id, count: s.count })),
      recentCentralJobs,
      recentRuns,
    });
  });

  return router;
}
