import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { COLLECTIONS } from "../db/client.js";
import { loadConfig } from "../config/index.js";
import { connectMongo } from "../db/client.js";
import { loadMasterProfile } from "../profile/schema.js";
import { buildResumeHtml } from "../services/pdf.js";
import {
  getAgentLiveState,
  getRunWatermark,
  resetLiveAgentStates,
  telemetryBus,
} from "./telemetry.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CANVAS_HTML_PATH = path.join(__dirname, "canvas.html");
const PUBLIC_PREVIEW_HTML_PATH = path.join(__dirname, "public_preview.html");
const ADMIN_PREVIEW_HTML_PATH = path.join(__dirname, "admin_preview.html");

export const AGENT_CATALOG = [
  {
    id: "email_discovery",
    name: "Email Discovery",
    lane: "discovery",
    role: "Parses LinkedIn, Indeed & Naukri Gmail job alerts deterministically.",
    inputDesc: "Gmail job-alert HTML emails",
    outputDesc: "Deduplicated jobs (status: discovered) + unmatched list",
    runAgents: ["email_discovery"],
    eventActors: ["email_discovery_agent", "email_discovery"],
  },
  {
    id: "career_page",
    name: "Career Page",
    lane: "discovery",
    role: "Checks robots.txt and fetches Greenhouse, Lever & JSON-LD boards.",
    inputDesc: "Configured company career URLs",
    outputDesc: "Deduplicated direct-company jobs",
    runAgents: ["career_page"],
    eventActors: ["career_page_agent", "career_page"],
  },
  {
    id: "extraction",
    name: "Extraction Agent",
    lane: "discovery",
    role: "Uses Groq LLM + Zod to parse raw JD text into structured JSON.",
    inputDesc: "Raw job description text",
    outputDesc: "Structured company, title, skills, location & remoteMode",
    runAgents: [],
    eventActors: ["extraction_agent"],
  },
  {
    id: "matching",
    name: "Matching Agent",
    lane: "discovery",
    role: "Applies rules + local RAG embeddings to score job fit (0-100).",
    inputDesc: "Extracted job JSON + master_profile.json",
    outputDesc: "matchScore, missing skills & matched/filtered status",
    runAgents: [],
    eventActors: ["matching_agent"],
  },
  {
    id: "resume",
    name: "Resume Agent",
    lane: "discovery",
    role: "Uses RAG to tailor resume summary & bullets for the target role.",
    inputDesc: "Top-k profile bullets + extracted JD",
    outputDesc: "Tailored resume JSON draft",
    runAgents: [],
    eventActors: ["resume_agent"],
  },
  {
    id: "validator",
    name: "Truthfulness Validator",
    lane: "discovery",
    role: "Deterministic guardrail blocking fake skills, numbers, dates & employers.",
    inputDesc: "Tailored resume JSON + master_profile.json",
    outputDesc: "validated (PDF -> Drive) or retry feedback",
    runAgents: [],
    eventActors: ["resume_validator", "job_pipeline_graph"],
  },
  {
    id: "orchestrator",
    name: "Orchestrator & Cap",
    lane: "hitl",
    role: "Enforces daily LLM & application caps and queues overflow.",
    inputDesc: "Validated jobs + daily caps",
    outputDesc: "Telegram approval batch or queued_cap",
    runAgents: ["orchestrator"],
    eventActors: ["orchestrator", "system"],
  },
  {
    id: "telegram_hitl",
    name: "Telegram HITL",
    lane: "hitl",
    role: "Captures owner Approve / Skip / I Applied / Send Draft clicks.",
    inputDesc: "Owner button clicks in Telegram",
    outputDesc: "Approved triggers & audit events",
    runAgents: [],
    eventActors: ["owner", "telegram", "hitl_router"],
  },
  {
    id: "application_prep",
    name: "Application Prep",
    lane: "hitl",
    role: "Detects login/CAPTCHA gates & drafts grounded Q&A Apply Packages.",
    inputDesc: "Approved job + applyUrl + profile",
    outputDesc: "Apply Package on Telegram or needs_manual",
    runAgents: [],
    eventActors: ["application_prep_agent", "applications_repo"],
  },
  {
    id: "monitoring",
    name: "Gmail Monitoring",
    lane: "ops",
    role: "Scans inbox every 15m, classifies replies & matches applications.",
    inputDesc: "Recent Gmail inbox messages",
    outputDesc: "Application status updates + urgent Telegram alerts",
    runAgents: ["monitoring"],
    eventActors: ["monitoring_agent"],
  },
  {
    id: "scheduling",
    name: "Scheduling & Follow-Up",
    lane: "ops",
    role: "Checks Calendar free slots & saves Gmail Drafts (never auto-sends).",
    inputDesc: "Interview invites or 7-day silence + Calendar free/busy",
    outputDesc: "Gmail Draft + Telegram Send Draft / Discard card",
    runAgents: ["scheduling"],
    eventActors: ["scheduling_agent", "google_service"],
  },
  {
    id: "reporter",
    name: "Daily Reporter & Catch-Up",
    lane: "ops",
    role: "Sends 9 PM Daily Summary, 3-strike Health Alerts & Startup Catch-Up.",
    inputDesc: "24h MongoDB jobs, applications, runs & events",
    outputDesc: "Telegram + Gmail Draft summary & health alerts",
    runAgents: ["daily_summary"],
    eventActors: ["reporter_agent", "health_tracker"],
  },
];

