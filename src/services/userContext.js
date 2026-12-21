import { createAuditStore } from "../db/audit.js";
import { createJobsRepository } from "../db/jobs.js";
import { createApplicationsRepository } from "../db/applications.js";
import { createLlmClient } from "../llm/index.js";
import { createGoogleService } from "./google.js";
import { decryptSecret } from "./crypto.js";

/**
 * Builds an isolated per-user runtime context from a `users` document.
 * Keeps all MongoDB repos, Google OAuth, and Groq LLM calls strictly scoped to `userDoc.userId`.
 */
export function buildUserContext({
  userDoc,
  db,
  baseConfig,
  embeddingsClient = null,
  encryptionKey = process.env.ENCRYPTION_KEY,
  logger = null,
}) {
  if (!userDoc?.userId) {
    throw new Error("buildUserContext requires a valid userDoc with userId.");
  }

  const userId = userDoc.userId;
  const enc = userDoc.encryptedTokens ?? {};
  const googleRefreshToken = enc.googleRefreshToken
    ? decryptSecret(enc.googleRefreshToken, encryptionKey)
    : null;
  const groqApiKey = enc.groqApiKey ? decryptSecret(enc.groqApiKey, encryptionKey) : null;

  const auditStore = createAuditStore(db, { userId });
  const jobsRepo = createJobsRepository(db, { userId });
  const applicationsRepo = createApplicationsRepository(db, { jobsRepo, auditStore, userId });

  const prefs = userDoc.preferences ?? {};
  const userConfig = {
    ...baseConfig,
    caps: {
      ...(baseConfig.caps ?? {}),
      dailyApplications: prefs.dailyApplications ?? baseConfig.caps?.dailyApplications ?? 10,
      dailyLlmCalls: prefs.dailyLlmCalls ?? baseConfig.caps?.dailyLlmCalls ?? 30,
    },
    matching: {
      ...(baseConfig.matching ?? {}),
      minScoreThreshold: prefs.minMatchScore ?? baseConfig.matching?.minScoreThreshold ?? 70,
    },
    discovery: {
      ...(baseConfig.discovery ?? {}),
      googleSheetCsvUrl: prefs.googleSheetUrl ?? baseConfig.discovery?.googleSheetCsvUrl ?? null,
    },
  };

  const llmProvider = baseConfig.llm?.provider ?? "groq";
  const effectiveApiKey = groqApiKey || baseConfig.env?.GROQ_API_KEY || null;
  const llmClient =
    llmProvider === "mock" || effectiveApiKey
      ? createLlmClient({
          provider: llmProvider,
          apiKey: effectiveApiKey,
          model: baseConfig.llm?.model,
          temperature: baseConfig.llm?.temperature,
          maxRetries: userConfig.caps?.maxRetries,
          logger,
        })
      : null;

  const googleService =
    googleRefreshToken &&
    baseConfig.env?.GOOGLE_CLIENT_ID &&
    baseConfig.env?.GOOGLE_CLIENT_SECRET
      ? createGoogleService({
          clientId: baseConfig.env.GOOGLE_CLIENT_ID,
          clientSecret: baseConfig.env.GOOGLE_CLIENT_SECRET,
          redirectUri: baseConfig.env.GOOGLE_REDIRECT_URI,
          refreshToken: googleRefreshToken,
          scopes: baseConfig.google?.scopes,
          logger,
        })
      : null;

  return {
    userId,
    email: userDoc.email,
    profile: userDoc.masterProfile ?? null,
    config: userConfig,
    telegramChatId: userDoc.telegramChatId ?? null,
    googleService,
    llmClient,
    embeddingsClient,
    jobsRepo,
    applicationsRepo,
    auditStore,
  };
}
