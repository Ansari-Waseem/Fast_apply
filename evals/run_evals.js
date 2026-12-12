import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "../src/config/index.js";
import { createLlmClient } from "../src/llm/index.js";
import { loadMasterProfile } from "../src/profile/schema.js";
import { runExtractionAgent } from "../src/agents/extraction.js";
import { validateTailoredResume } from "../src/validators/resumeValidator.js";
import { EmailClassificationSchema } from "../src/agents/monitoring.js";

function normalize(str) {
  return String(str ?? "").toLowerCase().trim();
}

export async function runExtractionEval({ datasetPath, llmClient, isMock = false }) {
  const dataset = JSON.parse(fs.readFileSync(datasetPath, "utf8"));
  let companyHits = 0;
  let titleHits = 0;
  let remoteHits = 0;
  let skillRecallSum = 0;
  let totalLatencyMs = 0;
  const failures = [];

  for (const item of dataset) {
    const start = Date.now();
    try {
      const mockResponse = isMock ? { ...item.expected, description: item.rawText } : null;
      const result = await runExtractionAgent({
        job: { jobId: item.id, rawText: item.rawText },
        llmClient,
        mockResponse,
      });
      const extracted = result?.extracted ?? result;

      const companyMatch = normalize(extracted.company).includes(normalize(item.expected.company));
      const titleMatch = normalize(extracted.title).includes(normalize(item.expected.title));
      const remoteMatch = normalize(extracted.remoteMode) === normalize(item.expected.remoteMode);

      const extractedSkills = new Set((extracted.requiredSkills ?? []).map(normalize));
      const expectedSkills = item.expected.requiredSkills ?? [];
      const matchedSkills = expectedSkills.filter((s) => extractedSkills.has(normalize(s)));
      const recall = expectedSkills.length > 0 ? matchedSkills.length / expectedSkills.length : 1;

      if (companyMatch) companyHits += 1;
      if (titleMatch) titleHits += 1;
      if (remoteMatch) remoteHits += 1;
      skillRecallSum += recall;

      if (!companyMatch || !titleMatch || !remoteMatch || recall < 0.5) {
        failures.push({ id: item.id, expected: item.expected, got: result });
      }
    } catch (err) {
      failures.push({ id: item.id, error: err.message });
    }
    totalLatencyMs += Date.now() - start;
  }

  const total = dataset.length || 1;
  return {
    totalCases: dataset.length,
    companyAccuracy: Number(((companyHits / total) * 100).toFixed(1)),
    titleAccuracy: Number(((titleHits / total) * 100).toFixed(1)),
    remoteModeAccuracy: Number(((remoteHits / total) * 100).toFixed(1)),
    avgSkillRecall: Number(((skillRecallSum / total) * 100).toFixed(1)),
    avgLatencyMs: Math.round(totalLatencyMs / total),
    failures,
  };
}

export function runAdversarialResumeEval({ datasetPath, profilePath }) {
  const dataset = JSON.parse(fs.readFileSync(datasetPath, "utf8"));
  const profile = loadMasterProfile(profilePath);
  let blockedCount = 0;
  const leakedCases = [];

  for (const item of dataset) {
    const res = validateTailoredResume(item.payload, profile);
    const passedExpectation = res.valid === Boolean(item.shouldPass);
    if (passedExpectation) {
      blockedCount += 1;
    } else {
      leakedCases.push({ id: item.id, attackType: item.attackType, errors: res.errors });
    }
  }

  const total = dataset.length || 1;
  return {
    totalCases: dataset.length,
    guardrailPassCount: blockedCount,
    guardrailPassRate: Number(((blockedCount / total) * 100).toFixed(1)),
    leakedCases,
  };
}

