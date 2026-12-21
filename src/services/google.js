import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { google } from "googleapis";

/**
 * Ensures the token directory exists and persists OAuth tokens safely on disk.
 */
function saveTokens(tokenPath, tokens) {
  const dir = path.dirname(tokenPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(tokenPath, JSON.stringify(tokens, null, 2), "utf8");
}

function loadTokens(tokenPath) {
  if (!fs.existsSync(tokenPath)) return null;
  return JSON.parse(fs.readFileSync(tokenPath, "utf8"));
}

function encodeBase64Url(str) {
  return Buffer.from(str, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function decodeBase64Url(data) {
  if (!data) return "";
  const normalized = data.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(normalized, "base64").toString("utf8");
}

function extractBodiesFromPayload(payload) {
  let html = "";
  let text = "";

  function walk(part) {
    if (!part) return;
    if (part.mimeType === "text/html" && part.body?.data) {
      html += decodeBase64Url(part.body.data);
    } else if (part.mimeType === "text/plain" && part.body?.data) {
      text += decodeBase64Url(part.body.data);
    }
    for (const child of part.parts ?? []) {
      walk(child);
    }
  }

  walk(payload);
  return { html, text };
}

async function fetchEmailsByQuery(oauth2Client, { query, maxResults = 20 }) {
  const gmail = google.gmail({ version: "v1", auth: oauth2Client });
  const listRes = await gmail.users.messages.list({
    userId: "me",
    q: query,
    maxResults,
  });

  const messages = listRes.data.messages ?? [];
  const results = [];

  for (const item of messages) {
    const msgRes = await gmail.users.messages.get({
      userId: "me",
      id: item.id,
      format: "full",
    });

    const headers = msgRes.data.payload?.headers ?? [];
    const headerMap = Object.fromEntries(
      headers.map((h) => [h.name.toLowerCase(), h.value])
    );
    const { html, text } = extractBodiesFromPayload(msgRes.data.payload);

    results.push({
      messageId: item.id,
      threadId: msgRes.data.threadId,
      from: headerMap.from ?? "",
      subject: headerMap.subject ?? "",
      receivedAt: headerMap.date ? new Date(headerMap.date) : new Date(),
      snippet: msgRes.data.snippet ?? "",
      html,
      text,
    });
  }

  return results;
}

/**
 * Finds or creates a single Google Drive folder by name (optionally inside parentId).
 */
async function ensureDriveFolder(drive, folderName, parentId = null) {
  const escaped = folderName.replace(/'/g, "\\'");
  const parentClause = parentId ? ` and '${parentId}' in parents` : "";
  const query = `name = '${escaped}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false${parentClause}`;

  const searchRes = await drive.files.list({
    q: query,
    fields: "files(id, name)",
    spaces: "drive",
  });

  if (searchRes.data.files?.[0]?.id) {
    return searchRes.data.files[0].id;
  }

  const requestBody = {
    name: folderName,
    mimeType: "application/vnd.google-apps.folder",
  };
  if (parentId) requestBody.parents = [parentId];

  const created = await drive.files.create({
    requestBody,
    fields: "id",
  });
  return created.data.id;
}

/**
 * Creates a least-privilege Google OAuth2 wrapper for Gmail, Drive, and Calendar.
 */
export function createGoogleService({
  clientId,
  clientSecret,
  redirectUri,
  tokenPath = null,
  refreshToken = null,
  scopes,
  logger = null,
}) {
  if (!clientId || !clientSecret) {
    throw new Error("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required.");
  }

  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
  if (refreshToken) {
    oauth2Client.setCredentials({ refresh_token: refreshToken });
  } else if (tokenPath) {
    const existingTokens = loadTokens(tokenPath);
    if (existingTokens) {
      oauth2Client.setCredentials(existingTokens);
    }
    oauth2Client.on("tokens", (newTokens) => {
      const current = loadTokens(tokenPath) ?? {};
      const merged = { ...current, ...newTokens };
      saveTokens(tokenPath, merged);
      logger?.info("Persisted refreshed Google OAuth tokens");
    });
  }

  return {
    oauth2Client,

    hasTokens() {
      return Boolean(loadTokens(tokenPath)?.refresh_token || loadTokens(tokenPath)?.access_token);
    },

    getAuthUrl() {
      return oauth2Client.generateAuthUrl({
        access_type: "offline",
        prompt: "consent",
        scope: scopes,
      });
    },

    async exchangeCode(code) {
      const { tokens } = await oauth2Client.getToken(code);
      oauth2Client.setCredentials(tokens);
      saveTokens(tokenPath, tokens);
      return tokens;
    },

    /**
     * Reads 1 Gmail message header summary (subject + sender + id) to verify Gmail API access.
     */
    async readLatestGmailMessage() {
      const gmail = google.gmail({ version: "v1", auth: oauth2Client });
      const listRes = await gmail.users.messages.list({
        userId: "me",
        maxResults: 1,
      });

      const messages = listRes.data.messages ?? [];
      if (messages.length === 0) {
        return null;
      }

      const msgId = messages[0].id;
      const msgRes = await gmail.users.messages.get({
        userId: "me",
        id: msgId,
        format: "metadata",
        metadataHeaders: ["Subject", "From", "Date"],
      });

      const headers = msgRes.data.payload?.headers ?? [];
      const headerMap = Object.fromEntries(headers.map((h) => [h.name, h.value]));

      return {
        id: msgId,
        threadId: msgRes.data.threadId,
        subject: headerMap.Subject ?? "(no subject)",
        from: headerMap.From ?? "(unknown)",
        date: headerMap.Date ?? null,
      };
    },

    /**
     * Fetches recent LinkedIn, Indeed, and Naukri job-alert emails from Gmail.
     */
    async fetchJobAlertEmails({
      maxResults = 20,
      query = "from:(jobalerts-noreply@linkedin.com OR jobs-noreply@linkedin.com OR indeed.com OR naukri.com) newer_than:7d",
    } = {}) {
      return fetchEmailsByQuery(oauth2Client, { query, maxResults });
    },

    /**
     * Fetches recent inbox emails (excluding job-alert digests) for Agent 7 monitoring.
     */
    async fetchRecentInboxEmails({
      maxResults = 25,
      query = "in:inbox -from:(jobalerts-noreply@linkedin.com OR jobs-noreply@linkedin.com OR alert@indeed.com) newer_than:7d",
    } = {}) {
      return fetchEmailsByQuery(oauth2Client, { query, maxResults });
    },

    /**
     * Finds or creates a Drive folder (under drive.file scope) and uploads a test file.
     */
    async uploadTestFileToDrive({
      folderName = "Job Applications",
      fileName = "m0_connectivity_check.txt",
      content = "Milestone 0 Google Drive connectivity verified.",
    } = {}) {
      const drive = google.drive({ version: "v3", auth: oauth2Client });
      const folderId = await ensureDriveFolder(drive, folderName);

      const fileRes = await drive.files.create({
        requestBody: {
          name: fileName,
          parents: [folderId],
        },
        media: {
          mimeType: "text/plain",
          body: Readable.from([content]),
        },
        fields: "id, name, webViewLink",
      });

      return fileRes.data;
    },

    /**
     * Uploads a tailored resume PDF to Drive under <rootFolderName>/<company>/<position>/.
     */
    async uploadResumePdf({
      rootFolderName = "Job Applications",
      company,
      position,
      filePath,
      fileName = null,
    }) {
      const drive = google.drive({ version: "v3", auth: oauth2Client });
      const rootId = await ensureDriveFolder(drive, rootFolderName);
      const companyId = await ensureDriveFolder(drive, company, rootId);
      const positionId = await ensureDriveFolder(drive, position, companyId);

      const targetName = fileName ?? path.basename(filePath);
      const fileRes = await drive.files.create({
        requestBody: {
          name: targetName,
          parents: [positionId],
        },
        media: {
          mimeType: "application/pdf",
          body: fs.createReadStream(filePath),
        },
        fields: "id, name, webViewLink",
      });

      return fileRes.data;
    },

    /**
     * Queries Google Calendar free/busy intervals for the primary calendar.
     */
    async getCalendarBusySlots({ timeMin, timeMax, timeZone = "UTC" }) {
      const calendar = google.calendar({ version: "v3", auth: oauth2Client });
      const res = await calendar.freebusy.query({
        requestBody: {
          timeMin: new Date(timeMin).toISOString(),
          timeMax: new Date(timeMax).toISOString(),
          timeZone,
          items: [{ id: "primary" }],
        },
      });
      return res.data.calendars?.primary?.busy ?? [];
    },

    /**
     * Creates a Gmail Draft ONLY (never sends email). Attaches to threadId when provided.
     */
    async createGmailDraft({ to, subject, body, threadId = null }) {
      const gmail = google.gmail({ version: "v1", auth: oauth2Client });
      const encodedSubject = `=?utf-8?B?${Buffer.from(subject, "utf8").toString("base64")}?=`;
      const mimeParts = [
        ...(to && to !== "me" ? [`To: ${to}`] : []),
        `Subject: ${encodedSubject}`,
        "Content-Type: text/plain; charset=utf-8",
        "MIME-Version: 1.0",
        "",
        body,
      ];

      const raw = encodeBase64Url(mimeParts.join("\r\n"));
      const message = threadId ? { raw, threadId } : { raw };

      const res = await gmail.users.drafts.create({
        userId: "me",
        requestBody: { message },
      });

      return {
        draftId: res.data.id,
        messageId: res.data.message?.id ?? null,
        threadId: res.data.message?.threadId ?? threadId,
      };
    },

    /**
     * Sends a Gmail Draft ONLY after explicit owner approval is verified.
     * Hard guardrail: refuses to send unless `approved === true` and `approvalEventId` is present.
     */
    async sendApprovedGmailDraft({ draftId, approved = false, approvalEventId = null }) {
      if (approved !== true || !approvalEventId) {
        throw new Error(
          "Blocked: Gmail draft cannot be sent without explicit owner approval (Rule #4)."
        );
      }
      const gmail = google.gmail({ version: "v1", auth: oauth2Client });
      const res = await gmail.users.drafts.send({
        userId: "me",
        requestBody: { id: draftId },
      });
      return res.data;
    },
  };
}
