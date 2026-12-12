import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createAuditStore, createInMemoryDb } from "../src/db/audit.js";
import { COLLECTIONS } from "../src/db/client.js";
import { buildAgentSnapshot, createUiServer } from "../src/ui/server.js";

describe("Live Agent Canvas UI", () => {
  it("builds overall KPIs and per-agent statuses from MongoDB state", async () => {
    const db = createInMemoryDb();
    const auditStore = createAuditStore(db);
    const now = new Date();

    await db.collection(COLLECTIONS.JOBS).insertOne({ jobId: "j1", status: "awaiting_approval" });
    await db.collection(COLLECTIONS.APPLICATIONS).insertOne({
      jobId: "j1",
      status: "applied",
      appliedAt: now,
    });
    await auditStore.startRun({ agent: "email_discovery" });
    await auditStore.logEvent({
      entityType: "job",
      entityId: "j1",
      action: "job_extracted",
      actor: "extraction_agent",
      details: { company: "NovaAI Labs", title: "Full Stack AI Engineer" },
    });

    const snapshot = await buildAgentSnapshot({
      db,
      config: { caps: { dailyApplications: 10 }, llm: { dailyCallBudget: 150 } },
      now,
    });

    assert.equal(snapshot.overview.totalJobs, 1);
    assert.equal(snapshot.overview.awaitingApproval, 1);
    assert.equal(snapshot.overview.appliedToday, 1);
    assert.equal(snapshot.agents.length, 12);

    const discovery = snapshot.agents.find((a) => a.id === "email_discovery");
    assert.equal(discovery.status, "running");

    const extraction = snapshot.agents.find((a) => a.id === "extraction");
    assert.equal(extraction.status, "active");
    assert.equal(extraction.latestAction, "job_extracted");
    assert.equal(extraction.latestDetails.company, "NovaAI Labs");
    assert.equal(snapshot.jobsList.length, 1);
    assert.equal(Array.isArray(snapshot.emailsList), true);
    assert.equal(Array.isArray(snapshot.draftsList), true);
    assert.match(snapshot.plainActivity[0].sentence, /Extraction Agent read job details/);
  });

  it("serves canvas.html and /api/state JSON over HTTP", async () => {
    const db = createInMemoryDb();
    let injected = false;
    const ui = await createUiServer({
      db,
      config: { caps: { dailyApplications: 10 }, llm: { dailyCallBudget: 150 } },
      port: 0,
      actions: {
        injectDemoJob: async () => {
          injected = true;
          return { jobId: "demo_1", status: "resume_ready" };
        },
      },
    });

    try {
      const htmlRes = await fetch(`${ui.url}/`);
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.match(html, /Jobs & Resumes/);
      assert.match(html, /Inject Test Job/);

      const apiRes = await fetch(`${ui.url}/api/state`);
      assert.equal(apiRes.status, 200);
      const data = await apiRes.json();
      assert.equal(Array.isArray(data.agents), true);
      assert.equal(data.agents.length, 12);

      const demoRes = await fetch(`${ui.url}/api/demo/inject-job`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      assert.equal(demoRes.status, 200);
      const demoData = await demoRes.json();
      assert.equal(demoData.ok, true);
      assert.equal(injected, true);
    } finally {
      await ui.close();
    }
  });
});
