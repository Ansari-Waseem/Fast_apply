import fs from "node:fs";
import path from "node:path";
import { Router } from "express";
import multer from "multer";
import { requireAuth } from "../middleware/auth.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

/**
 * Extracts a valid MasterProfileSchema-compatible object from raw resume text
 * so `runMatchingAgent`, `runResumeAgent`, and `validateTailoredResume` work accurately.
 */
function buildProfileFromText({ text, email, name }) {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const skillCatalog = [
    { name: "JavaScript", category: "language" },
    { name: "TypeScript", category: "language" },
    { name: "Python", category: "language" },
    { name: "Java", category: "language", exactCase: true },
    { name: "Golang", category: "language", exactCase: true },
    { name: "Node.js", category: "backend" },
    { name: "Express", category: "backend" },
    { name: "REST", category: "backend" },
    { name: "GraphQL", category: "backend" },
    { name: "React", category: "frontend" },
    { name: "Next.js", category: "frontend" },
    { name: "Tailwind", category: "frontend" },
    { name: "MongoDB", category: "database" },
    { name: "PostgreSQL", category: "database" },
    { name: "MySQL", category: "database" },
    { name: "Redis", category: "database" },
    { name: "Docker", category: "devops" },
    { name: "Kubernetes", category: "devops" },
    { name: "AWS", category: "cloud" },
    { name: "GCP", category: "cloud" },
    { name: "Git", category: "devops" },
    { name: "LangChain", category: "ai" },
    { name: "LangGraph", category: "ai" },
    { name: "RAG", category: "ai" },
  ];

  const escapeRe = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matched = skillCatalog.filter((item) => {
    const flags = item.exactCase ? "" : "i";
    const re = new RegExp(`(?:^|[^a-zA-Z0-9+])${escapeRe(item.name)}(?:$|[^a-zA-Z0-9+])`, flags);
    return re.test(text);
  });

  const skillsList = (matched.length ? matched : [
    { name: "JavaScript", category: "language" },
    { name: "Node.js", category: "backend" },
  ]).map((s, idx) => ({
    id: `sk_${idx + 1}`,
    name: s.name,
    aliases: [],
    category: s.category,
    level: "intermediate",
  }));

  const phoneMatch = String(text || "").match(/(?:\+?\d[\d\s-]{8,14}\d)/);
  const bulletLines = lines
    .filter((l) => l.length > 20 && !/@|http|linkedin\.com|github\.com/i.test(l))
    .slice(0, 8);

  const bullets = (bulletLines.length ? bulletLines : ["Built production full-stack software systems."]).map(
    (b, idx) => ({
      id: `b_${idx + 1}`,
      text: b.replace(/^[•\-*]\s*/, ""),
      skills: skillsList.slice(0, 4).map((s) => s.id),
      metrics: [],
    })
  );

  const summaryText =
    lines.find((l) => l.length > 50 && !/@|http/i.test(l)) ||
    `Software Engineer skilled in ${skillsList.slice(0, 5).map((s) => s.name).join(", ")}.`;

  return {
    basics: {
      fullName: name || lines[0] || "Candidate",
      headline: lines[1] && lines[1].length < 80 ? lines[1] : "Full Stack Software Engineer",
      email: email || "candidate@example.com",
      phone: phoneMatch ? phoneMatch[0].trim() : "",
      location: "India",
      yearsOfExperience: 1,
      summary: summaryText.slice(0, 400),
      links: [],
    },
    skills: skillsList,
    experience: [
      {
        id: "exp_1",
        company: "Verified Resume Experience",
        title: lines[1] && lines[1].length < 70 ? lines[1] : "Software Engineer",
        location: "",
        startDate: "2023-01",
        endDate: "Present",
        bullets,
      },
    ],
    projects: [],
    education: [],
    certifications: [],
    rawText: text.slice(0, 8000),
  };
}

/**
 * Onboarding routes: Telegram deep-link, Resume PDF upload, Preferences + Groq BYOK.
 */
