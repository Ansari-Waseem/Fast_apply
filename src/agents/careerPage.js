import * as cheerio from "cheerio";
import { createRobotsChecker } from "../utils/robots.js";
import { setAgentLiveState } from "../ui/telemetry.js";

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

  if (mode === "ashby" || mode === "auto") {
    const ashbyMatch = url.match(
      /jobs\.ashbyhq\.com\/([^/?#]+)|api\.ashbyhq\.com\/posting-api\/job-board\/([^/?#]+)/i
    );
    if (ashbyMatch) {
      return { type: "ashby", slug: ashbyMatch[1] ?? ashbyMatch[2] };
    }
  }

  if (mode === "workday" || mode === "auto") {
    const wdMatch = url.match(/^https?:\/\/([^.]+\.wd\d+\.myworkdayjobs\.com)(?:\/[a-z]{2}-[A-Z]{2})?\/([^/?#]+)/i);
    if (wdMatch) {
      const host = wdMatch[1];
      const tenant = host.split(".")[0];
      const site = wdMatch[2];
      return {
        type: "workday",
        host,
        apiUrl: `https://${host}/wday/cxs/${tenant}/${site}/jobs`,
        baseUrl: `https://${host}/${site}`,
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

/**
 * Normalizes Ashby Posting API JSON (`GET https://api.ashbyhq.com/posting-api/job-board/{slug}`).
 */
export function parseAshbyResponse(data, company) {
  const jobs = data?.jobs ?? [];
  return jobs.map((j) => {
    const title = j.title ?? "Untitled Role";
    const location = j.location ?? (j.isRemote ? "Remote" : "Unspecified");
    const description = j.descriptionPlain || stripHtml(j.descriptionHtml ?? "");
    const applyUrl = j.applyUrl ?? j.jobUrl ?? null;

    return {
      source: "career:ashby",
      company,
      title,
      location,
      employmentType: /full/i.test(j.employmentType ?? "") ? "full_time" : "unknown",
      postedAt: j.publishedAt ?? null,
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
 * Normalizes Workday CXS Job Search JSON (`POST /wday/cxs/{tenant}/{site}/jobs`).
 */
export function parseWorkdayResponse(data, company, baseUrl = "") {
  const postings = data?.jobPostings ?? [];
  return postings.map((p) => {
    const title = p.title ?? "Untitled Role";
    const location = p.locationsText ?? "Unspecified";
    const ext = p.externalPath ?? "";
    const applyUrl = ext ? `${baseUrl.replace(/\/$/, "")}${ext}` : baseUrl || null;
    const postedText = String(p.postedOn ?? "").toLowerCase();
    const postedAt = /today|just posted/i.test(postedText)
      ? new Date().toISOString()
      : /yesterday|1 day/i.test(postedText)
        ? new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
        : null;

    return {
      source: "career:workday",
      company,
      title,
      location,
      postedAt,
      applyUrl,
      description: p.bulletFields ? p.bulletFields.join(" · ") : "",
      rawText: [
        `Company: ${company}`,
        `Role: ${title}`,
        `Location: ${location}`,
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
 * Parses a single CSV line supporting double-quoted values with commas.
 */
function parseCsvRow(line) {
  const cells = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"' && line[i + 1] === '"') {
      cur += '"';
      i += 1;
    } else if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

/**
 * Downloads and parses company entries from a Google Sheet CSV export URL.
 * Expects columns like "Company Name", "Official Website" (or "URL"), and optional "URL Verified".
 */
export async function fetchCareerPagesFromSheet(sheetUrl, { fetchFn = globalThis.fetch, logger = null } = {}) {
  if (!sheetUrl) return [];
  const res = await fetchFn(sheetUrl, { signal: AbortSignal.timeout(12000) });
  if (!res.ok) {
    throw new Error(`Google Sheet CSV fetch failed (${res.status})`);
  }
  const csv = await res.text();
  const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const headers = parseCsvRow(lines[0]).map((h) => h.toLowerCase());
  const companyIdx = headers.findIndex((h) => h.includes("company"));
  const urlIdx = headers.findIndex((h) => h.includes("career") || h.includes("website") || h === "url");
  const verifiedIdx = headers.findIndex((h) => h.includes("verified"));

  if (companyIdx === -1 || urlIdx === -1) return [];

  const entries = [];
  for (const line of lines.slice(1)) {
    const cols = parseCsvRow(line);
    const company = cols[companyIdx]?.trim();
    const url = cols[urlIdx]?.trim();
    const verified = verifiedIdx !== -1 ? cols[verifiedIdx]?.trim().toLowerCase() : "";
    if (!company || !url || !/^https?:\/\//i.test(url)) continue;
    if (verified === "unverified") continue;
    entries.push({ company, url, atsType: "auto" });
  }

  logger?.info({ count: entries.length }, "Loaded company URLs from Google Sheet");
  return entries;
}

/**
 * Resolves a company's career/ATS URL from its homepage if a generic website URL was provided.
 */
export async function resolveCareerUrl(entry, { fetchFn = globalThis.fetch, robots = null } = {}) {
  const url = entry.url;
  if (/greenhouse\.io|lever\.co|\/careers|\/jobs/i.test(url)) {
    return url;
  }
  if (robots && !(await robots.isAllowed(url))) {
    return null;
  }

  try {
    const res = await fetchFn(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return url;
    const html = await res.text();
    const $ = cheerio.load(html);

    let bestHref = null;
    $("a[href]").each((_, el) => {
      if (bestHref) return;
      const href = String($(el).attr("href") ?? "").trim();
      const text = String($(el).text() ?? "").trim();
      if (!href || href.startsWith("#") || href.startsWith("mailto:")) return;
      if (/greenhouse\.io|lever\.co/i.test(href) || /\b(careers?|jobs?|openings?|join us|hiring)\b/i.test(`${href} ${text}`)) {
        try {
          bestHref = new URL(href, url).toString();
        } catch {
          bestHref = null;
        }
      }
    });

    return bestHref ?? url;
  } catch {
    return url;
  }
}

function isWithinRecency(postedAt, recencyDays, now) {
  if (!recencyDays || !postedAt) return true;
  const dt = new Date(postedAt);
  if (Number.isNaN(dt.getTime())) return true;
  const ageDays = (now.getTime() - dt.getTime()) / (1000 * 60 * 60 * 24);
  return ageDays <= recencyDays;
}

function matchesPreferredTitle(title, preferredTitles = []) {
  if (!preferredTitles || preferredTitles.length === 0) return true;
  const lower = String(title ?? "").toLowerCase();
  return preferredTitles.some((t) => lower.includes(t.toLowerCase()));
}

async function getCachedCareerUrl(db, sourceUrl, now) {
  if (!db) return null;
  try {
    const doc = await db.collection("career_cache").findOne({ sourceUrl });
    if (!doc?.resolvedUrl || !doc?.cachedAt) return null;
    const ageDays = (now.getTime() - new Date(doc.cachedAt).getTime()) / (1000 * 60 * 60 * 24);
    return ageDays <= 7 ? doc.resolvedUrl : null;
  } catch {
    return null;
  }
}

async function saveCachedCareerUrl(db, sourceUrl, resolvedUrl, now) {
  if (!db || !resolvedUrl) return;
  try {
    const existing = await db.collection("career_cache").findOne({ sourceUrl });
    if (existing) {
      await db.collection("career_cache").updateOne(
        { sourceUrl },
        { $set: { resolvedUrl, cachedAt: now } }
      );
    } else {
      await db.collection("career_cache").insertOne({
        sourceUrl,
        resolvedUrl,
        cachedAt: now,
      });
    }
  } catch {
    // Cache write errors should never stop discovery
  }
}

/**
 * Agent 2: Career Page Discovery Agent.
 * Respects robots.txt, resolves & caches career URLs, queries Greenhouse/Lever/JSON-LD
 * in parallel batches, pre-filters by recencyDays (24-48h) and preferredTitles,
 * and saves deduplicated discovered jobs into MongoDB.
 */
export async function runCareerPageAgent({
  careerPages = [],
  jobsRepo,
  db = null,
  auditStore = null,
  fetchFn = globalThis.fetch,
  robotsChecker = null,
  logger = null,
  maxJobs = 50,
  maxPages = 500,
  concurrency = 5,
  preferredTitles = [],
  recencyDays = null,
  now = new Date(),
}) {
  const robots = robotsChecker ?? createRobotsChecker({ fetchFn, logger });
  const queue = careerPages.slice(0, maxPages);

  let pagesChecked = 0;
  let robotsBlocked = 0;
  let insertedCount = 0;
  let duplicateCount = 0;
  let filteredOutCount = 0;
  let completedSites = 0;

  async function processOneSite(rawEntry) {
    if (insertedCount >= maxJobs) return;

    let resolvedUrl = await getCachedCareerUrl(db, rawEntry.url, now);
    if (!resolvedUrl) {
      resolvedUrl = await resolveCareerUrl(rawEntry, { fetchFn, robots });
      if (resolvedUrl) {
        await saveCachedCareerUrl(db, rawEntry.url, resolvedUrl, now);
      }
    }

    if (!resolvedUrl) {
      robotsBlocked += 1;
      await auditStore?.logEvent({
        entityType: "career_page",
        entityId: rawEntry.company,
        action: "career_page_robots_blocked",
        actor: "career_page_agent",
        details: { url: rawEntry.url },
      });
      logger?.warn({ company: rawEntry.company, url: rawEntry.url }, "Skipped career page due to robots.txt");
      return;
    }

    const entry = { ...rawEntry, url: resolvedUrl };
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
      return;
    }

    pagesChecked += 1;
    let candidates = [];
    try {
      const target = detectAtsTarget(entry);
      if (target.type === "greenhouse") {
        const apiUrl = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(target.token)}/jobs?content=true`;
        const res = await fetchFn(apiUrl, { signal: AbortSignal.timeout(10000) });
        if (!res.ok) throw new Error(`Greenhouse API ${res.status} for ${entry.company}`);
        const json = await res.json();
        candidates = parseGreenhouseResponse(json, entry.company);
      } else if (target.type === "lever") {
        const host = target.eu ? "api.eu.lever.co" : "api.lever.co";
        const apiUrl = `https://${host}/v0/postings/${encodeURIComponent(target.slug)}?mode=json`;
        const res = await fetchFn(apiUrl, { signal: AbortSignal.timeout(10000) });
        if (!res.ok) throw new Error(`Lever API ${res.status} for ${entry.company}`);
        const json = await res.json();
        candidates = parseLeverResponse(json, entry.company);
      } else if (target.type === "ashby") {
        const apiUrl = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(target.slug)}`;
        const res = await fetchFn(apiUrl, { signal: AbortSignal.timeout(10000) });
        if (!res.ok) throw new Error(`Ashby API ${res.status} for ${entry.company}`);
        const json = await res.json();
        candidates = parseAshbyResponse(json, entry.company);
      } else if (target.type === "workday") {
        const res = await fetchFn(target.apiUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ appliedFacets: {}, limit: 20, offset: 0, searchText: "" }),
          signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) throw new Error(`Workday API ${res.status} for ${entry.company}`);
        const json = await res.json();
        candidates = parseWorkdayResponse(json, entry.company, target.baseUrl);
      } else {
        const res = await fetchFn(entry.url, { signal: AbortSignal.timeout(10000) });
        if (!res.ok) throw new Error(`Career page HTTP ${res.status} for ${entry.company}`);
        const html = await res.text();
        candidates = extractJsonLdJobs(html, { company: entry.company, baseUrl: entry.url });
      }
    } catch (err) {
      logger?.warn({ company: entry.company, url: entry.url, error: err.message }, "Skipped unreachable career page");
      return;
    }

    for (const candidate of candidates) {
      if (insertedCount >= maxJobs) break;

      if (!isWithinRecency(candidate.postedAt, recencyDays, now) || !matchesPreferredTitle(candidate.title, preferredTitles)) {
        filteredOutCount += 1;
        continue;
      }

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

  for (let i = 0; i < queue.length; i += concurrency) {
    if (insertedCount >= maxJobs) break;
    const chunk = queue.slice(i, i + concurrency);
    await Promise.all(chunk.map((entry) => processOneSite(entry)));
    completedSites += chunk.length;
    setAgentLiveState("career_page", "running", `checked ${completedSites}/${queue.length} sites`);
  }

  logger?.info(
    { pagesChecked, robotsBlocked, insertedCount, duplicateCount, filteredOutCount },
    "Career Page Agent finished"
  );

  return {
    pagesChecked,
    robotsBlocked,
    insertedCount,
    duplicateCount,
    filteredOutCount,
  };
}

/**
 * Syncs fresh 24-48h ATS jobs across all companies ONCE into the shared `central_jobs` pool.
 */
export async function syncCentralAtsPool({
  centralJobsRepo,
  careerPages = [],
  recencyDays = 2,
  maxJobs = 500,
  fetchFn = globalThis.fetch,
  robotsChecker = null,
  logger = null,
  now = new Date(),
}) {
  const proxyRepo = {
    async upsertDiscoveredJob(candidate) {
      const res = await centralJobsRepo.upsertCentralJob(candidate);
      return {
        inserted: res.inserted,
        duplicate: res.cached,
        job: { ...res.job, jobId: res.job?.dedupeKey },
      };
    },
  };

  return runCareerPageAgent({
    careerPages,
    jobsRepo: proxyRepo,
    recencyDays,
    preferredTitles: [],
    maxJobs,
    fetchFn,
    robotsChecker,
    logger,
    now,
  });
}

/**
 * Copies matching fresh jobs from `central_jobs` into a specific user's `jobsRepo` in milliseconds.
 */
export async function routeCentralJobsToUser({
  centralJobsRepo,
  jobsRepo,
  auditStore = null,
  targetRoles = [],
  locations = [],
  maxAgeHours = 48,
  limit = 50,
  now = new Date(),
}) {
  const matches = await centralJobsRepo.findRecentMatchingJobs({
    roles: targetRoles,
    locations,
    maxAgeHours,
    limit,
    now,
  });

  let insertedCount = 0;
  let duplicateCount = 0;
  for (const job of matches) {
    const res = await jobsRepo.upsertDiscoveredJob({
      dedupeKey: job.dedupeKey,
      source: job.source,
      company: job.company,
      title: job.title,
      location: job.location,
      description: job.description,
      rawText: job.rawText,
      applyUrl: job.applyUrl,
      postedAt: job.postedAt,
    });
    if (res.inserted) {
      insertedCount += 1;
      await auditStore?.logEvent({
        entityType: "job",
        entityId: res.job.jobId,
        action: "job_routed_from_central_pool",
        actor: "central_pool",
        details: { company: job.company, title: job.title, source: job.source },
      });
    } else if (res.duplicate) {
      duplicateCount += 1;
    }
  }

  return { checkedCount: matches.length, insertedCount, duplicateCount };
}