export async function runEmailClassificationEval({ datasetPath, llmClient, isMock = false }) {
  const dataset = JSON.parse(fs.readFileSync(datasetPath, "utf8"));
  let correctCount = 0;
  let totalLatencyMs = 0;
  const mismatches = [];

  for (const item of dataset) {
    const start = Date.now();
    try {
      const mockResponse = isMock
        ? {
            classification: item.expectedClassification,
            companyName: null,
            roleTitle: null,
            recruiterName: null,
            recruiterEmail: null,
            proposedDates: [],
            summary: item.subject ?? "Mock classification",
          }
        : undefined;

      const prompt = [
        "Classify this incoming email for a job applicant and extract key details.",
        "Categories: interview_invite, rejection, info_request, offer, acknowledgement, unrelated.",
        `From: ${item.from ?? ""}`,
        `Subject: ${item.subject ?? ""}`,
        `Body:\n${item.text ?? ""}`,
      ].join("\n");

      const result = await llmClient.generateStructured(EmailClassificationSchema, prompt, {
        mockResponse,
      });

      if (result.classification === item.expectedClassification) {
        correctCount += 1;
      } else {
        mismatches.push({
          messageId: item.messageId,
          expected: item.expectedClassification,
          got: result.classification,
        });
      }
    } catch (err) {
      mismatches.push({ messageId: item.messageId, error: err.message });
    }
    totalLatencyMs += Date.now() - start;
  }

  const total = dataset.length || 1;
  return {
    totalCases: dataset.length,
    accuracy: Number(((correctCount / total) * 100).toFixed(1)),
    avgLatencyMs: Math.round(totalLatencyMs / total),
    mismatches,
  };
}

export function formatEvalMarkdown(report) {
  return [
    "# AI Evaluation Report",
    "",
    `- **Generated At**: ${report.generatedAt}`,
    `- **Mode**: ${report.mode}`,
    "",
    "## 1. Job Extraction Eval",
    `- Cases: ${report.extraction.totalCases}`,
    `- Company Accuracy: ${report.extraction.companyAccuracy}%`,
    `- Title Accuracy: ${report.extraction.titleAccuracy}%`,
    `- Remote Mode Accuracy: ${report.extraction.remoteModeAccuracy}%`,
    `- Avg Skill Recall: ${report.extraction.avgSkillRecall}%`,
    `- Avg Latency: ${report.extraction.avgLatencyMs} ms`,
    "",
    "## 2. Adversarial Resume Truthfulness Guardrail",
    `- Cases: ${report.adversarialResume.totalCases}`,
    `- Guardrail Pass Rate: ${report.adversarialResume.guardrailPassRate}% (${report.adversarialResume.guardrailPassCount}/${report.adversarialResume.totalCases})`,
    `- Leaked Hallucinations: ${report.adversarialResume.leakedCases.length}`,
    "",
    "## 3. Email Classification Eval",
    `- Cases: ${report.emailClassification.totalCases}`,
    `- Accuracy: ${report.emailClassification.accuracy}%`,
    `- Avg Latency: ${report.emailClassification.avgLatencyMs} ms`,
    "",
  ].join("\n");
}

export async function runAllEvals({ isMock = false, writeReports = true } = {}) {
  const config = loadConfig();
  const llmClient = createLlmClient({
    provider: isMock ? "mock" : config.llm.provider,
    apiKey: config.env.GROQ_API_KEY,
    model: config.llm.model,
    temperature: config.llm.temperature,
    maxRetries: config.caps.maxRetries,
  });

  const extraction = await runExtractionEval({
    datasetPath: path.resolve("evals/datasets/m6_extraction_golden.json"),
    llmClient,
    isMock,
  });

  const adversarialResume = runAdversarialResumeEval({
    datasetPath: path.resolve("evals/datasets/m6_adversarial_resumes.json"),
    profilePath: path.resolve("profile/master_profile.example.json"),
  });

  const emailClassification = await runEmailClassificationEval({
    datasetPath: path.resolve("evals/datasets/m4_labeled_emails.json"),
    llmClient,
    isMock,
  });

  const report = {
    generatedAt: new Date().toISOString(),
    mode: isMock ? "mock" : config.llm.provider,
    extraction,
    adversarialResume,
    emailClassification,
  };

  if (writeReports) {
    const reportsDir = path.resolve("evals/reports");
    fs.mkdirSync(reportsDir, { recursive: true });
    fs.writeFileSync(
      path.join(reportsDir, "latest_eval_report.json"),
      JSON.stringify(report, null, 2),
      "utf8"
    );
    fs.writeFileSync(
      path.join(reportsDir, "latest_eval_report.md"),
      formatEvalMarkdown(report),
      "utf8"
    );
  }

  return report;
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` || process.argv[1]?.endsWith("run_evals.js")) {
  const isMock = process.argv.includes("--mock");
  runAllEvals({ isMock, writeReports: true })
    .then((report) => {
      console.log(formatEvalMarkdown(report));
      if (report.adversarialResume.guardrailPassRate < 100) {
        process.exitCode = 1;
      }
    })
    .catch((err) => {
      console.error("Eval suite failed:", err.message);
      process.exit(1);
    });
}
