import crypto from "node:crypto";
import { COLLECTIONS } from "./client.js";
import { emitTelemetry } from "../ui/telemetry.js";

/**
 * Creates a repository for append-only audit events and agent run records.
 * Accepts either a real MongoDB `db` or a compatible in-memory adapter for unit tests.
 */
export function createAuditStore(db, { userId = "owner" } = {}) {
  return {
    async logEvent({ entityType, entityId = null, action, actor = "system", details = {} }) {
      const event = {
        eventId: crypto.randomUUID(),
        userId,
        timestamp: new Date(),
        entityType,
        entityId,
        action,
        actor,
        details,
      };
      await db.collection(COLLECTIONS.EVENTS).insertOne(event);
      emitTelemetry("event", event);
      return event;
    },

    async startRun({ agent, metadata = {} }) {
      const run = {
        runId: crypto.randomUUID(),
        userId,
        agent,
        status: "running",
        startedAt: new Date(),
        endedAt: null,
        itemsProcessed: 0,
        llmCallsUsed: 0,
        error: null,
        metadata,
      };
      await db.collection(COLLECTIONS.RUNS).insertOne(run);
      emitTelemetry("run_started", run);
      return run;
    },

    async finishRun(runId, { status = "succeeded", itemsProcessed = 0, llmCallsUsed = 0, error = null } = {}) {
      const update = {
        status,
        endedAt: new Date(),
        itemsProcessed,
        llmCallsUsed,
        error: error ? String(error) : null,
      };
      await db.collection(COLLECTIONS.RUNS).updateOne({ runId }, { $set: update });
      const finished = { runId, ...update };
      emitTelemetry("run_finished", finished);
      return finished;
    },
  };
}

/**
 * Lightweight in-memory MongoDB-like collection mock for fast, offline unit tests.
 */
export function createInMemoryDb() {
  const store = new Map();

  function getItems(name) {
    if (!store.has(name)) store.set(name, []);
    return store.get(name);
  }

  function matchesFilter(item, filter = {}) {
    return Object.entries(filter).every(([k, v]) => {
      if (v && typeof v === "object" && !(v instanceof Date) && !Array.isArray(v)) {
        if ("$gte" in v) return item[k] >= v.$gte;
        if ("$in" in v) return v.$in.includes(item[k]);
      }
      return item[k] === v;
    });
  }

  return {
    collection(name) {
      return {
        async insertOne(doc) {
          const items = getItems(name);
          items.push({ ...doc });
          return { acknowledged: true, insertedId: doc.eventId ?? doc.runId ?? items.length };
        },
        async findOne(filter = {}) {
          const items = getItems(name);
          return items.find((item) => matchesFilter(item, filter)) ?? null;
        },
        find(filter = {}) {
          let results = getItems(name).filter((item) => matchesFilter(item, filter));
          const cursor = {
            sort(spec = {}) {
              const entries = Object.entries(spec);
              results = [...results].sort((a, b) => {
                for (const [field, dir] of entries) {
                  if (a[field] === b[field]) continue;
                  if (a[field] == null) return 1;
                  if (b[field] == null) return -1;
                  return (a[field] < b[field] ? -1 : 1) * dir;
                }
                return 0;
              });
              return cursor;
            },
            limit(n) {
              results = results.slice(0, n);
              return cursor;
            },
            async toArray() {
              return [...results];
            },
          };
          return cursor;
        },
        async countDocuments(filter = {}) {
          return getItems(name).filter((item) => matchesFilter(item, filter)).length;
        },
        async updateOne(filter, update) {
          const items = getItems(name);
          const idx = items.findIndex((item) => matchesFilter(item, filter));
          if (idx === -1) return { matchedCount: 0, modifiedCount: 0 };
          if (update.$set) {
            items[idx] = { ...items[idx], ...update.$set };
          }
          return { matchedCount: 1, modifiedCount: 1 };
        },
        async findAll() {
          return [...getItems(name)];
        },
      };
    },
  };
}
