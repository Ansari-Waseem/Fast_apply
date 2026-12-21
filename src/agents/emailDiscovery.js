import * as cheerio from "cheerio";
import { enrichLinkedInJobWithApify } from "../services/apifyLinkedIn.js";

const NOISE_LINK_RE = /unsubscribe|manage alerts|notification settings|privacy|help center|terms|view all jobs|see more jobs/i;

/**
 * Identifies which job platform sent an alert email from sender/subject headers.
 */
export function detectAlertPlatform({ from = "", subject = "" }) {
  const combined = `${from} ${subject}`.toLowerCase();
  if (combined.includes("linkedin")) return "linkedin";
  if (combined.includes("indeed")) return "indeed";
  if (combined.includes("naukri")) return "naukri";
  return "unknown";
}

function cleanText(str) {
  return String(str ?? "").replace(/\s+/g, " ").trim();
}

/**
 * Extracts structured job cards from HTML alert emails using card containers or job-link anchors.
 */
function parseStructuredCards(html, { platform, cardSelector, linkPattern }) {
  if (!html || typeof html !== "string") return [];
  const $ = cheerio.load(html);
  const jobs = [];
  const seenUrls = new Set();

  // Primary: structured card blocks (e.g. .job-card, tr[data-job])
  $(cardSelector).each((_, el) => {
    const card = $(el);
    const linkEl = card.find("a[href]").first();
    const href = cleanText(linkEl.attr("href"));
    const title = cleanText(card.find(".job-title, h2, h3").first().text() || linkEl.text());
    const company = cleanText(card.find(".company, .job-company").first().text());
    const location = cleanText(card.find(".location, .job-location").first().text());
    const snippet = cleanText(card.find(".snippet, .job-snippet, p").first().text());

    if (!href || !title || NOISE_LINK_RE.test(title) || NOISE_LINK_RE.test(href)) return;
    if (seenUrls.has(href)) return;
    seenUrls.add(href);

    jobs.push({
      source: `email:${platform}`,
      title,
      company: company || "Unknown Company",
      location: location || "Unspecified",
      applyUrl: href,
      rawText: [
        `Company: ${company || "Unknown Company"}`,
        `Role: ${title}`,
        location ? `Location: ${location}` : "",
        snippet ? `Description: ${snippet}` : "",
        `Apply: ${href}`,
      ]
        .filter(Boolean)
        .join("\n"),
    });
  });

  if (jobs.length > 0) return jobs;

  // Secondary: anchor links matching the platform's job URL pattern
  $("a[href]").each((_, el) => {
    const a = $(el);
    const href = cleanText(a.attr("href"));
    const title = cleanText(a.text());
    if (!href || !title || !linkPattern.test(href)) return;
    if (NOISE_LINK_RE.test(title) || NOISE_LINK_RE.test(href)) return;
    if (seenUrls.has(href)) return;
    seenUrls.add(href);

    let container = a.closest("tr, div, li");
    if (cleanText(container.text()).length <= title.length + 3) {
      container = a.closest("table, div, li");
    }
    const parentText = cleanText(container.text()).slice(0, 500);
    jobs.push({
      source: `email:${platform}`,
      title,
      company: "Unknown Company",
      location: "Unspecified",
      applyUrl: href,
      rawText: `Role: ${title}\nContext: ${parentText}\nApply: ${href}`,
    });
  });

  return jobs;
}

const PLATFORM_RULES = {
  linkedin: {
    cardSelector: ".job-card, [data-job-card='linkedin']",
    linkPattern: /linkedin\.com\/(?:comm\/)?jobs\/view/i,
  },
  indeed: {
    cardSelector: ".job-card, [data-job-card='indeed']",
    linkPattern: /indeed\.(?:com|co\.in)\/(?:viewjob|rc\/clk|pagead)/i,
  },
  naukri: {
    cardSelector: ".job-card, [data-job-card='naukri']",
    linkPattern: /naukri\.com\/job-listings/i,
  },
};

/**
 * Deterministic alert email parser (Rs 0, no LLM). Supports LinkedIn, Indeed, and Naukri.
 */
