import { z } from "zod";
import { retrieveTopProfileItems } from "../llm/embeddings.js";

export const TailoredResumeSchema = z.object({
  summary: z.string().min(1),
  selectedSkillIds: z.array(z.string().min(1)).min(1),
  experience: z
    .array(
      z.object({
        id: z.string().min(1),
        company: z.string().min(1),
        title: z.string().min(1),
        startDate: z.string().min(1),
        endDate: z.string().min(1),
        bullets: z
          .array(
            z.object({
              id: z.string().min(1),
              text: z.string().min(1),
            })
          )
          .min(1),
      })
    )
    .default([]),
  projects: z
    .array(
      z.object({
        id: z.string().min(1),
        name: z.string().min(1),
        bullets: z
          .array(
            z.object({
              id: z.string().min(1),
              text: z.string().min(1),
            })
          )
          .min(1),
      })
    )
    .default([]),
  educationIds: z.array(z.string().min(1)).default([]),
  certificationIds: z.array(z.string().min(1)).default([]),
});

export const ResumeTwistSchema = z.object({
  summary: z.string().min(1),
  prioritizedSkillIds: z.array(z.string().min(1)).default([]),
  bulletUpdates: z
    .array(
      z.object({
        id: z.string().min(1),
        text: z.string().min(1),
      })
    )
    .default([]),
});

/**
 * Merges a compact ResumeTwistSchema output into the complete verified master_profile,
 * keeping every role, project, bullet, skill, education, and date intact while applying light tailoring.
 */
export function mergeTwistIntoProfile(twist, profile) {
  const validSkillIds = new Set((profile.skills ?? []).map((s) => s.id));
  const prioritized = (twist.prioritizedSkillIds ?? []).filter((id) => validSkillIds.has(id));
  const prioritizedSet = new Set(prioritized);
  const selectedSkillIds = [
    ...prioritized,
    ...(profile.skills ?? []).map((s) => s.id).filter((id) => !prioritizedSet.has(id)),
  ];

  const updateMap = new Map((twist.bulletUpdates ?? []).map((b) => [b.id, b.text]));

  const experience = (profile.experience ?? []).map((e) => ({
    id: e.id,
    company: e.company,
    title: e.title,
    startDate: e.startDate,
    endDate: e.endDate,
    bullets: e.bullets.map((b) => ({
      id: b.id,
      text: updateMap.get(b.id) ?? b.text,
    })),
  }));

  const projects = (profile.projects ?? []).map((p) => ({
    id: p.id,
    name: p.name,
    bullets: p.bullets.map((b) => ({
      id: b.id,
      text: updateMap.get(b.id) ?? b.text,
    })),
  }));

  return {
    summary: twist.summary || profile.basics.summary,
    selectedSkillIds,
    experience,
    projects,
    educationIds: (profile.education ?? []).map((ed) => ed.id),
    certificationIds: (profile.certifications ?? []).map((c) => c.id),
  };
}

/**
 * Builds a deterministic fallback/mock tailored resume straight from verified profile items.
 */
export function buildDefaultTailoredFromProfile(profile) {
  return {
    summary: profile.basics.summary,
    selectedSkillIds: (profile.skills ?? []).map((s) => s.id),
    experience: (profile.experience ?? []).map((e) => ({
      id: e.id,
      company: e.company,
      title: e.title,
      startDate: e.startDate,
      endDate: e.endDate,
      bullets: e.bullets.map((b) => ({ id: b.id, text: b.text })),
    })),
    projects: (profile.projects ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      bullets: p.bullets.map((b) => ({ id: b.id, text: b.text })),
    })),
    educationIds: (profile.education ?? []).map((ed) => ed.id),
    certificationIds: (profile.certifications ?? []).map((c) => c.id),
  };
}

/**
 * Ensures the LLM only twists wording/skill order without accidentally dropping
 * any verified experience roles, projects, bullets, skills, or education from master_profile.
 */
