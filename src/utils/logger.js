import pino from "pino";

const REDACT_PATHS = [
  "GROQ_API_KEY",
  "TELEGRAM_BOT_TOKEN",
  "GOOGLE_CLIENT_SECRET",
  "access_token",
  "refresh_token",
  "token",
  "authorization",
  "headers.authorization",
  "*.apiKey",
  "*.token",
  "*.access_token",
  "*.refresh_token",
  "*.resumeText",
  "*.rawResume",
  "resumeText",
  "rawResume",
];

/**
 * Creates a structured Pino logger with automatic secret and resume-text redaction (Rule #9).
 */
export function createLogger({ level = "info", pretty = false, destination = undefined } = {}) {
  const options = {
    level,
    redact: {
      paths: REDACT_PATHS,
      censor: "[REDACTED]",
    },
    base: { service: "job-apply-automation" },
  };

  if (pretty) {
    options.transport = {
      target: "pino-pretty",
      options: { colorize: true, translateTime: "SYS:standard" },
    };
  }

  return destination ? pino(options, destination) : pino(options);
}