export function createOnboardingRouter({
  usersRepo,
  sessionSecret = null,
  botUsername = process.env.TELEGRAM_BOT_USERNAME || "My_Job_Applying_bot",
  onOnboardingComplete = null,
}) {
  const router = Router();
  const auth = requireAuth({ sessionSecret });

  router.post("/api/onboarding/telegram-link", auth, async (req, res) => {
    const user = await usersRepo.findByUserId(req.userId);
    if (!user) {
      res.status(404).json({ error: "User not found." });
      return;
    }
    const cleanBot = String(botUsername).replace(/^@/, "");
    const link = `https://t.me/${cleanBot}?start=${user.telegramLinkToken}`;
    res.json({
      link,
      telegramConnected: Boolean(user.telegramChatId),
    });
  });

  router.post("/api/onboarding/resume", auth, upload.single("resume"), async (req, res) => {
    try {
      const user = await usersRepo.findByUserId(req.userId);
      if (!user) {
        res.status(404).json({ error: "User not found." });
        return;
      }

      let profile = null;
      if (req.body?.masterProfile) {
        profile =
          typeof req.body.masterProfile === "string"
            ? JSON.parse(req.body.masterProfile)
            : req.body.masterProfile;
      } else if (req.file?.buffer) {
        const pdfParseMod = await import("pdf-parse");
        const pdfParse = pdfParseMod.default ?? pdfParseMod;
        const parsed = await pdfParse(req.file.buffer);
        profile = buildProfileFromText({
          text: parsed.text || "",
          email: user.email,
          name: user.name,
        });
        const uploadsDir = path.resolve("tmp/uploads");
        fs.mkdirSync(uploadsDir, { recursive: true });
        const masterPdfPath = path.join(uploadsDir, `${req.userId}_master.pdf`);
        fs.writeFileSync(masterPdfPath, req.file.buffer);
        profile.masterPdfPath = masterPdfPath;
      } else {
        res.status(400).json({ error: "Upload a PDF file (`resume`) or provide `masterProfile`." });
        return;
      }

      const updated = await usersRepo.updateProfile(req.userId, profile);
      res.json({
        ok: true,
        skillsPreview: (updated?.masterProfile?.skills ?? [])
          .map((s) => (typeof s === "string" ? s : s?.name))
          .filter(Boolean)
          .slice(0, 12),
        resumeUploaded: true,
      });
    } catch (err) {
      res.status(500).json({ error: `Resume parsing failed: ${err.message}` });
    }
  });

  router.post("/api/onboarding/preferences", auth, async (req, res) => {
    const {
      targetRoles = [],
      locations = [],
      dailyApplications = 10,
      minMatchScore = 70,
      googleSheetUrl = null,
      groqApiKey = undefined,
    } = req.body ?? {};

    const cleanRoles = Array.isArray(targetRoles)
      ? targetRoles
      : String(targetRoles || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
    const cleanLocs = Array.isArray(locations)
      ? locations
      : String(locations || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);

    if (groqApiKey !== undefined && String(groqApiKey).trim()) {
      await usersRepo.updateTokens(req.userId, { groqApiKey: String(groqApiKey).trim() });
    }

    await usersRepo.updatePreferences(req.userId, {
      targetRoles: cleanRoles,
      locations: cleanLocs,
      dailyApplications: Number(dailyApplications) || 10,
      minMatchScore: Number(minMatchScore) || 70,
      googleSheetUrl: googleSheetUrl || null,
    });

    const updated = await usersRepo.updateRunStatus(req.userId, {
      onboardingComplete: true,
      isActive: true,
    });

    if (typeof onOnboardingComplete === "function") {
      Promise.resolve(onOnboardingComplete(updated)).catch(() => {});
    }

    res.json({
      ok: true,
      preferences: updated?.preferences ?? {},
      onboardingComplete: true,
    });
  });

  return router;
}
