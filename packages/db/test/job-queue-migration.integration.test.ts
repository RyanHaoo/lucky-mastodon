import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, inject, it } from "vitest";
import {
  createJobQueue,
  LUCKY_MASTODON_DEAD_LETTER_QUEUE,
  LUCKY_MASTODON_PRIMARY_QUEUE,
  verifyJobQueueRuntime,
} from "../src/job-queue.js";
import { migrateDatabase } from "../src/migrate.js";

const connectionString = inject("databaseUrl");
const migrationsFolder = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../drizzle",
);
const queue = createJobQueue(connectionString, "producer");

afterAll(async () => {
  await queue.stop({ graceful: true });
});

describe("pg-boss migration ownership", () => {
  it("installs/upgrades the schema and declares both queues idempotently", async () => {
    await migrateDatabase({ connectionString, migrationsFolder });
    await migrateDatabase({ connectionString, migrationsFolder });
    await queue.start();

    await expect(queue.isInstalled()).resolves.toBe(true);
    await expect(queue.schemaVersion()).resolves.toEqual(expect.any(Number));
    await expect(
      queue.getQueues([
        LUCKY_MASTODON_PRIMARY_QUEUE,
        LUCKY_MASTODON_DEAD_LETTER_QUEUE,
      ]),
    ).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: LUCKY_MASTODON_PRIMARY_QUEUE,
          notify: true,
        }),
        expect.objectContaining({ name: LUCKY_MASTODON_DEAD_LETTER_QUEUE }),
      ]),
    );
  });

  it("accepts a compatible runtime and reports only content-free metadata", async () => {
    const diagnostic = await verifyJobQueueRuntime(queue);

    expect(diagnostic).toMatchObject({
      compatible: true,
      schemaVersion: expect.any(Number),
      queues: {
        deadLetter: LUCKY_MASTODON_DEAD_LETTER_QUEUE,
        primary: LUCKY_MASTODON_PRIMARY_QUEUE,
      },
    });
    expect(JSON.stringify(diagnostic)).not.toContain(connectionString);
  });

  it("rejects schema drift with a content-safe diagnostic", async () => {
    const indexResult = await queue.getDb().executeSql(
      `SELECT pg_get_indexdef(indexrelid) AS definition
       FROM pg_index
       WHERE indexrelid = 'pgboss.job_common_i5'::regclass`,
    );
    const definition = indexResult.rows[0]?.definition;
    if (typeof definition !== "string") {
      throw new Error("TEST_INDEX_NOT_FOUND");
    }

    await queue.getDb().executeSql("DROP INDEX pgboss.job_common_i5");
    try {
      await expect(verifyJobQueueRuntime(queue)).rejects.toThrow(
        "JOB_QUEUE_SCHEMA_INCOMPATIBLE",
      );
      const drift = await queue.detectSchemaDrift();
      expect(drift.ok).toBe(false);
      expect(JSON.stringify(drift)).not.toContain(connectionString);
    } finally {
      await queue.getDb().executeSql(definition);
    }
  });
});
