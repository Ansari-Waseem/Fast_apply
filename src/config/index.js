import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { ConfigSchema, EnvSchema } from "./schema.js";

export class ConfigValidationError extends Error {
  constructor(message, issues = []) {
    super(message);
    this.name = "ConfigValidationError";
    this.issues = issues;
  }
}

/**
 * Loads and validates config.json and environment variables using Zod.
 * Fails fast on invalid settings before any agent or LLM work runs.
 */
export function loadConfig({
  configPath = path.resolve(process.cwd(), "config.json"),
  envPath = path.resolve(process.cwd(), ".env"),
  envOverride = null,
} = {}) {
  if (!envOverride && fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
  }

  const rawEnv = envOverride ?? process.env;
  const envResult = EnvSchema.safeParse(rawEnv);
  if (!envResult.success) {
    throw new ConfigValidationError(
      `Invalid environment variables: ${envResult.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
      envResult.error.issues
    );
  }

  if (!fs.existsSync(configPath)) {
    throw new ConfigValidationError(`Missing config file at ${configPath}`);
  }

  let parsedJson;
  try {
    parsedJson = JSON.parse(fs.readFileSync(configPath, "utf8"));
  } catch (err) {
    throw new ConfigValidationError(`Failed to parse ${configPath}: ${err.message}`);
  }

  const configResult = ConfigSchema.safeParse(parsedJson);
  if (!configResult.success) {
    throw new ConfigValidationError(
      `Invalid config.json: ${configResult.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
      configResult.error.issues
    );
  }

  return {
    ...configResult.data,
    env: envResult.data,
  };
}
