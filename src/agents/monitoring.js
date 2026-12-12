import * as cheerio from "cheerio";
import { z } from "zod";
import { setAgentLiveState } from "../ui/telemetry.js";

export const EmailClassificationSchema = z.object({
  classification: z.enum([
    "interview_invite",
    "rejection",
    "info_request",
    "offer",
    "acknowledgement",
    "unrelated",
  ]),
  companyName: z.string().nullable().optional().default(null),
  roleTitle: z.string().nullable().optional().default(null),
  recruiterName: z.string().nullable().optional().default(null),
  recruiterEmail: z.string().nullable().optional().default(null),
  proposedDates: z.array(z.string()).nullable().optional().default([]),
  summary: z.string().min(1),
});

const STATUS_BY_CLASSIFICATION = {
  interview_invite: "interview",
  offer: "offer",
  info_request: "info_requested",
  rejection: "rejected",
  acknowledgement: "under_review",
};

const URGENT_CLASSIFICATIONS = new Set(["interview_invite", "offer", "info_request"]);

const GENERIC_DOMAINS = new Set([
  "gmail.com",
  "yahoo.com",
  "outlook.com",
  "hotmail.com",
  "greenhouse.io",
  "lever.co",
  "ashbyhq.com",
  "myworkday.com",
  "icims.com",
  "smartrecruiters.com",
  "linkedin.com",
]);

function stripHtml(html) {
  if (!html) return "";
  return cheerio.load(String(html)).text().replace(/\s+/g, " ").trim();
}

function normalizeCompany(name) {
  return String(name ?? "")
    .toLowerCase()
    .replace(/\b(pvt|ltd|inc|llc|corp|technologies|tech|labs|solutions|systems)\b/g, "")
    .replace(/[^a-z0-9]/g, "")
    .trim();
}

function tokenize(str) {
  return new Set(
    String(str ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 2)
  );
}

export function extractEmailAddress(fromHeader) {
  const match = String(fromHeader ?? "").match(/<([^>]+)>/) ?? String(fromHeader ?? "").match(/([^\s<>]+@[^\s<>]+)/);
  return match ? match[1].toLowerCase().trim() : "";
}

function extractDomain(emailAddr) {
  const idx = emailAddr.indexOf("@");
  return idx === -1 ? "" : emailAddr.slice(idx + 1).toLowerCase().trim();
}

/**
 * Matches a classified job email against saved applications using threadId,
 * sender email/domain, company name, and role title similarity.
 */
export function matchEmailToApplication({
  email,
  classified,
  applications = [],
  confidenceThreshold = 0.7,
}) {
  if (!applications.length) {
    return { matched: false, application: null, confidence: 0 };
  }

  const senderEmail = extractEmailAddress(email.from);
  const senderDomain = extractDomain(senderEmail);
  const isGenericDomain = !senderDomain || GENERIC_DOMAINS.has(senderDomain);
  const emailCompanyNorm = normalizeCompany(classified.companyName);
  const subjectAndFrom = `${email.from ?? ""} ${email.subject ?? ""}`;
  const emailTitleTokens = tokenize(classified.roleTitle || email.subject);

  let bestApp = null;
  let bestScore = 0;

  for (const app of applications) {
    if (email.threadId && app.lastThreadId && app.lastThreadId === email.threadId) {
      return { matched: true, application: app, confidence: 0.98 };
    }

    if (senderEmail && app.recruiterContact?.email?.toLowerCase() === senderEmail) {
      return { matched: true, application: app, confidence: 0.95 };
    }

    let score = 0;
    const appCompanyNorm = normalizeCompany(app.company);

    // 1. Company name match (0.60)
    if (appCompanyNorm) {
      if (emailCompanyNorm && (appCompanyNorm === emailCompanyNorm || emailCompanyNorm.includes(appCompanyNorm) || appCompanyNorm.includes(emailCompanyNorm))) {
        score += 0.6;
      } else if (normalizeCompany(subjectAndFrom).includes(appCompanyNorm)) {
        score += 0.5;
      }
    }

    // 2. Non-generic sender domain match against company or applyUrl host (0.30)
    if (!isGenericDomain) {
      const domainBase = senderDomain.split(".")[0];
      let applyHost = "";
      try {
        applyHost = app.applyUrl ? new URL(app.applyUrl).hostname.toLowerCase() : "";
      } catch {
        applyHost = "";
      }
      if ((appCompanyNorm && domainBase.includes(appCompanyNorm)) || (applyHost && applyHost.includes(senderDomain))) {
        score += 0.3;
      }
    }

    // 3. Role title token overlap (up to 0.25)
    const appTitleTokens = tokenize(app.title);
    if (appTitleTokens.size > 0 && emailTitleTokens.size > 0) {
      let overlap = 0;
      for (const tok of appTitleTokens) {
        if (emailTitleTokens.has(tok)) overlap += 1;
      }
      score += (overlap / appTitleTokens.size) * 0.25;
    }

    const clamped = Math.min(1, Number(score.toFixed(2)));
    if (clamped > bestScore) {
      bestScore = clamped;
      bestApp = app;
    }
  }

  return {
    matched: bestScore >= confidenceThreshold,
    application: bestScore >= confidenceThreshold ? bestApp : null,
    confidence: bestScore,
  };
}

/**
 * Agent 7: Gmail Monitoring Agent.
 * Idempotently polls inbox, classifies company replies, matches to applications,
 * updates statuses, sends urgent alerts, and surfaces low-confidence emails as unmatched.
 */
