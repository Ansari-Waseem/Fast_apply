import { loadConfig } from "../src/config/index.js";

/**
 * Queries Groq's official /models endpoint using GROQ_API_KEY to list
 * every active model ID enabled for your account.
 */
async function main() {
  const config = loadConfig();
  if (!config.env.GROQ_API_KEY) {
    throw new Error("GROQ_API_KEY missing in .env");
  }

  const res = await fetch("https://api.groq.com/openai/v1/models", {
    headers: {
      Authorization: `Bearer ${config.env.GROQ_API_KEY}`,
    },
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Groq /models returned ${res.status}: ${body}`);
  }

  const data = await res.json();
  const models = (data.data ?? []).map((m) => m.id).sort();
  console.log("Available Groq models for your API key:");
  for (const id of models) {
    console.log(" -", id);
  }
}

main().catch((err) => {
  console.error("Failed to list Groq models:", err.message);
  process.exit(1);
});
