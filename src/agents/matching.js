import { z } from "zod";
import { cosineSimilarity } from "../llm/embeddings.js";

const BorderlineRationaleSchema = z.object({
  rationale: z.string().min(1),
  adjustment: z.number().int().min(-5).max(5).default(0),
});

function normalizeToken(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9+#.]/g, "")
    .trim();
}

/**
 * Builds a normalized lookup set of all skills and aliases from master_profile.json.
 */
export function buildProfileSkillSet(profile) {
  const set = new Set();
  for (const skill of profile.skills ?? []) {
    const main = normalizeToken(skill.name);
    if (main) set.add(main);
    for (const alias of skill.aliases ?? []) {
      const norm = normalizeToken(alias);
      if (norm) set.add(norm);
    }
  }
  return set;
}

/**
 * Stage 1 deterministic rules filter (Rs 0). Rejects blacklisted companies,
 * stale listings (> recencyDays), and mismatched locations/titles.
 */
export function applyRuleFilters(extracted, matchingConfig, now = new Date()) {
  const companyLower = extracted.company.toLowerCase();
  const blacklist = matchingConfig.blacklistedCompanies ?? [];
  if (blacklist.some((b) => companyLower.includes(b.toLowerCase()))) {
    return { passed: false, reason: "blacklisted_company" };
  }

  if (extracted.postedAt) {
    const postedDate = new Date(extracted.postedAt);
    if (!Number.isNaN(postedDate.getTime())) {
      const ageDays = (now.getTime() - postedDate.getTime()) / (1000 * 60 * 60 * 24);
      if (ageDays > matchingConfig.recencyDays) {
        return { passed: false, reason: `stale_listing_${Math.floor(ageDays)}d` };
      }
    }
  }

  if (
    matchingConfig.remotePreference === "remote" &&
    extracted.remoteMode === "onsite"
  ) {
    return { passed: false, reason: "onsite_not_remote" };
  }

  const preferredTitles = matchingConfig.preferredTitles ?? [];
  if (preferredTitles.length > 0) {
    const titleLower = extracted.title.toLowerCase();
    const matchesTitle = preferredTitles.some((t) => titleLower.includes(t.toLowerCase()));
    if (!matchesTitle) {
      return { passed: false, reason: "title_mismatch" };
    }
  }

  const preferredLocations = matchingConfig.preferredLocations ?? [];
  if (preferredLocations.length > 0 && extracted.remoteMode !== "remote") {
    const locLower = extracted.location.toLowerCase();
    const matchesLoc =
      locLower.includes("remote") ||
      preferredLocations.some((l) => locLower.includes(l.toLowerCase()));
    if (!matchesLoc) {
      return { passed: false, reason: "location_mismatch" };
    }
  }

  return { passed: true, reason: "passed_rules" };
}

/**
 * Stage 2 hybrid deterministic + embedding scorer (0 to 100) with weighted breakdown.
 */
export async function computeHybridScore({ extracted, profile, embeddingsClient }) {
  const profileSkills = buildProfileSkillSet(profile);
  const required = extracted.requiredSkills ?? [];
  const matchedSkills = [];
  const missingSkills = [];

  for (const req of required) {
    if (profileSkills.has(normalizeToken(req))) {
      matchedSkills.push(req);
    } else {
      missingSkills.push(req);
    }
  }

  // 1. Skill overlap (0..60)
  // For short email-alert snippets with no skill list, rely on Title/Location filter pass (0.85)
  const skillRatio = required.length > 0 ? matchedSkills.length / required.length : 0.85;
  const skillScore = Math.round(skillRatio * 60);

  // 2. Semantic similarity via embeddings (0..25)
  const jobSummaryText = `${extracted.title}. ${extracted.description}. Skills: ${required.join(", ")}`;
  const profileSummaryText = [
    profile.basics.headline,
    profile.basics.summary,
    ...(profile.projects ?? []).map((p) => `${p.name}: ${p.summary}`),
  ].join(" ");

  const [jobVec, profileVec] = await embeddingsClient.embedTexts([
    jobSummaryText,
    profileSummaryText,
  ]);
  const sim = Math.max(0, cosineSimilarity(jobVec, profileVec));
  const semanticScore = Math.round(Math.min(1, sim / 0.65) * 25);

  // 3. Experience alignment (0..15)
  const yrs = profile.basics.yearsOfExperience ?? 0;
  let experienceScore = 15;
  if (extracted.minExperienceYears !== null && extracted.minExperienceYears !== undefined) {
    if (yrs < extracted.minExperienceYears) {
      const gap = extracted.minExperienceYears - yrs;
      experienceScore = Math.max(0, Math.round(15 - gap * 5));
    }
  }

  const totalScore = Math.min(100, Math.max(0, skillScore + semanticScore + experienceScore));

  return {
    matchScore: totalScore,
    breakdown: {
      skillScore,
      semanticScore,
      experienceScore,
      matchedSkills,
      missingSkills,
      cosineSimilarity: Number(sim.toFixed(3)),
    },
  };
}

