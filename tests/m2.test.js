import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { loadConfig } from "../src/config/index.js";
import { loadMasterProfile } from "../src/profile/schema.js";
import { createInMemoryDb, createAuditStore } from "../src/db/audit.js";
import { createJobsRepository } from "../src/db/jobs.js";
import { canonicalizeUrl, computeDedupeKey } from "../src/utils/dedupe.js";
import { parseAlertEmail, runEmailDiscoveryAgent } from "../src/agents/emailDiscovery.js";
import {
  parseRobotsTxt,
  isPathAllowed,
  createRobotsChecker,
} from "../src/utils/robots.js";
import {
  detectAtsTarget,
  parseGreenhouseResponse,
  parseLeverResponse,
  extractJsonLdJobs,
  fetchCareerPagesFromSheet,
  resolveCareerUrl,
  runCareerPageAgent,
} from "../src/agents/careerPage.js";
import { runDiscoveryCycle } from "../src/agents/orchestrator.js";
import { createLlmClient } from "../src/llm/index.js";
import { createMockEmbeddings } from "../src/llm/embeddings.js";

const fixturesDir = path.resolve("tests/fixtures");
const linkedinHtml = fs.readFileSync(path.join(fixturesDir, "alert_linkedin.html"), "utf8");
const indeedHtml = fs.readFileSync(path.join(fixturesDir, "alert_indeed.html"), "utf8");
const naukriHtml = fs.readFileSync(path.join(fixturesDir, "alert_naukri.html"), "utf8");
const unparseableHtml = fs.readFileSync(path.join(fixturesDir, "alert_unparseable.html"), "utf8");