export function parseAlertEmail(email) {
  const platform = detectAlertPlatform(email);
  if (platform === "unknown") {
    return { platform, jobs: [], reason: "unknown_platform" };
  }

  const rule = PLATFORM_RULES[platform];
  const jobs = parseStructuredCards(email.html, {
    platform,
    cardSelector: rule.cardSelector,
    linkPattern: rule.linkPattern,
  });

  return {
    platform,
    jobs,
    reason: jobs.length > 0 ? "parsed_ok" : "no_jobs_found_in_html",
  };
}

/**
 * Agent 1: Email Discovery Agent.
 * Reads Gmail alert emails, extracts jobs deterministically, deduplicates via jobsRepo,
 * and routes unparseable emails to the `unmatched` list so nothing is dropped.
 */
export async function runEmailDiscoveryAgent({
  emails = null,
  googleService = null,
  jobsRepo,
  centralJobsRepo = null,
  apifyToken = process.env.APIFY_TOKEN,
  apifyDailyCap = 80,
  fetchFn = globalThis.fetch,
  auditStore = null,
  logger = null,
  maxJobs = 50,
}) {
  const alertEmails = emails ?? (await googleService.fetchJobAlertEmails());

  let emailsProcessed = 0;
  let emailsSkipped = 0;
  let unmatchedCount = 0;
  let insertedCount = 0;
  let duplicateCount = 0;

  for (const email of alertEmails) {
    if (insertedCount >= maxJobs) break;

    if (await jobsRepo.hasProcessedEmail(email.messageId)) {
      emailsSkipped += 1;
      continue;
    }

    const parsed = parseAlertEmail(email);
    emailsProcessed += 1;

    if (parsed.jobs.length === 0) {
      unmatchedCount += 1;
      await jobsRepo.recordEmail({
        messageId: email.messageId,
        threadId: email.threadId ?? null,
        from: email.from ?? "",
        subject: email.subject ?? "",
        receivedAt: email.receivedAt ?? new Date(),
        kind: "unmatched",
        classification: "job_alert_unparseable",
        confidence: 0,
        reason: parsed.reason,
      });

      await auditStore?.logEvent({
        entityType: "email",
        entityId: email.messageId,
        action: "email_unmatched",
        actor: "email_discovery_agent",
        details: { from: email.from, subject: email.subject, reason: parsed.reason },
      });

      logger?.warn(
        { messageId: email.messageId, reason: parsed.reason },
        "Unparseable alert email routed to unmatched list"
      );
      continue;
    }

    await jobsRepo.recordEmail({
      messageId: email.messageId,
      threadId: email.threadId ?? null,
      from: email.from ?? "",
      subject: email.subject ?? "",
      receivedAt: email.receivedAt ?? new Date(),
      kind: "job_alert",
      classification: parsed.platform,
      confidence: 1,
      extractedCount: parsed.jobs.length,
    });

    for (const rawCandidate of parsed.jobs) {
      if (insertedCount >= maxJobs) break;
      let candidate = rawCandidate;
      if (candidate.source === "email:linkedin" && (apifyToken || centralJobsRepo)) {
        const enriched = await enrichLinkedInJobWithApify({
          job: candidate,
          centralJobsRepo,
          apiToken: apifyToken,
          dailyCap: apifyDailyCap,
          fetchFn,
          logger,
        });
        candidate = enriched.job;
      }

      const res = await jobsRepo.upsertDiscoveredJob({
        ...candidate,
        postedAt: candidate.postedAt ?? (email.receivedAt ? new Date(email.receivedAt).toISOString() : null),
      });

      if (res.inserted) {
        insertedCount += 1;
        await auditStore?.logEvent({
          entityType: "job",
          entityId: res.job.jobId,
          action: "job_discovered",
          actor: "email_discovery_agent",
          details: { source: candidate.source, company: candidate.company, title: candidate.title },
        });
      } else if (res.duplicate) {
        duplicateCount += 1;
      }
    }
  }

  logger?.info(
    { emailsProcessed, emailsSkipped, insertedCount, duplicateCount, unmatchedCount },
    "Email Discovery Agent finished"
  );

  return {
    emailsProcessed,
    emailsSkipped,
    insertedCount,
    duplicateCount,
    unmatchedCount,
  };
}
