import { MongoClient } from "mongodb";

export const COLLECTIONS = {
  USERS: "users",
  CENTRAL_JOBS: "central_jobs",
  JOBS: "jobs",
  APPLICATIONS: "applications",
  EMAILS: "emails",
  EVENTS: "events",
  RUNS: "runs",
  CHECKPOINTS: "checkpoints",
};

/**
 * Connects to local MongoDB and ensures core indexes exist (idempotent).
 */
export async function connectMongo({ uri, dbName, logger }) {
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 5000,
  });

  await client.connect();
  const db = client.db(dbName);
  await ensureIndexes(db);

  logger?.info({ dbName }, "Connected to MongoDB and verified indexes");

  return {
    client,
    db,
    async close() {
      await client.close();
    },
  };
}

/**
 * Creates unique and query indexes across all core collections.
 */
export async function ensureIndexes(db) {
  await Promise.all([
    db.collection(COLLECTIONS.USERS).createIndex({ userId: 1 }, { unique: true }),
    db.collection(COLLECTIONS.USERS).createIndex({ email: 1 }, { unique: true }),
    db.collection(COLLECTIONS.CENTRAL_JOBS).createIndex({ dedupeKey: 1 }, { unique: true }),
    db.collection(COLLECTIONS.CENTRAL_JOBS).createIndex({ postedAt: -1, source: 1 }),
    db.collection(COLLECTIONS.JOBS).createIndex({ userId: 1, dedupeKey: 1 }, { unique: true }),
    db.collection(COLLECTIONS.JOBS).createIndex({ userId: 1, status: 1, matchScore: -1 }),
    db.collection(COLLECTIONS.APPLICATIONS).createIndex({ userId: 1, jobId: 1 }, { unique: true }),
    db.collection(COLLECTIONS.APPLICATIONS).createIndex({ userId: 1, status: 1, lastEmailAt: 1 }),
    db.collection(COLLECTIONS.EMAILS).createIndex({ userId: 1, messageId: 1 }, { unique: true }),
    db.collection(COLLECTIONS.EVENTS).createIndex({ userId: 1, timestamp: -1 }),
    db.collection(COLLECTIONS.EVENTS).createIndex({ entityType: 1, entityId: 1 }),
    db.collection(COLLECTIONS.RUNS).createIndex({ userId: 1, agent: 1, startedAt: -1 }),
  ]);
}