/**
 * Agent 4: Hybrid Matching Agent (extracted -> matched | filtered | low_match).
 * Runs cheap rules first, computes skill + embedding score, and calls Groq ONLY for borderline scores.
 */
export async function runMatchingAgent({
  jobId = "manual",
  extracted,
  profile,
  matchingConfig,
  embeddingsClient,
  llmClient = null,
  auditStore = null,
  logger = null,
  now = new Date(),
}) {
  const filterResult = applyRuleFilters(extracted, matchingConfig, now);
  if (!filterResult.passed) {
    await auditStore?.logEvent({
      entityType: "job",
      entityId: jobId,
      action: "job_filtered",
      actor: "matching_agent",
      details: { reason: filterResult.reason },
    });
    return {
      status: "filtered",
      matchScore: 0,
      matchDetails: { reason: filterResult.reason, breakdown: null, rationale: null },
    };
  }

  const scored = await computeHybridScore({ extracted, profile, embeddingsClient });
  let finalScore = scored.matchScore;
  let rationale = "Deterministic + embedding match.";

  const [minBorder, maxBorder] = matchingConfig.borderlineRange ?? [55, 75];
  if (llmClient && finalScore >= minBorder && finalScore <= maxBorder) {
    const borderPrompt = [
      "Give a brief 1-2 sentence assessment of candidate fit for this borderline job match.",
      "Only adjust score within -5 to +5 based on domain/role fit.",
      `Candidate Headline: ${profile.basics.headline} (${profile.basics.yearsOfExperience} yrs)`,
      `Matched Skills: ${scored.breakdown.matchedSkills.join(", ") || "none"}`,
      `Missing Skills: ${scored.breakdown.missingSkills.join(", ") || "none"}`,
      `Job: ${extracted.title} at ${extracted.company}`,
      `Summary: ${extracted.description.slice(0, 1200)}`,
    ].join("\n");

    const llmRes = await llmClient.generateStructured(
      BorderlineRationaleSchema,
      borderPrompt,
      {
        mockResponse: {
          rationale: "Borderline skill alignment reviewed cleanly.",
          adjustment: 0,
        },
      }
    );

    finalScore = Math.min(100, Math.max(0, finalScore + llmRes.adjustment));
    rationale = llmRes.rationale;
  }

  const status = finalScore >= matchingConfig.matchThreshold ? "matched" : "low_match";

  await auditStore?.logEvent({
    entityType: "job",
    entityId: jobId,
    action: status === "matched" ? "job_matched" : "job_low_match",
    actor: "matching_agent",
    details: { matchScore: finalScore, missingSkills: scored.breakdown.missingSkills },
  });

  logger?.info(
    { jobId, status, matchScore: finalScore, missing: scored.breakdown.missingSkills },
    "Matching Agent finished scoring"
  );

  return {
    status,
    matchScore: finalScore,
    matchDetails: {
      reason: status,
      rationale,
      breakdown: scored.breakdown,
    },
  };
}