export function preserveAllProfileItems(tailored, profile) {
  const skillSet = new Set(tailored.selectedSkillIds ?? []);
  const selectedSkillIds = [
    ...(tailored.selectedSkillIds ?? []),
    ...(profile.skills ?? []).map((s) => s.id).filter((id) => !skillSet.has(id)),
  ];

  const tailoredExpMap = new Map((tailored.experience ?? []).map((e) => [e.id, e]));
  const experience = (profile.experience ?? []).map((srcExp) => {
    const tExp = tailoredExpMap.get(srcExp.id);
    if (!tExp) {
      return {
        id: srcExp.id,
        company: srcExp.company,
        title: srcExp.title,
        startDate: srcExp.startDate,
        endDate: srcExp.endDate,
        bullets: srcExp.bullets.map((b) => ({ id: b.id, text: b.text })),
      };
    }
    const tBulletMap = new Map((tExp.bullets ?? []).map((b) => [b.id, b]));
    return {
      id: srcExp.id,
      company: tExp.company,
      title: tExp.title,
      startDate: tExp.startDate,
      endDate: tExp.endDate,
      bullets: srcExp.bullets.map((srcB) => ({
        id: srcB.id,
        text: tBulletMap.get(srcB.id)?.text ?? srcB.text,
      })),
    };
  });

  const tailoredProjMap = new Map((tailored.projects ?? []).map((p) => [p.id, p]));
  const projects = (profile.projects ?? []).map((srcProj) => {
    const tProj = tailoredProjMap.get(srcProj.id);
    if (!tProj) {
      return {
        id: srcProj.id,
        name: srcProj.name,
        bullets: srcProj.bullets.map((b) => ({ id: b.id, text: b.text })),
      };
    }
    const tBulletMap = new Map((tProj.bullets ?? []).map((b) => [b.id, b]));
    return {
      id: srcProj.id,
      name: tProj.name,
      bullets: srcProj.bullets.map((srcB) => ({
        id: srcB.id,
        text: tBulletMap.get(srcB.id)?.text ?? srcB.text,
      })),
    };
  });

  const eduSet = new Set(tailored.educationIds ?? []);
  const educationIds = [
    ...(tailored.educationIds ?? []),
    ...(profile.education ?? []).map((e) => e.id).filter((id) => !eduSet.has(id)),
  ];

  const certSet = new Set(tailored.certificationIds ?? []);
  const certificationIds = [
    ...(tailored.certificationIds ?? []),
    ...(profile.certifications ?? []).map((c) => c.id).filter((id) => !certSet.has(id)),
  ];

  return {
    summary: tailored.summary,
    selectedSkillIds,
    experience,
    projects,
    educationIds,
    certificationIds,
  };
}

/**
 * Agent 5: Resume Tailoring Agent (matched -> tailored draft for Truthfulness Validator).
 * Uses RAG embeddings to prioritize the most relevant profile bullets without inventing facts.
 */
