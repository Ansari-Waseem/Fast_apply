import { ChatGroq } from "@langchain/groq";

export class LlmOutputError extends Error {
  constructor(message, cause = null) {
    super(message);
    this.name = "LlmOutputError";
    this.cause = cause;
  }
}

/**
 * Deterministic mock adapter for offline unit tests (Rs 0, zero network).
 * Evaluates responder function or queued mock payloads and validates via Zod.
 */
export function createMockAdapter({ responder = null } = {}) {
  let callCount = 0;

  return {
    provider: "mock",
    getCallCount: () => callCount,
    async generateStructured(schema, prompt, options = {}) {
      callCount += 1;
      const raw =
        typeof responder === "function"
          ? await responder({ schema, prompt, options, callCount })
          : options.mockResponse ?? {};

      const parsed = schema.safeParse(raw);
      if (!parsed.success) {
        throw new LlmOutputError(
          `Mock LLM output failed schema validation: ${parsed.error.message}`,
          parsed.error
        );
      }
      return parsed.data;
    },
  };
}

/**
 * Groq adapter powered by @langchain/groq and LangChain's withStructuredOutput(zodSchema).
 */
export function createGroqAdapter({
  apiKey,
  model = "llama-3.3-70b-versatile",
  temperature = 0,
}) {
  if (!apiKey) {
    throw new Error("GROQ_API_KEY is required when using the groq LLM provider.");
  }

  const chatModel = new ChatGroq({
    apiKey,
    model,
    temperature,
  });

  return {
    provider: "groq",
    model,
    async generateStructured(schema, prompt, options = {}) {
      const targetModel = options.model
        ? new ChatGroq({ apiKey, model: options.model, temperature })
        : chatModel;

      let result;
      try {
        const structured = targetModel.withStructuredOutput(schema);
        result = await structured.invoke(prompt);
      } catch (err) {
        const msg = String(err?.message ?? "");
        const isParseOrToolErr =
          msg.includes("tool_use_failed") ||
          msg.includes("Tool choice is required") ||
          msg.includes("output_parse_failed") ||
          msg.includes("Parsing failed");
        if (!isParseOrToolErr) throw err;

        // Fallback to Groq JSON object mode when reasoning models emit prose or skip tool calling
        const keys = schema?.shape ? Object.keys(schema.shape).join(", ") : "";
        const jsonPrompt = `${prompt}\n\nDo NOT write any reasoning or markdown. Respond ONLY with a raw valid JSON object${keys ? ` containing exact keys: ${keys}` : ""}.`;
        try {
          const jsonStructured = targetModel.withStructuredOutput(schema, {
            method: "jsonMode",
          });
          result = await jsonStructured.invoke(jsonPrompt);
        } catch {
          const rawMsg = await targetModel.invoke(jsonPrompt);
          const text = typeof rawMsg?.content === "string" ? rawMsg.content : JSON.stringify(rawMsg?.content ?? "");
          const match = text.match(/\{[\s\S]*\}/);
          if (!match) throw err;
          result = JSON.parse(match[0]);
        }
      }

      const parsed = schema.safeParse(result);
      if (!parsed.success) {
        throw new LlmOutputError(
          `Groq structured output failed Zod validation: ${parsed.error.message}`,
          parsed.error
        );
      }
      return parsed.data;
    },
  };
}

/**
 * Single gateway for all LLM structured calls across the entire system.
 * Supports swappable providers, bounded retries, and budget tracking.
 */
export function createLlmClient({
  provider = "groq",
  apiKey = "",
  model = "llama-3.3-70b-versatile",
  temperature = 0,
  maxRetries = 2,
  responder = null,
  logger = null,
} = {}) {
  const adapter =
    provider === "mock"
      ? createMockAdapter({ responder })
      : createGroqAdapter({ apiKey, model, temperature });

  return {
    provider: adapter.provider,

    async generateStructured(schema, prompt, options = {}) {
      const retries = options.maxRetries ?? maxRetries;
      let lastError = null;

      for (let attempt = 0; attempt <= retries; attempt += 1) {
        try {
          const data = await adapter.generateStructured(schema, prompt, options);
          logger?.debug(
            { provider: adapter.provider, attempt, promptLength: prompt.length },
            "generateStructured succeeded"
          );
          return data;
        } catch (err) {
          lastError = err;
          logger?.warn(
            { provider: adapter.provider, attempt, error: err.message },
            "generateStructured attempt failed"
          );
        }
      }

      throw new LlmOutputError(
        `generateStructured failed after ${retries + 1} attempts: ${lastError?.message}`,
        lastError
      );
    },
  };
}
