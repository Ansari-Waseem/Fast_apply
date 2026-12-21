import fs from "node:fs";
import { Router } from "express";
import { COLLECTIONS } from "../../db/client.js";
import { canonicalizeUrl } from "../../utils/dedupe.js";
import { requireAuth, signSessionToken } from "../middleware/auth.js";

/**
 * Chrome Extension routes:
 * - `GET /api/extension/token`: issues a Bearer token for pairing the Chrome Extension.
 * - `GET /api/extension/prep?url=...`: returns candidate profile, Q&A, 10-Min Prep, and tailored PDF base64.
 */
export function createExtensionRouter({ db, usersRepo, sessionSecret = null }) {
  const router = Router();
  const auth = requireAuth({ sessionSecret });

  router.get("/api/extension/token", auth, async (req, res) => {
    const token = signSessionToken(
      { userId: req.userId, email: req.userEmail, role: req.userRole },
      sessionSecret
    );
    res.json({ token });
  });

  router.get("/api/extension/prep", auth, async (req, res) => {
    const user = await usersRepo.findByUserId(req.userId);
    if (!user) {
      res.status(404).json({ error: "User not found." });
      return;
    }

    const targetUrl = canonicalizeUrl(String(req.query.url || ""));
    const userJobs = await db
      .collection(COLLECTIONS.JOBS)
      .find({ userId: req.userId })
      .sort({ updatedAt: -1 })
      .limit(100)
      .toArray();

    let matchedJob = null;
    if (targetUrl) {
      matchedJob = userJobs.find((j) => {
        const jUrl = canonicalizeUrl(j.extracted?.applyUrl ?? j.applyUrl ?? "");
        return jUrl && (jUrl === targetUrl || targetUrl.includes(jUrl) || jUrl.includes(targetUrl));
      });
    }
    if (!matchedJob) {
      matchedJob = userJobs.find((j) => Boolean(j.prepPackage || j.tailoredResume)) ?? userJobs[0] ?? null;
    }

    let resumePdfBase64 = null;
    if (matchedJob?.localPdfPath && fs.existsSync(matchedJob.localPdfPath)) {
      resumePdfBase64 = fs.readFileSync(matchedJob.localPdfPath).toString("base64");
    }

    const basics = user.masterProfile?.basics ?? {};
    const cand = user.masterProfile?.candidate ?? {};
    const links = cand.links ?? {};
    const linkList = Array.isArray(basics.links) ? basics.links : [];
    const findLink = (kw) => linkList.find((l) => String(l.label || l.url).toLowerCase().includes(kw))?.url || "";
    const company = matchedJob?.extracted?.company ?? matchedJob?.company ?? "Company";
    const title = matchedJob?.extracted?.title ?? matchedJob?.title ?? "Role";
    const safeFile = `${company}_${title}_Resume.pdf`.replace(/[^a-zA-Z0-9._-]+/g, "_");

    res.json({
      candidate: {
        name: basics.fullName || cand.name || user.name || "",
        email: basics.email || cand.email || user.email || "",
        phone: basics.phone || cand.phone || "",
        location: basics.location || cand.location || "",
        linkedin: links.linkedin || findLink("linkedin"),
        github: links.github || findLink("github"),
        portfolio: links.portfolio || findLink("portfolio"),
      },
      job: matchedJob
        ? {
            jobId: matchedJob.jobId,
            company,
            title,
            applyUrl: matchedJob.extracted?.applyUrl ?? matchedJob.applyUrl ?? null,
          }
        : null,
      answers: matchedJob?.prepPackage?.answers ?? {
        whyGoodFit: basics.summary ?? user.masterProfile?.summary ?? "",
      },
      interviewPrep: matchedJob?.prepPackage?.answers?.interviewPrep ?? null,
      resumePdfBase64,
      fileName: safeFile,
    });
  });

  return router;
}
