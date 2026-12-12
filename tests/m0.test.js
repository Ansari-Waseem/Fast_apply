import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { z } from "zod";

import { loadConfig, ConfigValidationError } from "../src/config/index.js";
import { createLogger } from "../src/utils/logger.js";
import { createAuditStore, createInMemoryDb } from "../src/db/audit.js";
import { createLlmClient, LlmOutputError } from "../src/llm/index.js";
import { buildSmokeGraph } from "../src/graphs/smokeGraph.js";
import { parseDecisionCallback } from "../src/services/telegram.js";

describe("M0 Foundation", () => {
  it("loads and validates default config.json cleanly", () => {
    const config = loadConfig({
      configPath: path.resolve(process.cwd(), "config.json"),
      envOverride: { NODE_ENV: "test" },
    });

    assert.equal(config.llm.provider, "groq");
    assert.equal(config.caps.dailyApplications, 10);
    assert.equal(config.matching.matchThreshold, 70);
  });

  it("throws ConfigValidationError on invalid config.json values", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "job-cfg-"));
    const badPath = path.join(tmpDir, "config.json");
    const valid = JSON.parse(fs.readFileSync("config.json", "utf8"));
    valid.matching.borderlineRange = [90, 40]; // invalid: min > max
    fs.writeFileSync(badPath, JSON.stringify(valid), "utf8");

    assert.throws(
      () => loadConfig({ configPath: badPath, envOverride: { NODE_ENV: "test" } }),
      ConfigValidationError
    );

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("redacts secrets and full resume text from Pino logs", () => {
    let logged = "";
    const stream = new Writable({
      write(chunk, _enc, cb) {
        logged += chunk.toString();
        cb();
      },
    });

    const logger = createLogger({ level: "info", destination: stream });
    logger.info(
      {
        GROQ_API_KEY: "gsk_super_secret_key",
        access_token: "ya29.secret",
        resumeText: "Waseem full confidential resume text",
        safeField: "visible-value",
      },
      "test log"
    );

    assert.ok(logged.includes("visible-value"));
    assert.ok(!logged.includes("gsk_super_secret_key"));
    assert.ok(!logged.includes("ya29.secret"));
    assert.ok(!logged.includes("Waseem full confidential resume text"));
    assert.ok(logged.includes("[REDACTED]"));
  });

  it("records runs and append-only audit events", async () => {
    const db = createInMemoryDb();
    const audit = createAuditStore(db);

    const run = await audit.startRun({ agent: "test_agent" });
    assert.equal(run.status, "running");

    await audit.logEvent({
      entityType: "job",
      entityId: "job_1",
      action: "created",
      actor: "test_agent",
    });

    const finished = await audit.finishRun(run.runId, {
      status: "succeeded",
      itemsProcessed: 1,
      llmCallsUsed: 0,
    });
    assert.equal(finished.status, "succeeded");

    const runs = await db.collection("runs").findAll();
    const events = await db.collection("events").findAll();
    assert.equal(runs.length, 1);
    assert.equal(runs[0].status, "succeeded");
    assert.equal(events.length, 1);
    assert.equal(events[0].action, "created");
  });

  it("retries structured LLM output on invalid schema and recovers", async () => {
    const Schema = z.object({ score: z.number().min(0).max(100) });
    const llm = createLlmClient({
      provider: "mock",
      maxRetries: 1,
      responder: ({ callCount }) => {
        if (callCount === 1) return { score: "not-a-number" };
        return { score: 85 };
      },
    });

    const result = await llm.generateStructured(Schema, "Score this job");
    assert.deepEqual(result, { score: 85 });
  });

  it("throws LlmOutputError when retries are exhausted", async () => {
    const Schema = z.object({ score: z.number() });
    const llm = createLlmClient({
      provider: "mock",
      maxRetries: 1,
      responder: () => ({ score: "invalid" }),
    });

    await assert.rejects(
      () => llm.generateStructured(Schema, "Score this job"),
      LlmOutputError
    );
  });

  it("executes LangGraph smoke graph routing cleanly with MockLLM", async () => {
    const llm = createLlmClient({ provider: "mock" });
    const graph = buildSmokeGraph(llm);

    const relevant = await graph.invoke({
      inputText: "Backend AI Engineer - Node.js",
    });
    assert.equal(relevant.status, "queued_for_matching");

    const ignored = await graph.invoke({
      inputText: "Weekly grocery discount newsletter",
    });
    assert.equal(ignored.status, "filtered_out");
  });

  it("parses valid Telegram Approve/Skip callback payloads and rejects invalid ones", () => {
    assert.deepEqual(parseDecisionCallback("decision:approve:job_42"), {
      decision: "approve",
      entityId: "job_42",
    });
    assert.deepEqual(parseDecisionCallback("decision:skip:m0_test_1"), {
      decision: "skip",
      entityId: "m0_test_1",
    });
    assert.equal(parseDecisionCallback("decision:delete:job_42"), null);
    assert.equal(parseDecisionCallback("arbitrary text"), null);
  });
});