export async function runMonitoringAgent({
  emails = null,
  googleService = null,
  jobsRepo,
  applicationsRepo,
  llmClient,
  auditStore = null,
  telegramService = null,
  logger = null,
  confidenceThreshold = 0.7,
}) {
  setAgentLiveState("monitoring", "running", "scanning Gmail inbox");
  const inboxEmails = emails ?? (await googleService.fetchRecentInboxEmails());
  const allApplications = await applicationsRepo.findAllActive({ limit: 200 });

  let emailsScanned = 0;
  let emailsSkipped = 0;
  let updatedCount = 0;
  let unmatchedCount = 0;
  let urgentAlertsSent = 0;

  for (const email of inboxEmails) {
    if (await jobsRepo.hasProcessedEmail(email.messageId)) {
      emailsSkipped += 1;
      continue;
    }

    emailsScanned += 1;
    const bodyText = (email.text?.trim() || stripHtml(email.html) || email.snippet || "").slice(0, 4000);

    const prompt = [
      "Classify this incoming email for a job applicant and extract key details.",
      "Categories: interview_invite, rejection, info_request, offer, acknowledgement, unrelated.",
      "Return strictly valid JSON matching the schema. Use null for missing optional fields.",
      "",
      `From: ${email.from ?? ""}`,
      `Subject: ${email.subject ?? ""}`,
      `Body:\n${bodyText}`,
    ].join("\n");

    const classified = await llmClient.generateStructured(EmailClassificationSchema, prompt);

    if (classified.classification === "unrelated") {
      await jobsRepo.recordEmail({
        messageId: email.messageId,
        threadId: email.threadId ?? null,
        from: email.from ?? "",
        subject: email.subject ?? "",
        receivedAt: email.receivedAt ?? new Date(),
        kind: "unrelated",
        classification: "unrelated",
        confidence: 1,
      });
      continue;
    }

    const match = matchEmailToApplication({
      email,
      classified,
      applications: allApplications,
      confidenceThreshold,
    });

    if (!match.matched) {
      unmatchedCount += 1;
      await jobsRepo.recordEmail({
        messageId: email.messageId,
        threadId: email.threadId ?? null,
        from: email.from ?? "",
        subject: email.subject ?? "",
        receivedAt: email.receivedAt ?? new Date(),
        kind: "unmatched",
        classification: classified.classification,
        confidence: match.confidence,
        reason: "low_confidence_application_match",
      });

      await auditStore?.logEvent({
        entityType: "email",
        entityId: email.messageId,
        action: "email_unmatched",
        actor: "monitoring_agent",
        details: {
          classification: classified.classification,
          confidence: match.confidence,
          subject: email.subject,
        },
      });

      await telegramService?.sendStatusAlert({
        type: "unmatched",
        title: "Unmatched Recruiter Email",
        details: [
          `From: ${email.from}`,
          `Subject: ${email.subject}`,
          `Classified as: ${classified.classification} (match confidence: ${Math.round(match.confidence * 100)}%)`,
          `Summary: ${classified.summary}`,
        ].join("\n"),
      });
      continue;
    }

    const app = match.application;
    const nextStatus = STATUS_BY_CLASSIFICATION[classified.classification] ?? app.status;
    const senderEmail = classified.recruiterEmail || extractEmailAddress(email.from);

    const appUpdate = {
      status: nextStatus,
      lastEmailAt: email.receivedAt ?? new Date(),
      lastThreadId: email.threadId ?? app.lastThreadId ?? null,
    };

    if (senderEmail || classified.recruiterName) {
      appUpdate.recruiterContact = {
        name: classified.recruiterName ?? app.recruiterContact?.name ?? null,
        email: senderEmail || app.recruiterContact?.email || null,
      };
    }

    if (classified.classification === "interview_invite") {
      appUpdate.interviewDetails = {
        proposedDates: classified.proposedDates ?? [],
        summary: classified.summary,
        receivedAt: email.receivedAt ?? new Date(),
      };
    }

    if (classified.classification === "offer" || classified.classification === "rejection") {
      appUpdate.outcome = classified.classification;
    }

    await applicationsRepo.updateApplication(app.applicationId, appUpdate);
    await jobsRepo.updateJobState(app.jobId, { status: nextStatus });

    await jobsRepo.recordEmail({
      messageId: email.messageId,
      threadId: email.threadId ?? null,
      from: email.from ?? "",
      subject: email.subject ?? "",
      receivedAt: email.receivedAt ?? new Date(),
      kind: "recruiter_reply",
      classification: classified.classification,
      confidence: match.confidence,
      matchedApplicationId: app.applicationId,
    });

    await auditStore?.logEvent({
      entityType: "application",
      entityId: app.applicationId,
      action: "application_status_updated",
      actor: "monitoring_agent",
      details: {
        classification: classified.classification,
        newStatus: nextStatus,
        confidence: match.confidence,
      },
    });

    updatedCount += 1;

    if (URGENT_CLASSIFICATIONS.has(classified.classification)) {
      urgentAlertsSent += 1;
      await telegramService?.sendStatusAlert({
        type: classified.classification,
        title: `Urgent Update: ${classified.classification.replace("_", " ").toUpperCase()}`,
        details: [
          `Company: ${app.company}`,
          `Role: ${app.title}`,
          `New Status: ${nextStatus}`,
          classified.proposedDates?.length
            ? `Proposed Dates: ${classified.proposedDates.join(", ")}`
            : "",
          `Summary: ${classified.summary}`,
        ]
          .filter(Boolean)
          .join("\n"),
      });
    }
  }

  logger?.info(
    { emailsScanned, emailsSkipped, updatedCount, unmatchedCount, urgentAlertsSent },
    "Gmail Monitoring Agent finished"
  );
  setAgentLiveState("monitoring", "done", `scanned ${emailsScanned} emails`);

  return {
    emailsScanned,
    emailsSkipped,
    updatedCount,
    unmatchedCount,
    urgentAlertsSent,
  };
}
