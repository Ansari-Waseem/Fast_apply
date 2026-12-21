import fs from "node:fs";
import path from "node:path";
import { Router } from "express";
import { COLLECTIONS } from "../../db/client.js";
import { requireAuth } from "../middleware/auth.js";

/**
 * Per-user Dashboard & Action routes strictly scoped to `req.userId`.
 */
export function createDashboardRouter({
  db,
  usersRepo,
  sessionSecret = null,
  triggerUserScan = null,
}) {
  const router = Router();
  const auth = requireAuth({ sessionSecret });

  router.get("/api/dashboard", auth, async (req, res) => {
    const user = await usersRepo.findByUserId(req.userId);
    if (!user) {
      res.status(404).json({ error: "User not found." });
      return;
    }

    const jobs = await db
      .collection(COLLECTIONS.JOBS)
      .find({ userId: req.userId })
      .sort({ updatedAt: -1 })
      .limit(150)
      .toArray();

    const applications = await db
      .collection(COLLECTIONS.APPLICATIONS)
      .find({ userId: req.userId })
      .sort({ appliedAt: -1 })
      .limit(150)
      .toArray();

    const events = await db
      .collection(COLLECTIONS.EVENTS)
      .find({ userId: req.userId })
      .sort({ timestamp: -1 })
      .limit(20)
      .toArray();

    const emails = await db
      .collection(COLLECTIONS.EMAILS)
      .find({ userId: req.userId })
      .sort({ processedAt: -1 })
      .limit(50)
      .toArray();

    const appByJobId = new Map(applications.map((a) => [a.jobId, a]));

    const jobsList = jobs.map((j) => {
      const app = appByJobId.get(j.jobId);
      return {
        jobId: j.jobId,
        company: j.extracted?.company ?? j.company ?? "Unknown Company",
        title: j.extracted?.title ?? j.title ?? "Untitled Role",
        location: j.extracted?.location ?? j.location ?? "Unspecified",
        source: j.source ?? "ats",
        matchScore: j.matchScore ?? 0,
        status: app?.status ?? j.status ?? "discovered",
        drivePdfUrl:
          j.resumeDriveUrl ??
          (j.localPdfPath ? `/api/dashboard/pdf/${encodeURIComponent(j.jobId)}` : null),
        hasCompare: Boolean(j.tailoredResume || j.localPdfPath || j.resumeDriveUrl),
        applyUrl: j.extracted?.applyUrl ?? j.applyUrl ?? null,
        interviewPrep: j.prepPackage?.answers?.interviewPrep ?? null,
        updatedAt: j.updatedAt ?? j.createdAt ?? null,
      };
    });

    res.json({
      badges: {
        googleConnected: Boolean(user.encryptedTokens?.googleRefreshToken),
        telegramConnected: Boolean(user.telegramChatId),
        resumeUploaded: Boolean(user.masterProfile),
        aiKeySet: Boolean(user.encryptedTokens?.groqApiKey),
      },
      automation: {
        isActive: user.status?.isActive !== false,
        lastRunAt: user.status?.lastRunAt ?? null,
        lastRunStatus: user.status?.lastRunStatus ?? null,
        lastError: user.status?.lastError ?? null,
      },
      kpis: {
        scannedCount: jobs.length,
        matchedCount: jobs.filter((j) => (j.matchScore ?? 0) >= 70).length,
        pdfsReadyCount: jobs.filter((j) => Boolean(j.resumeDriveUrl || j.localPdfPath)).length,
        appliedCount: applications.length,
        interviewCount: applications.filter((a) => a.status === "interview").length,
      },
      activityFeed: events.map((ev) => ({
        time: ev.timestamp,
        action: ev.action,
        summary: `${ev.actor}: ${ev.action}${ev.entityId ? ` (${ev.entityId})` : ""}`,
      })),
      emailsList: emails.map((em) => ({
        messageId: em.messageId,
        date: em.receivedAt ?? em.processedAt ?? null,
        from: em.from || "Unknown",
        subject: em.subject || "(No subject)",
        classification: em.classification || em.kind || "recruiter",
        summary: em.summary || "",
      })),
      draftsList: applications
        .filter((a) => a.pendingDraftStatus || (a.followUps || []).length > 0 || a.interviewDetails)
        .map((a) => ({
          applicationId: a.applicationId,
          company: a.company,
          title: a.title,
          status: a.status,
          followUpCount: (a.followUps || []).length,
          proposedSlots: a.interviewDetails?.proposedSlots ?? [],
          pendingDraftStatus: a.pendingDraftStatus ?? "Saved in Gmail Drafts",
          updatedAt: a.updatedAt ?? a.appliedAt ?? null,
        })),
      jobsList,
    });
  });

  router.get("/api/dashboard/compare/:jobId", auth, async (req, res) => {
    const user = await usersRepo.findByUserId(req.userId);
    if (!user) {
      res.status(404).json({ error: "User not found." });
      return;
    }

    const job = await db
      .collection(COLLECTIONS.JOBS)
      .findOne({ userId: req.userId, jobId: req.params.jobId });
    if (!job) {
      res.status(404).json({ error: "Job not found." });
      return;
    }

    const normalizeSkills = (skills) =>
      (skills ?? []).map((s) => (typeof s === "string" ? s : s?.name || s?.id || "")).filter(Boolean);

    const normalizeExp = (exp) =>
      (exp ?? []).map((e) => ({
        company: e.company || "",
        title: e.title || "",
        highlights: e.highlights ?? e.bullets ?? [],
      }));

    const master = user.masterProfile ?? {};
    const tailored = job.tailoredResume ?? {};
    const cand = master.candidate ?? {};

    const masterSkills = normalizeSkills(master.skills);
    const tailoredSkills = normalizeSkills(tailored.skills).length
      ? normalizeSkills(tailored.skills)
      : masterSkills;

    const jdDesc = job.extracted?.description ?? job.description ?? job.rawText ?? "";
    let jdSkills = job.extracted?.requiredSkills ?? job.requiredSkills ?? [];
    if (!jdSkills.length && jdDesc) {
      jdSkills = masterSkills.filter((sk) =>
        new RegExp(`(?:^|[^a-z0-9+])${sk.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|[^a-z0-9+])`, "i").test(jdDesc)
      );
    }
    const missingSkills = job.matchDetails?.breakdown?.missingSkills ?? [];

    res.json({
      candidate: {
        name: cand.name || user.name || "Candidate",
        email: cand.email || user.email || "",
        phone: cand.phone || "",
        location: cand.location || "",
        linkedin: cand.links?.linkedin || "",
        github: cand.links?.github || "",
      },
      pdfUrl:
        job.resumeDriveUrl ??
        (job.localPdfPath ? `/api/dashboard/pdf/${encodeURIComponent(job.jobId)}` : null),
      jd: {
        company: job.extracted?.company ?? job.company ?? "Unknown Company",
        title: job.extracted?.title ?? job.title ?? "Untitled Role",
        description: jdDesc,
        requiredSkills: jdSkills,
        missingSkills,
        matchScore: job.matchScore ?? 0,
      },
      before: {
        summary: master.summary ?? "",
        skills: masterSkills,
        experience: normalizeExp(master.experience),
        projects: master.projects ?? [],
        education: master.education ?? [],
      },
      after: {
        summary: tailored.summary ?? master.summary ?? "",
        skills: tailoredSkills,
        experience: normalizeExp(tailored.experience).length
          ? normalizeExp(tailored.experience)
          : normalizeExp(master.experience),
        projects: tailored.projects ?? master.projects ?? [],
        education: tailored.education ?? master.education ?? [],
      },
    });
  });

  router.get("/api/dashboard/pdf-diff/:jobId", auth, async (req, res) => {
    try {
      const user = await usersRepo.findByUserId(req.userId);
      const job = await db
        .collection(COLLECTIONS.JOBS)
        .findOne({ userId: req.userId, jobId: req.params.jobId });
      if (!user || !job) {
        res.status(404).json({ error: "Job or user not found." });
        return;
      }

      const fallbackUpload = path.resolve(`tmp/uploads/${req.userId}_master.pdf`);
      const masterPath =
        (user?.masterProfile?.masterPdfPath && fs.existsSync(user.masterProfile.masterPdfPath)
          ? user.masterProfile.masterPdfPath
          : null) || (fs.existsSync(fallbackUpload) ? fallbackUpload : null);

      const pdfParseMod = await import("pdf-parse");
      const pdfParse = pdfParseMod.default ?? pdfParseMod;

      const extractLines = async (filePath) => {
        if (!filePath || !fs.existsSync(filePath)) return [];
        const parsed = await pdfParse(fs.readFileSync(filePath));
        return String(parsed.text || "")
          .split(/\r?\n/)
          .map((l) => l.replace(/\s+/g, " ").trim())
          .filter(Boolean);
      };

      const [beforeRaw, afterRaw] = await Promise.all([
        extractLines(masterPath),
        extractLines(job.localPdfPath),
      ]);

      const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      const beforeSet = new Set(beforeRaw.map(norm));
      const afterSet = new Set(afterRaw.map(norm));

      res.json({
        beforeLines: beforeRaw.map((text) => ({
          text,
          changed: !afterSet.has(norm(text)),
        })),
        afterLines: afterRaw.map((text) => ({
          text,
          changed: !beforeSet.has(norm(text)),
        })),
      });
    } catch (err) {
      res.status(500).json({ error: `PDF diff failed: ${err.message}` });
    }
  });

  router.get("/api/dashboard/master-pdf", auth, async (req, res) => {
    const user = await usersRepo.findByUserId(req.userId);
    const fallbackUpload = path.resolve(`tmp/uploads/${req.userId}_master.pdf`);
    const pdfPath =
      (user?.masterProfile?.masterPdfPath && fs.existsSync(user.masterProfile.masterPdfPath)
        ? user.masterProfile.masterPdfPath
        : null) || (fs.existsSync(fallbackUpload) ? fallbackUpload : null);

    if (!pdfPath) {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.status(200).send(
        `<div style="font-family:system-ui;padding:24px;color:#263137;">
          <h3 style="margin:0 0 8px;">Master PDF not saved yet</h3>
          <p style="font-size:13px;color:#6b727f;">Go to <a href="/onboarding" target="_top" style="color:#0b5868;font-weight:600;">Setup / Onboarding</a> and upload your Master Resume PDF once to view it here.</p>
        </div>`
      );
      return;
    }
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "inline");
    fs.createReadStream(pdfPath).pipe(res);
  });

  router.get("/api/dashboard/pdf/:jobId", auth, async (req, res) => {
    const job = await db
      .collection(COLLECTIONS.JOBS)
      .findOne({ userId: req.userId, jobId: req.params.jobId });
    if (!job?.localPdfPath || !fs.existsSync(job.localPdfPath)) {
      res.status(404).json({ error: "PDF not found." });
      return;
    }
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "inline");
    fs.createReadStream(job.localPdfPath).pipe(res);
  });

  router.post("/api/automation/toggle", auth, async (req, res) => {
    const user = await usersRepo.findByUserId(req.userId);
    if (!user) {
      res.status(404).json({ error: "User not found." });
      return;
    }
    const nextActive = !(user.status?.isActive !== false);
    await usersRepo.updateRunStatus(req.userId, { isActive: nextActive });
    res.json({ ok: true, isActive: nextActive });
  });

  router.post("/api/scan/now", auth, async (req, res) => {
    if (typeof triggerUserScan !== "function") {
      res.json({ ok: true, started: false, message: "Scan runner not attached." });
      return;
    }
    const user = await usersRepo.findByUserId(req.userId);
    if (!user) {
      res.status(404).json({ error: "User not found." });
      return;
    }

    await usersRepo.updateRunStatus(req.userId, { lastRunStatus: "running" });
    Promise.resolve(triggerUserScan(user)).catch(async (err) => {
      await usersRepo.updateRunStatus(req.userId, {
        lastRunAt: new Date(),
        lastRunStatus: "failed",
        lastError: err.message,
      });
    });
    res.json({ ok: true, started: true });
  });

  return router;
}