/**
 * Queries MongoDB and builds the full overall + per-agent UI snapshot.
 */
export async function buildAgentSnapshot({ db, config, now = new Date() }) {
  const since24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);

  const [allJobs, allApps, allEmails, recentRuns, recentEvents, unmatchedEmailsCount] = await Promise.all([
    db.collection(COLLECTIONS.JOBS).find({}).sort({ createdAt: -1 }).limit(200).toArray(),
    db.collection(COLLECTIONS.APPLICATIONS).find({}).limit(200).toArray(),
    db.collection(COLLECTIONS.EMAILS).find({}).sort({ processedAt: -1 }).limit(60).toArray(),
    db.collection(COLLECTIONS.RUNS).find({}).sort({ startedAt: -1 }).limit(100).toArray(),
    db.collection(COLLECTIONS.EVENTS).find({}).sort({ timestamp: -1 }).limit(120).toArray(),
    db.collection(COLLECTIONS.EMAILS).countDocuments({ matched: false }),
  ]);

  const llmCalls24h = recentRuns
    .filter((r) => r.startedAt && new Date(r.startedAt) >= since24h)
    .reduce((sum, r) => sum + (r.llmCallsUsed ?? 0), 0);

  const appliedToday = allApps.filter(
    (a) => a.status === "applied" && a.appliedAt && new Date(a.appliedAt) >= since24h
  ).length;

  const overview = {
    generatedAt: now.toISOString(),
    totalJobs: allJobs.length,
    matchedJobs: allJobs.filter((j) =>
      ["matched", "validated", "awaiting_approval", "approved", "prepared", "applied"].includes(j.status)
    ).length,
    awaitingApproval: allJobs.filter((j) => j.status === "awaiting_approval").length,
    queuedCap: allJobs.filter((j) => j.status === "queued_cap").length,
    totalApplications: allApps.length,
    appliedToday,
    dailyApplicationCap: config?.caps?.dailyApplications ?? 10,
    llmCalls24h,
    dailyLlmBudget: config?.llm?.dailyCallBudget ?? 150,
    unmatchedEmails: unmatchedEmailsCount,
  };

  const watermark = getRunWatermark();

  const agents = AGENT_CATALOG.map((def) => {
    const matchingRuns = recentRuns.filter((r) => def.runAgents.includes(r.agent));
    const matchingEvents = recentEvents.filter((e) => def.eventActors.includes(e.actor));
    const latestRun = matchingRuns[0] ?? null;
    const latestEvent = matchingEvents[0] ?? null;

    const runFresh = !watermark || (latestRun?.startedAt && new Date(latestRun.startedAt) >= watermark);
    const eventFresh = !watermark || (latestEvent?.timestamp && new Date(latestEvent.timestamp) >= watermark);

    const liveState = getAgentLiveState(def.id);
    let status = "idle";
    if (liveState?.status === "running" || (runFresh && latestRun?.status === "running")) {
      status = "running";
    } else if (
      liveState?.status === "error" ||
      (runFresh && latestRun?.status === "failed") ||
      (eventFresh && String(latestEvent?.action ?? "").includes("failed"))
    ) {
      status = "error";
    } else if (
      liveState?.status === "done" ||
      (runFresh && latestRun?.status === "succeeded") ||
      (eventFresh && Boolean(latestEvent))
    ) {
      status = "active";
    }

    const lastAt = liveState?.updatedAt ?? (runFresh ? latestRun?.startedAt : null) ?? (eventFresh ? latestEvent?.timestamp : null);

    return {
      id: def.id,
      name: def.name,
      lane: def.lane,
      role: def.role,
      inputDesc: def.inputDesc,
      outputDesc: def.outputDesc,
      status,
      lastAt: lastAt ? new Date(lastAt).toISOString() : null,
      latestAction:
        liveState?.status === "running"
          ? liveState.action
          : liveState?.action ?? (eventFresh ? latestEvent?.action : null) ?? (runFresh ? latestRun?.status : null) ?? "waiting",
      latestDetails: latestEvent?.details ?? latestRun?.metadata ?? {},
      recentEvents: matchingEvents.slice(0, 12).map((e) => ({
        timestamp: e.timestamp,
        action: e.action,
        entityId: e.entityId,
        details: e.details,
      })),
    };
  });

  const timeline = recentEvents.slice(0, 40).map((e) => ({
    eventId: e.eventId,
    timestamp: e.timestamp,
    actor: e.actor,
    action: e.action,
    entityType: e.entityType,
    entityId: e.entityId,
    details: e.details,
  }));

  const appByJobId = new Map(allApps.map((a) => [a.jobId, a]));

  const jobsList = allJobs.slice(0, 150).map((j) => {
    const app = appByJobId.get(j.jobId);
    return {
      jobId: j.jobId,
      date: j.createdAt ?? j.updatedAt ?? null,
      company: j.extracted?.company ?? j.company ?? "Unknown Company",
      title: j.extracted?.title ?? j.title ?? "Untitled Role",
      source: j.source ?? "email",
      location: j.extracted?.location ?? j.location ?? "Unspecified",
      matchScore: j.matchScore ?? 0,
      status: app?.status ?? j.status ?? "discovered",
      drivePdfUrl:
        j.resumeDriveUrl ??
        j.resume?.driveWebViewLink ??
        j.drivePdfUrl ??
        (j.localPdfPath ? `/api/local-pdf/${encodeURIComponent(path.basename(j.localPdfPath))}` : null) ??
        (j.tailoredResume ? `/api/resume/${encodeURIComponent(j.jobId)}` : null),
      applyUrl: j.extracted?.applyUrl ?? j.applyUrl ?? null,
      interviewPrep: j.prepPackage?.answers?.interviewPrep ?? null,
    };
  });

  const emailsList = allEmails.map((e) => ({
    messageId: e.messageId,
    date: e.processedAt ?? null,
    from: e.from ?? "",
    subject: e.subject ?? "(No subject)",
    classification: e.classification ?? (e.matched === false ? "unmatched" : "scanned"),
    companyName: e.companyName ?? null,
    matched: Boolean(e.matched),
    matchedJobId: e.matchedJobId ?? null,
    summary: e.summary ?? e.reason ?? "",
  }));

  const draftsList = allApps
    .filter((a) => a.pendingDraftId || a.followUpCount > 0 || a.status === "interview")
    .map((a) => ({
      jobId: a.jobId,
      company: a.company ?? "Unknown",
      title: a.title ?? "Role",
      status: a.status ?? "applied",
      followUpCount: a.followUpCount ?? 0,
      pendingDraftId: a.pendingDraftId ?? null,
      pendingDraftStatus: a.pendingDraftStatus ?? null,
      proposedSlots: a.proposedSlots ?? [],
      updatedAt: a.updatedAt ?? null,
    }));

  const plainActivity = recentEvents.slice(0, 50).map((e) => ({
    timestamp: e.timestamp,
    actor: e.actor,
    action: e.action,
    sentence: formatPlainActivity(e),
  }));

  const tmpDir = path.resolve("tmp");
  let localPdfs = [];
  if (fs.existsSync(tmpDir)) {
    localPdfs = fs
      .readdirSync(tmpDir)
      .filter((f) => f.toLowerCase().endsWith(".pdf"))
      .map((fileName) => {
        const stat = fs.statSync(path.join(tmpDir, fileName));
        return {
          fileName,
          url: `/api/local-pdf/${encodeURIComponent(fileName)}`,
          sizeKb: Math.max(1, Math.round(stat.size / 1024)),
          modifiedAt: stat.mtime.toISOString(),
        };
      })
      .sort((a, b) => (a.modifiedAt < b.modifiedAt ? 1 : -1));
  }

  return {
    overview,
    agents,
    timeline,
    jobsList,
    localPdfs,
    emailsList,
    draftsList,
    plainActivity,
  };
}