describe("M2 Job Discovery, Deduplication & Orchestrator", () => {
  it("strips tracking parameters and produces identical dedupeKeys", () => {
    const u1 = canonicalizeUrl("https://www.linkedin.com/jobs/view/123/?utm_source=email&trk=abc#top");
    const u2 = canonicalizeUrl("https://www.linkedin.com/jobs/view/123");
    assert.equal(u1, u2);

    const k1 = computeDedupeKey({
      company: "NovaAI  Labs",
      title: "AI Engineer",
      location: "Bengaluru",
      applyUrl: "https://www.linkedin.com/jobs/view/123/?utm_source=email",
    });
    const k2 = computeDedupeKey({
      company: "novaai labs",
      title: "ai  engineer",
      location: "bengaluru",
      applyUrl: "https://www.linkedin.com/jobs/view/123",
    });
    assert.equal(k1, k2);
  });

  it("parses LinkedIn, Indeed, and Naukri alert HTML fixtures deterministically", () => {
    const li = parseAlertEmail({
      from: "jobalerts-noreply@linkedin.com",
      subject: "AI Engineer: NovaAI Labs",
      html: linkedinHtml,
    });
    assert.equal(li.platform, "linkedin");
    assert.equal(li.jobs.length, 2);
    assert.equal(li.jobs[0].company, "NovaAI Labs");

    const ind = parseAlertEmail({
      from: "alert@indeed.com",
      subject: "New Indeed job alert",
      html: indeedHtml,
    });
    assert.equal(ind.platform, "indeed");
    assert.equal(ind.jobs.length, 1);
    assert.equal(ind.jobs[0].company, "StackPulse");

    const nau = parseAlertEmail({
      from: "jobsahead@naukri.com",
      subject: "Naukri Job Alert",
      html: naukriHtml,
    });
    assert.equal(nau.platform, "naukri");
    assert.equal(nau.jobs.length, 1);
    assert.equal(nau.jobs[0].company, "AgenticFlow");
  });

  it("routes unparseable alert emails to the unmatched list without dropping them", async () => {
    const db = createInMemoryDb();
    const jobsRepo = createJobsRepository(db);
    const auditStore = createAuditStore(db);

    const res = await runEmailDiscoveryAgent({
      emails: [
        {
          messageId: "msg_bad_1",
          from: "jobalerts-noreply@linkedin.com",
          subject: "Changed digest format",
          html: unparseableHtml,
          receivedAt: new Date("2026-12-09T09:00:00Z"),
        },
      ],
      jobsRepo,
      auditStore,
    });

    assert.equal(res.unmatchedCount, 1);
    assert.equal(res.insertedCount, 0);
    const unmatched = await jobsRepo.getUnmatchedEmails();
    assert.equal(unmatched.length, 1);
    assert.equal(unmatched[0].messageId, "msg_bad_1");
  });

  it("respects robots.txt Allow/Disallow rules", async () => {
    const rules = parseRobotsTxt(
      "User-agent: *\nDisallow: /careers/private\nAllow: /careers/private/public-role\n"
    );
    assert.equal(isPathAllowed(rules, "/careers"), true);
    assert.equal(isPathAllowed(rules, "/careers/private/secret"), false);
    assert.equal(isPathAllowed(rules, "/careers/private/public-role"), true);

    const checker = createRobotsChecker({
      fetchFn: async () => ({
        ok: true,
        status: 200,
        text: async () => "User-agent: *\nDisallow: /blocked-board\n",
      }),
    });
    assert.equal(await checker.isAllowed("https://example.com/blocked-board"), false);
    assert.equal(await checker.isAllowed("https://example.com/jobs"), true);
  });

  it("detects and parses Greenhouse, Lever, and JSON-LD career pages", () => {
    assert.deepEqual(
      detectAtsTarget({ company: "Acme", url: "https://boards.greenhouse.io/acme", atsType: "auto" }),
      { type: "greenhouse", token: "acme" }
    );
    assert.deepEqual(
      detectAtsTarget({ company: "Beta", url: "https://jobs.lever.co/beta", atsType: "auto" }),
      { type: "lever", eu: false, slug: "beta" }
    );

    const gh = parseGreenhouseResponse(
      {
        jobs: [
          {
            id: 101,
            title: "AI Engineer",
            location: { name: "Remote" },
            absolute_url: "https://boards.greenhouse.io/acme/jobs/101",
            updated_at: "2026-12-08T10:00:00Z",
            content: "<p>Build Node.js &amp; LangGraph agents.</p>",
          },
        ],
      },
      "Acme"
    );
    assert.equal(gh.length, 1);
    assert.equal(gh[0].source, "career:greenhouse");

    const lv = parseLeverResponse(
      [
        {
          id: "lv_1",
          text: "Backend Engineer",
          categories: { location: "Bengaluru", commitment: "Full-time" },
          hostedUrl: "https://jobs.lever.co/beta/lv_1",
          descriptionPlain: "Node.js and MongoDB",
          createdAt: Date.parse("2026-12-08T10:00:00Z"),
        },
      ],
      "Beta"
    );
    assert.equal(lv.length, 1);
    assert.equal(lv[0].employmentType, "full_time");

    const jsonLdHtml = `
      <html><head>
        <script type="application/ld+json">
          {
            "@type": "JobPosting",
            "title": "Platform Engineer",
            "hiringOrganization": { "name": "Gamma Inc" },
            "jobLocation": { "address": { "addressLocality": "Pune", "addressCountry": "IN" } },
            "datePosted": "2026-12-08",
            "url": "https://gamma.example.com/jobs/1",
            "description": "<p>REST APIs and Docker</p>"
          }
        </script>
      </head></html>`;
    const jl = extractJsonLdJobs(jsonLdHtml, {
      company: "Gamma Inc",
      baseUrl: "https://gamma.example.com/careers",
    });
    assert.equal(jl.length, 1);
    assert.equal(jl[0].location, "Pune, IN");
  });

  it("creates ZERO duplicates across two back-to-back scheduled discovery runs", async () => {
    const db = createInMemoryDb();
    const jobsRepo = createJobsRepository(db);
    const auditStore = createAuditStore(db);
    const config = loadConfig({
      configPath: path.resolve("config.json"),
      envOverride: { NODE_ENV: "test" },
    });
    config.careerPagesSheetUrl = null;
    config.matching.preferredTitles = ["AI Systems Engineer"];
    config.careerPages = [
      { company: "Acme", url: "https://boards.greenhouse.io/acme", atsType: "greenhouse" },
    ];

    const emails = [
      {
        messageId: "m_li_1",
        from: "jobalerts-noreply@linkedin.com",
        subject: "AI Engineer alert",
        html: linkedinHtml,
        receivedAt: new Date("2026-12-09T09:00:00Z"),
      },
      {
        messageId: "m_in_1",
        from: "alert@indeed.com",
        subject: "Indeed alert",
        html: indeedHtml,
        receivedAt: new Date("2026-12-09T09:00:00Z"),
      },
      {
        messageId: "m_bad_1",
        from: "jobalerts-noreply@linkedin.com",
        subject: "Unparseable",
        html: unparseableHtml,
        receivedAt: new Date("2026-12-09T09:00:00Z"),
      },
    ];

    const mockFetch = async (url) => {
      if (url.endsWith("/robots.txt")) {
        return { ok: false, status: 404, text: async () => "" };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          jobs: [
            {
              id: 55,
              title: "AI Systems Engineer",
              location: { name: "Remote" },
              absolute_url: "https://boards.greenhouse.io/acme/jobs/55",
              updated_at: "2026-12-09T08:00:00Z",
              content: "Node.js, MongoDB, LangGraph",
            },
          ],
        }),
      };
    };

    // Run 1: discovers 2 (LI) + 1 (Indeed) + 1 (Greenhouse) = 4 jobs, 1 unmatched
    const run1 = await runDiscoveryCycle({
      config,
      db,
      jobsRepo,
      auditStore,
      emails,
      fetchFn: mockFetch,
      processDiscovered: false,
      now: new Date("2026-12-10T08:00:00Z"),
    });
    assert.equal(run1.emailStats.insertedCount, 3);
    assert.equal(run1.emailStats.unmatchedCount, 1);
    assert.equal(run1.careerStats.insertedCount, 1);

    // Run 2 with same emails & career page (plus a new email containing a duplicate URL):
    const run2 = await runDiscoveryCycle({
      config,
      db,
      jobsRepo,
      auditStore,
      emails: [
        ...emails,
        {
          messageId: "m_li_2_dup_url",
          from: "jobalerts-noreply@linkedin.com",
          subject: "Duplicate alert",
          html: linkedinHtml,
          receivedAt: new Date("2026-12-09T18:00:00Z"),
        },
      ],
      fetchFn: mockFetch,
      processDiscovered: false,
      now: new Date("2026-12-10T08:00:00Z"),
    });

    assert.equal(run2.emailStats.emailsSkipped, 3);
    assert.equal(run2.emailStats.insertedCount, 0);
    assert.equal(run2.emailStats.duplicateCount, 2);
    assert.equal(run2.careerStats.insertedCount, 0);
    assert.equal(run2.careerStats.duplicateCount, 1);

    const allJobs = await db.collection("jobs").findAll();
    assert.equal(allJobs.length, 4);
  });

  it("enforces daily LLM call budget inside Orchestrator", async () => {
    const db = createInMemoryDb();
    const jobsRepo = createJobsRepository(db);
    const auditStore = createAuditStore(db);
    const profile = loadMasterProfile(path.resolve("profile/master_profile.example.json"));
    const config = loadConfig({
      configPath: path.resolve("config.json"),
      envOverride: { NODE_ENV: "test" },
    });
    config.careerPagesSheetUrl = null;
    config.llm.dailyCallBudget = 0; // force exhausted budget

    const res = await runDiscoveryCycle({
      config,
      db,
      jobsRepo,
      auditStore,
      llmClient: createLlmClient({ provider: "mock" }),
      embeddingsClient: createMockEmbeddings(),
      profile,
      emails: [
        {
          messageId: "m_budget_1",
          from: "alert@indeed.com",
          subject: "Indeed alert",
          html: indeedHtml,
        },
      ],
      processDiscovered: true,
    });

    assert.equal(res.processedJobs, 0);
    const events = await db.collection("events").findAll();
    assert.ok(events.some((e) => e.action === "llm_budget_exhausted"));
  });

  it("loads Google Sheet CSV, resolves career URL, and pre-filters 48h & niche titles", async () => {
    const csv = [
      "Company Name,Official Website,URL Verified",
      "NovaAI,https://novaai.example.com,Verified",
      "DeadCorp,https://dead.example.com,Unverified",
    ].join("\n");

    const now = new Date("2026-12-14T12:00:00Z");
    const mockFetch = async (url) => {
      if (url.includes("sheet.csv")) {
        return { ok: true, text: async () => csv };
      }
      if (url === "https://novaai.example.com/robots.txt") {
        return { ok: true, text: async () => "User-agent: *\nAllow: /" };
      }
      if (url === "https://novaai.example.com") {
        return {
          ok: true,
          text: async () => `<html><body><a href="https://boards.greenhouse.io/novaai">Careers</a></body></html>`,
        };
      }
      if (url.includes("boards-api.greenhouse.io/v1/boards/novaai/jobs")) {
        return {
          ok: true,
          json: async () => ({
            jobs: [
              {
                id: 1,
                title: "Full-Stack AI Engineer",
                location: { name: "Remote" },
                absolute_url: "https://boards.greenhouse.io/novaai/jobs/1",
                updated_at: "2026-12-14T06:00:00Z", // 6h old -> KEEP
                content: "Node.js, React, RAG",
              },
              {
                id: 2,
                title: "Full-Stack AI Engineer",
                location: { name: "Remote" },
                absolute_url: "https://boards.greenhouse.io/novaai/jobs/2",
                updated_at: "2026-12-01T06:00:00Z", // 13 days old -> DROP
                content: "Old job",
              },
              {
                id: 3,
                title: "HR Recruiter",
                location: { name: "Mumbai" },
                absolute_url: "https://boards.greenhouse.io/novaai/jobs/3",
                updated_at: "2026-12-14T08:00:00Z", // non-tech title -> DROP
                content: "HR role",
              },
            ],
          }),
        };
      }
      return { ok: false, status: 404, text: async () => "" };
    };

    const entries = await fetchCareerPagesFromSheet("https://example.com/sheet.csv", {
      fetchFn: mockFetch,
    });
    assert.equal(entries.length, 1);
    assert.equal(entries[0].company, "NovaAI");

    const resolved = await resolveCareerUrl(entries[0], { fetchFn: mockFetch });
    assert.equal(resolved, "https://boards.greenhouse.io/novaai");

    const db = createInMemoryDb();
    const jobsRepo = createJobsRepository(db);
    const stats = await runCareerPageAgent({
      careerPages: entries,
      jobsRepo,
      db,
      fetchFn: mockFetch,
      preferredTitles: ["Full-Stack", "AI Engineer"],
      recencyDays: 2,
      now,
    });

    assert.equal(stats.insertedCount, 1);
    assert.equal(stats.filteredOutCount, 2);

    // Second run should reuse cached resolved URL from career_cache
    const cached = await db.collection("career_cache").findOne({ sourceUrl: "https://novaai.example.com" });
    assert.equal(cached.resolvedUrl, "https://boards.greenhouse.io/novaai");
  });
});