export async function runResumeAgent({
  jobId = "manual",
  extracted,
  profile,
  embeddingsClient,
  llmClient,
  validationFeedback = [],
  auditStore = null,
  logger = null,
  mockResponse = null,
}) {
  const queryText = `${extracted.title} at ${extracted.company}. Skills: ${(extracted.requiredSkills ?? []).join(", ")}. ${extracted.description}`;
  const topBullets = await retrieveTopProfileItems({
    queryText,
    profile,
    embeddingsClient,
    topK: 6,
  });

  const feedbackBlock =
    validationFeedback.length > 0
      ? `\nPREVIOUS VALIDATION FAILED — FIX THESE ERRORS:\n- ${validationFeedback.join("\n- ")}\n`
      : "";

  const useCompactTwist = llmClient.provider !== "mock" && !mockResponse;
  let tailored;

  if (useCompactTwist) {
    const compactPrompt = [
      "You are lightly tailoring an existing resume for a target job.",
      "STRICT RULES:",
      "1. Only use skills, numbers, dates, and facts already present in the profile below.",
      "2. Do NOT add any missing job skill, invented number/metric, or new company.",
      "3. Return ONLY: (a) a 2-sentence tailored summary, (b) prioritizedSkillIds (top matching skill IDs first), and (c) bulletUpdates for up to 4 bullets where wording can lightly emphasize relevant verified skills.",
      "4. DOMAIN FOCUS: Identify the company's domain from the job context (e.g., FinTech/Payments, E-Commerce/Marketplace, Healthcare, SaaS, AI) and emphasize matching real projects/skills from the candidate's bullets in the summary and bullet wording without inventing anything.",
      feedbackBlock,
      `TARGET JOB: ${extracted.title} at ${extracted.company}`,
      `JOB CONTEXT: ${(extracted.description ?? "").slice(0, 350)}`,
      `REQUIRED SKILLS: ${(extracted.requiredSkills ?? []).join(", ")}`,
      "",
      "SKILLS:",
      profile.skills.map((s) => `${s.id}:${s.name}`).join(", "),
      "",
      "TOP RELEVANT BULLETS TO CONSIDER TWISTING:",
      topBullets.map((b) => `- ${b.id}: ${b.text}`).join("\n"),
    ].join("\n");

    const twist = await llmClient.generateStructured(ResumeTwistSchema, compactPrompt);
    tailored = mergeTwistIntoProfile(twist, profile);
  } else {
    const prompt = [
      "You are making a targeted twist to an existing resume JSON strictly using facts in master_profile below.",
      "STRICT RULES:",
      "1. Only use exact IDs, company names, titles, dates, numbers, and skills present in master_profile.",
      "2. Do NOT add any missing job skill, invented number/metric, or new employer.",
      "3. KEEP ALL SECTIONS COMPLETE: Keep EVERY experience role, EVERY project, EVERY bullet ID, and ALL education/certification IDs. Never drop roles, projects, or bullets.",
      "4. LIGHT TAILORING ONLY: Slightly twist the summary and bullet wording to highlight relevant verified skills for this target job, and put matching skill IDs first in selectedSkillIds.",
      feedbackBlock,
      `TARGET JOB: ${extracted.title} at ${extracted.company}`,
      `REQUIRED SKILLS: ${(extracted.requiredSkills ?? []).join(", ")}`,
      `TOP RAG-RANKED BULLET IDS: ${topBullets.map((b) => `${b.id} (${b.similarity.toFixed(2)})`).join(", ")}`,
      "",
      "VERIFIED MASTER PROFILE JSON:",
      JSON.stringify({
        basics: { headline: profile.basics.headline, summary: profile.basics.summary },
        skills: profile.skills.map((s) => ({ id: s.id, name: s.name })),
        experience: profile.experience,
        projects: profile.projects,
        educationIds: profile.education.map((e) => e.id),
        certificationIds: profile.certifications.map((c) => c.id),
      }),
    ].join("\n");

    const rawTailored = await llmClient.generateStructured(TailoredResumeSchema, prompt, {
      mockResponse: mockResponse ?? buildDefaultTailoredFromProfile(profile),
    });

    tailored = mockResponse
      ? rawTailored
      : preserveAllProfileItems(rawTailored, profile);
  }

  await auditStore?.logEvent({
    entityType: "job",
    entityId: jobId,
    action: "resume_tailored_draft",
    actor: "resume_agent",
    details: {
      ragTopIds: topBullets.map((b) => b.id),
      selectedSkillsCount: tailored.selectedSkillIds.length,
    },
  });

  logger?.info({ jobId, ragTop: topBullets.slice(0, 3).map((b) => b.id) }, "Resume Agent generated draft");

  return {
    tailored,
    ragTopIds: topBullets.map((b) => b.id),
  };
}
