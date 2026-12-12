import * as cheerio from "cheerio";
import { createRobotsChecker } from "../utils/robots.js";

function stripHtml(html) {
  if (!html) return "";
  const $ = cheerio.load(String(html));
  return $.text().replace(/\s+/g, " ").trim();
}

/**
 * Detects whether a configured career page uses Greenhouse, Lever, or generic JSON-LD.
 */
export function detectAtsTarget(entry) {
  const url = entry.url;
  const mode = entry.atsType ?? "auto";

  if (mode === "greenhouse" || mode === "auto") {
    const ghMatch = url.match(
      /(?:boards|job-boards)\.greenhouse\.io\/([^/?#]+)|boards-api\.greenhouse\.io\/v1\/boards\/([^/?#]+)/i
    );
    if (ghMatch) {
      return { type: "greenhouse", token: ghMatch[1] ?? ghMatch[2] };
    }
  }

  if (mode === "lever" || mode === "auto") {
    const leverMatch = url.match(
      /jobs\.(eu\.)?lever\.co\/([^/?#]+)|api\.(eu\.)?lever\.co\/v0\/postings\/([^/?#]+)/i
    );
    if (leverMatch) {
      return {
        type: "lever",
        eu: Boolean(leverMatch[1] || leverMatch[3]),
        slug: leverMatch[2] ?? leverMatch[4],
      };
    }
  }

  return { type: "jsonld", url };
}

/**
 * Normalizes Greenhouse Job Board API JSON (`GET /v1/boards/{token}/jobs?content=true`).
 */
export function parseGreenhouseResponse(data, company) {
  const jobs = data?.jobs ?? [];
  return jobs.map((j) => {
    const location = j.location?.name ?? "Unspecified";
    const description = stripHtml(j.content ?? "");
    const title = j.title ?? "Untitled Role";
    const applyUrl = j.absolute_url ?? null;

    return {
      source: "career:greenhouse",
      company,
      title,
      location,
      postedAt: j.updated_at ?? null,
      applyUrl,
      description,
      rawText: [
        `Company: ${company}`,
        `Role: ${title}`,
        `Location: ${location}`,
        description ? `Description: ${description}` : "",
        applyUrl ? `Apply: ${applyUrl}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    };
  });
}

/**
 * Normalizes Lever Postings API JSON (`GET /v0/postings/{company}?mode=json`).
 */
export function parseLeverResponse(postings, company) {
  const list = Array.isArray(postings) ? postings : [];
  return list.map((p) => {
    const title = p.text ?? "Untitled Role";
    const location = p.categories?.location ?? "Unspecified";
    const description = p.descriptionPlain || stripHtml(p.description ?? "");
    const applyUrl = p.hostedUrl ?? p.applyUrl ?? null;
    const postedAt = p.createdAt ? new Date(p.createdAt).toISOString() : null;

    return {
      source: "career:lever",
      company,
      title,
      location,
      employmentType: /full/i.test(p.categories?.commitment ?? "") ? "full_time" : "unknown",
      postedAt,
      applyUrl,
      description,
      rawText: [
        `Company: ${company}`,
        `Role: ${title}`,
        `Location: ${location}`,
        description ? `Description: ${description}` : "",
        applyUrl ? `Apply: ${applyUrl}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    };
  });
}

function collectJobPostings(node, acc = []) {
  if (!node || typeof node !== "object") return acc;
  if (Array.isArray(node)) {
    for (const item of node) collectJobPostings(item, acc);
    return acc;
  }

  const types = Array.isArray(node["@type"]) ? node["@type"] : [node["@type"]];
  if (types.includes("JobPosting")) {
    acc.push(node);
  }
  if (Array.isArray(node["@graph"])) {
    collectJobPostings(node["@graph"], acc);
  }
  return acc;
}

/**
 * Extracts embedded schema.org JobPosting objects from <script type="application/ld+json">.
 */
export function extractJsonLdJobs(html, { company, baseUrl }) {
  if (!html || typeof html !== "string") return [];
  const $ = cheerio.load(html);
  const postings = [];

  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).text().trim();
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      collectJobPostings(parsed, postings);
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  });

  return postings.map((p) => {
    const title = p.title ?? "Untitled Role";
    const resolvedCompany = p.hiringOrganization?.name ?? company;
    const locObj = Array.isArray(p.jobLocation) ? p.jobLocation[0] : p.jobLocation;
    const locality = locObj?.address?.addressLocality;
    const country = locObj?.address?.addressCountry;
    const location =
      [locality, country].filter(Boolean).join(", ") ||
      (p.jobLocationType === "TELECOMMUTE" ? "Remote" : "Unspecified");
    const description = stripHtml(p.description ?? "");
    const applyUrl = p.url ?? baseUrl;

    return {
      source: "career:jsonld",
      company: resolvedCompany,
      title,
      location,
      postedAt: p.datePosted ?? null,
      applyUrl,
      description,
      rawText: [
        `Company: ${resolvedCompany}`,
        `Role: ${title}`,
        `Location: ${location}`,
        description ? `Description: ${description}` : "",
        applyUrl ? `Apply: ${applyUrl}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    };
  });
}

/**
 * Agent 2: Career Page Discovery Agent.
 * Respects robots.txt, queries Greenhouse/Lever public endpoints or JSON-LD pages,
 * and saves deduplicated discovered jobs into MongoDB.
 */
export async function runCareerPageAgent({
  careerPages = [],
  jobsRepo,
  auditStore = null,
  fetchFn = globalThis.fetch,
  robotsChecker = null,
  logger = null,
  maxJobs = 50,
}) {
  const robots = robotsChecker ?? createRobotsChecker({ fetchFn, logger });

  let pagesChecked = 0;
  let robotsBlocked = 0;
  let insertedCount = 0;
  let duplicateCount = 0;

  for (const entry of careerPages) {
    if (insertedCount >= maxJobs) break;

    const allowed = await robots.isAllowed(entry.url);
    if (!allowed) {
      robotsBlocked += 1;
      await auditStore?.logEvent({
        entityType: "career_page",
        entityId: entry.company,
        action: "career_page_robots_blocked",
        actor: "career_page_agent",
        details: { url: entry.url },
      });
      logger?.warn({ company: entry.company, url: entry.url }, "Skipped career page due to robots.txt");
      continue;
    }

    pagesChecked += 1;
    const target = detectAtsTarget(entry);
    let candidates = [];

    if (target.type === "greenhouse") {
      const apiUrl = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(target.token)}/jobs?content=true`;
      const res = await fetchFn(apiUrl);
      if (!res.ok) throw new Error(`Greenhouse API ${res.status} for ${entry.company}`);
      const json = await res.json();
      candidates = parseGreenhouseResponse(json, entry.company);
    } else if (target.type === "lever") {
      const host = target.eu ? "api.eu.lever.co" : "api.lever.co";
      const apiUrl = `https://${host}/v0/postings/${encodeURIComponent(target.slug)}?mode=json`;
      const res = await fetchFn(apiUrl);
      if (!res.ok) throw new Error(`Lever API ${res.status} for ${entry.company}`);
      const json = await res.json();
      candidates = parseLeverResponse(json, entry.company);
    } else {
      const res = await fetchFn(entry.url);
      if (!res.ok) throw new Error(`Career page HTTP ${res.status} for ${entry.company}`);
      const html = await res.text();
      candidates = extractJsonLdJobs(html, { company: entry.company, baseUrl: entry.url });
    }

    for (const candidate of candidates) {
      if (insertedCount >= maxJobs) break;
      const res = await jobsRepo.upsertDiscoveredJob(candidate);
      if (res.inserted) {
        insertedCount += 1;
        await auditStore?.logEvent({
          entityType: "job",
          entityId: res.job.jobId,
          action: "job_discovered",
          actor: "career_page_agent",
          details: { source: candidate.source, company: candidate.company, title: candidate.title },
        });
      } else if (res.duplicate) {
        duplicateCount += 1;
      }
    }
  }

  logger?.info(
    { pagesChecked, robotsBlocked, insertedCount, duplicateCount },
    "Career Page Agent finished"
  );

  return {
    pagesChecked,
    robotsBlocked,
    insertedCount,
    duplicateCount,
  };
}
