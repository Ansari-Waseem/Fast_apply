import { canonicalizeUrl, computeDedupeKey } from "../utils/dedupe.js";

const DEFAULT_ACTOR = "curious_coder~linkedin-jobs-scraper";

/**
 * Fetches full Job Description for a LinkedIn job URL via Apify, using MongoDB `central_jobs`
 * as a cache first and enforcing a daily Apify scrape cap so free credits last all month.
 */
export async function enrichLinkedInJobWithApify({
  job,
  centralJobsRepo = null,
  apiToken = process.env.APIFY_TOKEN,
  actorId = DEFAULT_ACTOR,
  dailyCap = 80,
  fetchFn = globalThis.fetch,
  logger = null,
  now = new Date(),
}) {
  if (!job?.applyUrl || !/linkedin\.com\/jobs/i.test(job.applyUrl)) {
    return { enriched: false, source: "not_linkedin", job };
  }

  const canonicalUrl = canonicalizeUrl(job.applyUrl);
  const dedupeKey = computeDedupeKey({ ...job, applyUrl: canonicalUrl });

  // 1. Check MongoDB cache first ($0 Apify cost)
  if (centralJobsRepo) {
    const cached =
      (await centralJobsRepo.findByDedupeKey(dedupeKey)) ||
      (await centralJobsRepo.findByApplyUrl(canonicalUrl));
    if (cached?.description) {
      return {
        enriched: true,
        fromCache: true,
        job: mergeEnrichedFields(job, cached),
      };
    }

    // 2. Enforce daily Apify cap
    const usedToday = await centralJobsRepo.countFetchedToday({
      source: "apify:linkedin",
      now,
    });
    if (usedToday >= dailyCap) {
      logger?.warn({ usedToday, dailyCap }, "Daily Apify LinkedIn scrape cap reached; skipping");
      return { enriched: false, capped: true, job };
    }
  }

  if (!apiToken) {
    return { enriched: false, reason: "missing_apify_token", job };
  }

  // 3. Call Apify Actor sync endpoint
  try {
    const endpoint = `https://api.apify.com/v2/acts/${actorId}/run-sync-get-dataset-items?token=${encodeURIComponent(apiToken)}`;
    const cleanUrl = canonicalUrl.replace(/\/$/, "");
    const res = await fetchFn(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        urls: [cleanUrl],
      }),
      signal: AbortSignal.timeout(120000),
    });

    if (!res.ok) {
      logger?.warn({ status: res.status, url: cleanUrl }, "Apify LinkedIn fetch returned non-OK");
      return { enriched: false, reason: `http_${res.status}`, job };
    }

    const items = await res.json();
    const item = Array.isArray(items) ? items[0] : null;
    const rawDesc =
      item?.descriptionText ||
      item?.description ||
      item?.jobDescription ||
      item?.descriptionHtml ||
      "";
    const description = String(rawDesc).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (!item || !description) {
      return {
        enriched: false,
        reason: item ? `missing_desc_keys:${Object.keys(item).join(",")}` : "empty_apify_result",
        job,
      };
    }

    const enrichedRecord = {
      dedupeKey,
      source: "apify:linkedin",
      company: item.companyName || job.company || "Unknown Company",
      title: item.title || job.title || "Untitled Role",
      location: item.location || job.location || "Unspecified",
      description,
      applyUrl: canonicalUrl,
      postedAt: item.postedAt || item.publishedAt || now.toISOString(),
      rawText: [
        `Company: ${item.companyName || job.company || "Unknown Company"}`,
        `Role: ${item.title || job.title || "Untitled Role"}`,
        `Location: ${item.location || job.location || "Unspecified"}`,
        `Description: ${description}`,
        `Apply: ${canonicalUrl}`,
      ].join("\n"),
    };

    if (centralJobsRepo) {
      await centralJobsRepo.upsertCentralJob(enrichedRecord);
    }

    return {
      enriched: true,
      fromCache: false,
      job: mergeEnrichedFields(job, enrichedRecord),
    };
  } catch (err) {
    logger?.warn({ error: err.message, url: canonicalUrl }, "Apify LinkedIn enrich failed; falling back");
    return { enriched: false, reason: err.message, job };
  }
}

function mergeEnrichedFields(originalJob, enriched) {
  return {
    ...originalJob,
    company: enriched.company || originalJob.company,
    title: enriched.title || originalJob.title,
    location: enriched.location || originalJob.location,
    description: enriched.description || originalJob.description || "",
    rawText: enriched.rawText || originalJob.rawText,
    postedAt: enriched.postedAt || originalJob.postedAt,
  };
}

/**
 * Scrapes a batch of fresh LinkedIn jobs from a `/jobs/search/` URL via Apify
 * and caches all results in `central_jobs` so multiple users share them at $0 repeat cost.
 */
export async function fetchLinkedInSearchWithApify({
  searchUrl,
  count = 20,
  centralJobsRepo = null,
  apiToken = process.env.APIFY_TOKEN,
  actorId = DEFAULT_ACTOR,
  fetchFn = globalThis.fetch,
  logger = null,
  now = new Date(),
}) {
  if (!apiToken || !searchUrl) {
    return { fetchedCount: 0, insertedCount: 0, jobs: [] };
  }

  const endpoint = `https://api.apify.com/v2/acts/${actorId}/run-sync-get-dataset-items?token=${encodeURIComponent(apiToken)}`;
  const res = await fetchFn(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      urls: [searchUrl],
      count,
    }),
    signal: AbortSignal.timeout(180000),
  });

  if (!res.ok) {
    logger?.warn({ status: res.status }, "Apify LinkedIn search fetch failed");
    return { fetchedCount: 0, insertedCount: 0, jobs: [] };
  }

  const items = await res.json();
  const list = Array.isArray(items) ? items.slice(0, count) : [];
  let insertedCount = 0;
  const savedJobs = [];

  for (const item of list) {
    const rawDesc =
      item?.descriptionText ||
      item?.description ||
      item?.jobDescription ||
      item?.descriptionHtml ||
      "";
    const description = String(rawDesc).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const applyUrl = canonicalizeUrl(item?.link || item?.jobUrl || item?.applyUrl || "");
    if (!applyUrl || !description) continue;

    const record = {
      source: "apify:linkedin",
      company: item.companyName || "Unknown Company",
      title: item.title || "Untitled Role",
      location: item.location || "Unspecified",
      description,
      applyUrl,
      postedAt: item.postedAt || item.publishedAt || now.toISOString(),
      rawText: [
        `Company: ${item.companyName || "Unknown Company"}`,
        `Role: ${item.title || "Untitled Role"}`,
        `Location: ${item.location || "Unspecified"}`,
        `Description: ${description}`,
        `Apply: ${applyUrl}`,
      ].join("\n"),
    };

    if (centralJobsRepo) {
      const up = await centralJobsRepo.upsertCentralJob(record);
      if (up.inserted) insertedCount += 1;
    }
    savedJobs.push(record);
  }

  return { fetchedCount: list.length, insertedCount, jobs: savedJobs };
}
