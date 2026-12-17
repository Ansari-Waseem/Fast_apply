import { z } from "zod";

export const ConfigSchema = z.object({
  llm: z.object({
    provider: z.enum(["groq", "mock"]).default("groq"),
    model: z.string().min(1).default("openai/gpt-oss-120b"),
    fastModel: z.string().min(1).default("openai/gpt-oss-20b"),
    dailyCallBudget: z.number().int().positive().default(150),
    temperature: z.number().min(0).max(2).default(0),
  }),
  embeddings: z
    .object({
      provider: z.enum(["local", "mock"]).default("local"),
      model: z.string().min(1).default("Xenova/all-MiniLM-L6-v2"),
    })
    .default({ provider: "local", model: "Xenova/all-MiniLM-L6-v2" }),
  caps: z.object({
    dailyApplications: z.number().int().positive().default(10),
    maxDiscoveryPerRun: z.number().int().positive().default(50),
    maxRetries: z.number().int().min(0).max(5).default(2),
  }),
  matching: z.object({
    matchThreshold: z.number().min(0).max(100).default(70),
    borderlineRange: z
      .tuple([z.number().min(0).max(100), z.number().min(0).max(100)])
      .refine(([min, max]) => min <= max, {
        message: "borderlineRange[0] must be <= borderlineRange[1]",
      })
      .default([55, 75]),
    preferredTitles: z.array(z.string()).default([]),
    preferredLocations: z.array(z.string()).default([]),
    remotePreference: z.enum(["remote", "hybrid", "onsite", "any"]).default("any"),
    recencyDays: z.number().int().positive().default(3),
    blacklistedCompanies: z.array(z.string()).default([]),
  }),
  schedules: z.object({
    discoveryCron: z.string().min(1).default("0 9,18 * * *"),
    gmailPollCron: z.string().min(1).default("*/15 * * * *"),
    dailySummaryCron: z.string().min(1).default("0 21 * * *"),
  }),
  followUp: z.object({
    daysBeforeFollowUp: z.number().int().positive().default(7),
    maxFollowUps: z.number().int().min(0).max(5).default(2),
  }),
  google: z.object({
    scopes: z.array(z.string().url()).min(1),
    driveRootFolderName: z.string().min(1).default("Job Applications"),
  }),
  careerPagesSheetUrl: z.string().url().nullable().optional().default(null),
  maxCareerPagesPerRun: z.number().int().positive().default(15),
  careerPages: z
    .array(
      z.object({
        company: z.string().min(1),
        url: z.string().url(),
        atsType: z.enum(["greenhouse", "lever", "jsonld", "auto"]).default("auto"),
      })
    )
    .default([]),
});

export const EnvSchema = z.object({
  MONGODB_URI: z.string().min(1).default("mongodb://127.0.0.1:27017"),
  MONGODB_DB_NAME: z.string().min(1).default("job_apply_automation"),
  GROQ_API_KEY: z.string().optional().default(""),
  TELEGRAM_BOT_TOKEN: z.string().optional().default(""),
  TELEGRAM_CHAT_ID: z.string().optional().default(""),
  GOOGLE_CLIENT_ID: z.string().optional().default(""),
  GOOGLE_CLIENT_SECRET: z.string().optional().default(""),
  GOOGLE_REDIRECT_URI: z
    .string()
    .url()
    .default("http://127.0.0.1:3847/oauth2callback"),
  GOOGLE_TOKEN_PATH: z.string().min(1).default("./tokens/google_oauth_token.json"),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
});
