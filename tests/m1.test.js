import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import { loadConfig } from "../src/config/index.js";
import { loadMasterProfile } from "../src/profile/schema.js";
import { createInMemoryDb, createAuditStore } from "../src/db/audit.js";
import { createLlmClient } from "../src/llm/index.js";
import {
  createMockEmbeddings,
  retrieveTopProfileItems,
} from "../src/llm/embeddings.js";
import { applyRuleFilters, runMatchingAgent } from "../src/agents/matching.js";
import {
  buildDefaultTailoredFromProfile,
  mergeTwistIntoProfile,
  preserveAllProfileItems,
} from "../src/agents/resume.js";
import { validateTailoredResume } from "../src/validators/resumeValidator.js";
import { buildJobPipelineGraph } from "../src/graphs/jobPipelineGraph.js";
import { buildResumeHtml } from "../src/services/pdf.js";

const profile = loadMasterProfile(path.resolve("profile/master_profile.example.json"));
const config = loadConfig({
  configPath: path.resolve("config.json"),
  envOverride: { NODE_ENV: "test" },
});
config.matching = {
  ...config.matching,
  preferredTitles: [],
  preferredLocations: [],
  remotePreference: "any",
  blacklistedCompanies: [],
};

describe("M1 Vertical Slice & Truthfulness Guardrails", () => {
  it("loads and validates master_profile.example.json", () => {
    assert.ok(profile.skills.length >= 5);
    assert.ok(profile.experience.length >= 1);
    assert.ok(profile.projects.length >= 1);
  });

  it("retrieves relevant profile bullets via RAG embeddings", async () => {
    const embeddings = createMockEmbeddings();
    const top = await retrieveTopProfileItems({
      queryText: "LangGraph LangChain multi-agent Zod structured outputs",
      profile,
      embeddingsClient: embeddings,
      topK: 2,
    });

    assert.equal(top.length, 2);
    assert.equal(top[0].id, "proj_1_b1");
  });

  it("filters blacklisted companies and stale listings > recencyDays", () => {
    const now = new Date("2026-12-09T12:00:00Z");
    const baseExtracted = {
      company: "Good Corp",
      title: "AI Engineer",
      description: "Node.js",
      requiredSkills: ["Node.js"],
      location: "Remote",
      remoteMode: "remote",
      postedAt: "2026-12-08T12:00:00Z",
    };

    assert.equal(applyRuleFilters(baseExtracted, config.matching, now).passed, true);

    const stale = { ...baseExtracted, postedAt: "2026-12-01T12:00:00Z" };
    const staleRes = applyRuleFilters(stale, config.matching, now);
    assert.equal(staleRes.passed, false);
    assert.ok(staleRes.reason.startsWith("stale_listing"));

    const blacklisted = applyRuleFilters(
      { ...baseExtracted, company: "BadCorp Inc" },
      { ...config.matching, blacklistedCompanies: ["badcorp"] },
      now
    );
    assert.equal(blacklisted.passed, false);
    assert.equal(blacklisted.reason, "blacklisted_company");
  });

  it("scores strong vs weak job matches accurately with Hybrid Matching Agent", async () => {
    const embeddings = createMockEmbeddings();
    const llm = createLlmClient({ provider: "mock" });

    const strongRes = await runMatchingAgent({
      jobId: "j_strong",
      extracted: {
        company: "NovaAI",
        title: "Applied AI Engineer",
        description: "Build Node.js, MongoDB, LangChain, LangGraph, Zod REST APIs.",
        requiredSkills: ["Node.js", "MongoDB", "LangChain", "LangGraph", "Zod"],
        minExperienceYears: 1,
        location: "Remote",
        remoteMode: "remote",
        postedAt: null,
      },
      profile,
      matchingConfig: config.matching,
      embeddingsClient: embeddings,
      llmClient: llm,
    });
    assert.equal(strongRes.status, "matched");
    assert.ok(strongRes.matchScore >= 70);

    const weakRes = await runMatchingAgent({
      jobId: "j_weak",
      extracted: {
        company: "KernelCo",
        title: "Rust Embedded Engineer",
        description: "Write low-level Rust firmware and CUDA kernels on bare metal.",
        requiredSkills: ["Rust", "CUDA", "C++", "RTOS", "Verilog"],
        minExperienceYears: 5,
        location: "Onsite",
        remoteMode: "onsite",
        postedAt: null,
      },
      profile,
      matchingConfig: config.matching,
      embeddingsClient: embeddings,
      llmClient: llm,
    });
    assert.equal(weakRes.status, "low_match");
    assert.ok(weakRes.matchScore < 70);
  });

  it("accepts a truthful tailored resume built strictly from profile items", () => {
    const validDraft = buildDefaultTailoredFromProfile(profile);
    const result = validateTailoredResume(validDraft, profile, {
      jobSkills: ["Node.js", "MongoDB", "Kubernetes"],
    });
    assert.equal(result.valid, true, result.errors.join("; "));
  });

  it("adversarial: rejects fake skills, numbers, employers, dates, IDs, and degrees", () => {
    // 1. Fake skill from target JD injected into bullet
    const fakeSkill = buildDefaultTailoredFromProfile(profile);
    fakeSkill.experience[0].bullets[0].text += " Deployed on Kubernetes and Python.";
    const r1 = validateTailoredResume(fakeSkill, profile, { jobSkills: ["Kubernetes", "Python"] });
    assert.equal(r1.valid, false);
    assert.ok(r1.errors.some((e) => e.includes("kubernetes")));

    // 2. Fake metric/number
    const fakeMetric = buildDefaultTailoredFromProfile(profile);
    fakeMetric.experience[0].bullets[1].text = "Reduced API response latency by 95%.";
    const r2 = validateTailoredResume(fakeMetric, profile);
    assert.equal(r2.valid, false);
    assert.ok(r2.errors.some((e) => e.includes("95%")));

    // 3. Fake employer
    const fakeEmployer = buildDefaultTailoredFromProfile(profile);
    fakeEmployer.experience[0].company = "Google";
    const r3 = validateTailoredResume(fakeEmployer, profile);
    assert.equal(r3.valid, false);
    assert.ok(r3.errors.some((e) => e.includes("Employer mismatch")));

    // 4. Fake date
    const fakeDate = buildDefaultTailoredFromProfile(profile);
    fakeDate.experience[0].startDate = "2018-01";
    const r4 = validateTailoredResume(fakeDate, profile);
    assert.equal(r4.valid, false);
    assert.ok(r4.errors.some((e) => e.includes("Date mismatch")));

    // 5. Unknown skill ID
    const fakeId = buildDefaultTailoredFromProfile(profile);
    fakeId.selectedSkillIds.push("sk_hallucinated_aws");
    const r5 = validateTailoredResume(fakeId, profile);
    assert.equal(r5.valid, false);

    // 6. Fake degree in summary
    const fakeDegree = buildDefaultTailoredFromProfile(profile);
    fakeDegree.summary = "PhD researcher in distributed systems.";
    const r6 = validateTailoredResume(fakeDegree, profile);
    assert.equal(r6.valid, false);
    assert.ok(r6.errors.some((e) => e.includes("phd")));
  });

  it("LangGraph self-corrects when validator fails once and passes on retry", async () => {
    const db = createInMemoryDb();
    const auditStore = createAuditStore(db);
    const embeddings = createMockEmbeddings();
    let resumeAttempt = 0;

    const llm = createLlmClient({
      provider: "mock",
      responder: ({ prompt }) => {
        if (prompt.includes("Extract structured job")) {
          return {
            company: "NovaAI",
            title: "AI Engineer",
            description: "Build Node.js, MongoDB, LangChain, LangGraph workflows.",
            requiredSkills: ["Node.js", "MongoDB", "LangChain", "LangGraph"],
            niceToHaveSkills: [],
            minExperienceYears: 1,
            maxExperienceYears: 3,
            location: "Remote",
            employmentType: "full_time",
            remoteMode: "remote",
            postedAt: null,
            applyUrl: "https://example.com/apply",
          };
        }

        resumeAttempt += 1;
        const draft = buildDefaultTailoredFromProfile(profile);
        if (resumeAttempt === 1) {
          // 1st attempt hallucinates Kubernetes
          draft.projects[0].bullets[0].text += " Orchestrated with Kubernetes.";
        }
        return draft;
      },
    });

    const graph = buildJobPipelineGraph({
      llmClient: llm,
      embeddingsClient: embeddings,
      profile,
      config,
      auditStore,
    });

    const out = await graph.invoke({
      jobId: "job_retry_test",
      rawText: "AI Engineer at NovaAI requiring Node.js, MongoDB, LangChain, LangGraph.",
    });

    assert.equal(out.status, "validated");
    assert.equal(out.retryCount, 1);
    assert.equal(resumeAttempt, 2);
  });

  it("LangGraph flags needs_manual when validator keeps failing past maxRetries", async () => {
    const embeddings = createMockEmbeddings();
    const llm = createLlmClient({
      provider: "mock",
      responder: ({ prompt }) => {
        if (prompt.includes("Extract structured job")) {
          return {
            company: "NovaAI",
            title: "AI Engineer",
            description: "Node.js, MongoDB, LangChain, LangGraph.",
            requiredSkills: ["Node.js", "MongoDB", "LangChain", "LangGraph"],
            niceToHaveSkills: [],
            minExperienceYears: 1,
            maxExperienceYears: 3,
            location: "Remote",
            employmentType: "full_time",
            remoteMode: "remote",
            postedAt: null,
            applyUrl: null,
          };
        }
        const bad = buildDefaultTailoredFromProfile(profile);
        bad.experience[0].company = "Invented Corp";
        return bad;
      },
    });

    const graph = buildJobPipelineGraph({
      llmClient: llm,
      embeddingsClient: embeddings,
      profile,
      config,
    });

    const out = await graph.invoke({
      jobId: "job_exhausted_test",
      rawText: "AI Engineer at NovaAI requiring Node.js, MongoDB, LangChain, LangGraph.",
    });

    assert.equal(out.status, "needs_manual");
    assert.ok(out.validationErrors.length > 0);
  });

  it("renders safe HTML resume while escaping special characters", () => {
    const draft = buildDefaultTailoredFromProfile(profile);
    draft.summary = "Built APIs <script>alert(1)</script> safely.";
    const html = buildResumeHtml({ tailored: draft, profile });

    assert.ok(!html.includes("<script>alert(1)</script>"));
    assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
    assert.ok(html.includes(profile.basics.fullName));
  });

  it("preserves all roles, projects, and skills when LLM only modifies a subset", () => {
    const partial = buildDefaultTailoredFromProfile(profile);
    partial.projects = [partial.projects[0]]; // omit proj_2
    partial.projects[0].bullets = [
      { id: partial.projects[0].bullets[0].id, text: "Slightly tweaked Node.js wording." },
    ];
    partial.selectedSkillIds = ["sk_node"];

    const preserved = preserveAllProfileItems(partial, profile);
    assert.equal(preserved.projects.length, profile.projects.length);
    assert.equal(preserved.projects[0].bullets[0].text, "Slightly tweaked Node.js wording.");
    assert.equal(preserved.projects[0].bullets.length, profile.projects[0].bullets.length);
    assert.equal(preserved.selectedSkillIds[0], "sk_node");
    assert.equal(preserved.selectedSkillIds.length, profile.skills.length);
  });

  it("merges compact ResumeTwist updates cleanly into full verified profile", () => {
    const merged = mergeTwistIntoProfile(
      {
        summary: "Node.js and React engineer building REST APIs.",
        prioritizedSkillIds: ["sk_react", "sk_node"],
        bulletUpdates: [
          { id: "proj_2_b1", text: "Built full-stack REST APIs with Node.js and MongoDB." },
        ],
      },
      profile
    );

    assert.equal(merged.summary, "Node.js and React engineer building REST APIs.");
    assert.equal(merged.selectedSkillIds[0], "sk_react");
    assert.equal(merged.selectedSkillIds.length, profile.skills.length);
    assert.equal(merged.experience.length, profile.experience.length);
    assert.equal(merged.projects.length, profile.projects.length);
    assert.equal(merged.projects[1].bullets[0].text, "Built full-stack REST APIs with Node.js and MongoDB.");
  });
});