function formatPlainActivity(ev) {
  const d = ev.details ?? {};
  const label = d.company && d.title ? `${d.title} at ${d.company}` : d.company || ev.entityId || "";
  switch (ev.action) {
    case "job_extracted":
      return `Extraction Agent read job details for ${label}`;
    case "job_matched":
    case "matching_completed":
      return `Matching Agent scored ${label} (${d.matchScore ?? "?"}/100 — ${d.status ?? "done"})`;
    case "resume_tailored_draft":
      return `Resume Agent prepared a tailored resume draft for ${ev.entityId ?? "job"}`;
    case "resume_validated":
      return `Truthfulness Validator approved resume for ${ev.entityId ?? "job"} (0 hallucinations)`;
    case "approved":
      return `You tapped Approve in Telegram for ${label}`;
    case "skipped":
      return `You tapped Skip in Telegram for ${label}`;
    case "applied":
      return `Recorded application as Applied for ${label}`;
    case "daily_summary_sent":
      return `Daily Reporter sent today's summary (${d.jobsDiscovered ?? 0} discovered, ${d.appliedToday ?? 0} applied)`;
    case "draft_created":
      return `Scheduling Agent saved a Gmail Draft (${d.kind ?? "reply"}) — waiting for your approval`;
    case "draft_approved_for_send":
      return `You tapped Send Draft in Telegram — email sent cleanly`;
    case "startup_catchup":
      return `System ran Startup Catch-Up for missed schedules`;
    case "health_alert_triggered":
      return `Health Alert sent to Telegram after repeated errors on ${ev.entityId}`;
    default:
      return `${ev.actor}: ${ev.action}${label ? ` (${label})` : ""}`;
  }
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

/**
 * Starts the lightweight Node HTTP + SSE Live Agent Canvas server.
 */
export async function createUiServer({ db, config, logger = null, port = 3848, actions = {} } = {}) {
  const sseClients = new Set();
  let busyAction = null;

  const onTelemetry = (packet) => {
    const data = `data: ${JSON.stringify(packet)}\n\n`;
    for (const res of sseClients) {
      res.write(data);
    }
  };
  telemetryBus.on("update", onTelemetry);

  const heartbeat = setInterval(() => {
    for (const res of sseClients) {
      res.write(": ping\n\n");
    }
  }, 20000);

  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url ?? "/").split("?")[0];

    if (urlPath === "/" || urlPath === "/index.html") {
      try {
        const html = fs.readFileSync(CANVAS_HTML_PATH, "utf8");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(html);
      } catch (err) {
        res.writeHead(500, { "Content-Type": "text/plain" });
        res.end(`Failed to load canvas.html: ${err.message}`);
      }
      return;
    }

    if (urlPath === "/preview" || urlPath === "/app") {
      try {
        const html = fs.readFileSync(PUBLIC_PREVIEW_HTML_PATH, "utf8");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(html);
      } catch (err) {
        res.writeHead(500, { "Content-Type": "text/plain" });
        res.end(`Failed to load public_preview.html: ${err.message}`);
      }
      return;
    }

    if (urlPath === "/admin") {
      try {
        const html = fs.readFileSync(ADMIN_PREVIEW_HTML_PATH, "utf8");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(html);
      } catch (err) {
        res.writeHead(500, { "Content-Type": "text/plain" });
        res.end(`Failed to load admin_preview.html: ${err.message}`);
      }
      return;
    }

    if (urlPath === "/api/state") {
      try {
        const snapshot = await buildAgentSnapshot({ db, config });
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(snapshot));
      } catch (err) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    if (urlPath.startsWith("/api/local-pdf/")) {
      const safeName = path.basename(decodeURIComponent(urlPath.slice("/api/local-pdf/".length)));
      const filePath = path.resolve("tmp", safeName);
      if (!safeName.toLowerCase().endsWith(".pdf") || !fs.existsSync(filePath)) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("PDF not found");
        return;
      }
      res.writeHead(200, {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${safeName}"`,
      });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    if (urlPath.startsWith("/api/resume/")) {
      const jobId = decodeURIComponent(urlPath.slice("/api/resume/".length));
      try {
        const job = await db.collection(COLLECTIONS.JOBS).findOne({ jobId });
        if (!job) {
          res.writeHead(404, { "Content-Type": "text/plain" });
          res.end("Job not found");
          return;
        }
        const driveLink = job.resume?.driveWebViewLink ?? job.drivePdfUrl;
        if (job.tailoredResume) {
          const profilePath = fs.existsSync(path.resolve("profile/master_profile.json"))
            ? path.resolve("profile/master_profile.json")
            : path.resolve("profile/master_profile.example.json");
          const profile = loadMasterProfile(profilePath);
          const html = buildResumeHtml({ tailored: job.tailoredResume, profile });
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(html);
          return;
        }
        if (driveLink) {
          res.writeHead(302, { Location: driveLink });
          res.end();
          return;
        }
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("No tailored resume built for this job yet.");
      } catch (err) {
        res.writeHead(500, { "Content-Type": "text/plain" });
        res.end(`Failed to render resume: ${err.message}`);
      }
      return;
    }

    if (req.method === "POST" && urlPath.startsWith("/api/demo/")) {
      const actionMap = {
        "/api/demo/inject-job": actions.injectDemoJob,
        "/api/demo/run-discovery": actions.runDiscovery,
        "/api/demo/check-inbox": actions.runMonitor,
        "/api/demo/send-summary": actions.runSummary,
      };
      const handler = actionMap[urlPath];
      if (!handler) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Demo action not available in standalone UI mode. Run `npm start`." }));
        return;
      }
      if (busyAction) {
        res.writeHead(409, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: `Already running: ${busyAction}` }));
        return;
      }
      busyAction = urlPath;
      try {
        resetLiveAgentStates();
        const body = await readJsonBody(req);
        const result = await handler(body);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: true, result: result ?? null }));
      } catch (err) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message }));
      } finally {
        busyAction = null;
      }
      return;
    }

    if (urlPath === "/api/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write(`data: ${JSON.stringify({ type: "connected", timestamp: new Date().toISOString() })}\n\n`);
      sseClients.add(res);
      req.on("close", () => {
        sseClients.delete(res);
      });
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Not found" }));
  });

  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : port;
  logger?.info({ url: `http://127.0.0.1:${actualPort}` }, "Live Agent Canvas UI listening");

  return {
    port: actualPort,
    url: `http://127.0.0.1:${actualPort}`,
    server,
    async close() {
      clearInterval(heartbeat);
      telemetryBus.off("update", onTelemetry);
      for (const client of sseClients) client.end();
      sseClients.clear();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

// Standalone runner (`npm run ui`)
if (process.argv[1]?.endsWith("server.js")) {
  const config = loadConfig();
  const mongo = await connectMongo({
    uri: config.env.MONGODB_URI,
    dbName: config.env.MONGODB_DB_NAME,
  });
  const port = Number(process.env.UI_PORT ?? 3848);
  const ui = await createUiServer({ db: mongo.db, config, port });
  console.log(`\nLive Agent Canvas UI running at ${ui.url}\nPress Ctrl+C to stop.\n`);

  const shutdown = async () => {
    await ui.close();
    await mongo.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
