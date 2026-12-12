import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "../src/config/index.js";
import { createLogger } from "../src/utils/logger.js";
import { loadMasterProfile } from "../src/profile/schema.js";
import { createLlmClient } from "../src/llm/index.js";
import { createEmbeddingsClient } from "../src/llm/embeddings.js";
import { buildJobPipelineGraph } from "../src/graphs/jobPipelineGraph.js";
import { buildResumeHtml, renderResumePdf } from "../src/services/pdf.js";
import { createGoogleService } from "../src/services/google.js";
import { createTelegramService } from "../src/services/telegram.js";

/**
 * M1 Vertical Slice runner:
 * Runs 5 sample job descriptions through LangGraph (Extract -> Match -> Tailor <-> Validator),
 * renders validated PDFs via Playwright, and optionally uploads to Drive & sends Telegram cards.
 *
 * Usage:
 *   node scripts/run_m1_slice.js --mock       (uses MockLLM + MockEmbeddings, local PDF only)
 *   node scripts/run_m1_slice.js              (uses live Groq, local embeddings, Drive + Telegram if configured)
 */
async function main() {
  const useMock = process.argv.includes("--mock");
  const config = loadConfig();
  const logger = createLogger({ level: config.env.LOG_LEVEL, pretty: true });

  const profilePath = fs.existsSync(path.resolve("profile/master_profile.json"))
    ? path.resolve("profile/master_profile.json")
    : path.resolve("profile/master_profile.example.json");
  const profile = loadMasterProfile(profilePath);

  const sampleJds = JSON.parse(
    fs.readFileSync(path.resolve("evals/datasets/m1_sample_jds.json"), "utf8")
  );

  const llmClient = createLlmClient({
    provider: useMock ? "mock" : config.llm.provider,
    apiKey: config.env.GROQ_API_KEY,
    model: config.llm.model,
    temperature: config.llm.temperature,
    maxRetries: config.caps.maxRetries,
    logger,
    responder: useMock
      ? ({ prompt }) => {
          if (prompt.includes("Extract structured job")) {
            const companyMatch = prompt.match(/Company:\s*(.+)/);
            const roleMatch = prompt.match(/Role:\s*(.+)/);
            const locMatch = prompt.match(/Location:\s*(.+)/);
            const skillsMatch = prompt.match(/Skills:\s*(.+)/);
            const applyMatch = prompt.match(/Apply:\s*(\S+)/);
            return {
              company: companyMatch?.[1]?.trim() ?? "Example Corp",
              title: roleMatch?.[1]?.trim() ?? "Software Engineer",
              description: prompt.slice(0, 400),
              requiredSkills: (skillsMatch?.[1] ?? "Node.js, MongoDB")
                .split(",")
                .map((s) => s.trim()),
              niceToHaveSkills: [],
              minExperienceYears: 1,
              maxExperienceYears: 3,
              location: locMatch?.[1]?.trim() ?? "Remote",
              employmentType: "full_time",
              remoteMode: /remote/i.test(locMatch?.[1] ?? "") ? "remote" : "hybrid",
              postedAt: null,
              applyUrl: applyMatch?.[1]?.trim() ?? null,
            };
          }
          if (prompt.includes("borderline job match")) {
            return { rationale: "Strong Node.js and MongoDB alignment.", adjustment: 0 };
          }
          return {
            summary: profile.basics.summary,
            selectedSkillIds: profile.skills.map((s) => s.id),
            experience: profile.experience.map((e) => ({
              id: e.id,
              company: e.company,
              title: e.title,
              startDate: e.startDate,
              endDate: e.endDate,
              bullets: e.bullets.map((b) => ({ id: b.id, text: b.text })),
            })),
            projects: profile.projects.map((p) => ({
              id: p.id,
              name: p.name,
              bullets: p.bullets.map((b) => ({ id: b.id, text: b.text })),
            })),
            educationIds: profile.education.map((e) => e.id),
            certificationIds: profile.certifications.map((c) => c.id),
          };
        }
      : null,
  });

  const embeddingsClient = createEmbeddingsClient({
    provider: useMock ? "mock" : config.embeddings.provider,
    model: config.embeddings.model,
  });

  const graph = buildJobPipelineGraph({
    llmClient,
    embeddingsClient,
    profile,
    config,
    logger,
  });

  const canUploadDrive =
    !useMock && config.env.GOOGLE_CLIENT_ID && config.env.GOOGLE_CLIENT_SECRET;
  const googleService = canUploadDrive
    ? createGoogleService({
        clientId: config.env.GOOGLE_CLIENT_ID,
        clientSecret: config.env.GOOGLE_CLIENT_SECRET,
        redirectUri: config.env.GOOGLE_REDIRECT_URI,
        tokenPath: config.env.GOOGLE_TOKEN_PATH,
        scopes: config.google.scopes,
        logger,
      })
    : null;

  const canTelegram =
    !useMock && config.env.TELEGRAM_BOT_TOKEN && config.env.TELEGRAM_CHAT_ID;
  const telegramService = canTelegram
    ? createTelegramService({
        token: config.env.TELEGRAM_BOT_TOKEN,
        allowedChatId: config.env.TELEGRAM_CHAT_ID,
        auditStore: { async logEvent() {} },
        logger,
      })
    : null;

  console.log(`\n=== Running M1 Vertical Slice (${useMock ? "MOCK" : "LIVE"}) ===\n`);

  for (const jd of sampleJds) {
    const result = await graph.invoke({
      jobId: jd.jobId,
      rawText: jd.rawText,
    });

    console.log(
      `[${jd.jobId}] ${result.extracted?.company} — ${result.extracted?.title} | Score: ${result.matchScore} | Status: ${result.status}`
    );

    if (result.status !== "validated") {
      continue;
    }

    const html = buildResumeHtml({ tailored: result.tailored, profile });
    const safeFile = `${jd.jobId}_${result.extracted.company.replace(/[^a-z0-9]/gi, "_")}.pdf`;
    const localPdfPath = path.resolve("tmp", safeFile);
    await renderResumePdf({ html, outputPath: localPdfPath });
    console.log(`  -> PDF rendered: ${localPdfPath}`);

    let driveUrl = "";
    if (googleService?.hasTokens()) {
      const uploaded = await googleService.uploadResumePdf({
        rootFolderName: config.google.driveRootFolderName,
        company: result.extracted.company,
        position: result.extracted.title,
        filePath: localPdfPath,
      });
      driveUrl = uploaded.webViewLink ?? "";
      console.log(`  -> Uploaded to Drive: ${uploaded.id}`);
    }

    if (telegramService) {
      await telegramService.sendJobMatchCard({
        jobId: jd.jobId,
        extracted: result.extracted,
        matchScore: result.matchScore,
        matchDetails: result.matchDetails,
        driveUrl,
      });
      console.log("  -> Sent Telegram approval card");
    }
  }

  console.log("\nM1 Vertical Slice run complete.\n");
}

main().catch((err) => {
  console.error("M1 slice failed:", err);
  process.exit(1);
});
