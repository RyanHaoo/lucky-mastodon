import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inArray } from "drizzle-orm";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  createJobQueue,
  LUCKY_MASTODON_PRIMARY_QUEUE,
} from "../src/job-queue.js";
import {
  assertLegacyTaskBridgeComplete,
  bridgeLegacyDurableTasks,
  migrateDatabase,
} from "../src/migrate.js";
import { createPublicGiveawayDatabase } from "../src/public-giveaway-repositories.js";
import { durableTasks } from "../src/schema.js";

const connectionString = inject("databaseUrl");
const migrationsFolder = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../drizzle",
);
const pool = new Pool({ connectionString });
const database = createPublicGiveawayDatabase(pool);
const queue = createJobQueue(connectionString, "producer");

beforeAll(async () => {
  await migrateDatabase({ connectionString, migrationsFolder });
  await queue.start();
});

afterAll(async () => {
  await queue.stop({ graceful: true });
  await pool.end();
});

describe("legacy durable-task bridge", () => {
  it("migrates every runnable state once and preserves terminal audit rows", async () => {
    const pendingEventId = randomUUID();
    const retryEventId = randomUUID();
    const claimedEventId = randomUUID();
    const terminalEventId = randomUUID();
    const taskIds = Array.from({ length: 5 }, () => randomUUID());
    await database.insert(durableTasks).values([
      {
        taskId: taskIds[0],
        taskType: "close_public_giveaway",
        idempotencyKey: `legacy-pending-${pendingEventId}`,
        payload: { eventId: pendingEventId },
        runAt: new Date("2030-01-01T00:00:00.000Z"),
        state: "pending",
      },
      {
        taskId: taskIds[1],
        taskType: "publish_event_notification",
        idempotencyKey: `legacy-retry-${retryEventId}`,
        payload: { eventId: retryEventId },
        runAt: new Date("2030-01-02T00:00:00.000Z"),
        state: "retry_pending",
      },
      {
        taskId: taskIds[2],
        taskType: "cleanup_event_authorization",
        idempotencyKey: `legacy-claimed-${claimedEventId}`,
        payload: { eventId: claimedEventId },
        runAt: new Date("2030-01-03T00:00:00.000Z"),
        state: "claimed",
        leaseOwner: "legacy-worker",
      },
      {
        taskId: taskIds[3],
        taskType: "publish_result_notification",
        idempotencyKey: `legacy-succeeded-${terminalEventId}`,
        payload: { eventId: terminalEventId },
        state: "succeeded",
      },
      {
        taskId: taskIds[4],
        taskType: "publish_result_notification",
        idempotencyKey: `legacy-failed-${terminalEventId}`,
        payload: { eventId: terminalEventId },
        state: "failed",
      },
    ]);

    await expect(assertLegacyTaskBridgeComplete(database)).rejects.toThrow(
      "LEGACY_TASK_BRIDGE_INCOMPLETE",
    );
    await expect(bridgeLegacyDurableTasks(database, queue)).resolves.toBe(3);
    await expect(bridgeLegacyDurableTasks(database, queue)).resolves.toBe(0);
    await expect(
      assertLegacyTaskBridgeComplete(database),
    ).resolves.toBeUndefined();

    const stored = await database
      .select()
      .from(durableTasks)
      .where(inArray(durableTasks.taskId, taskIds));
    for (const task of stored.filter((item) =>
      ["pending", "retry_pending", "claimed"].includes(item.state),
    )) {
      expect(task).toMatchObject({
        migratedAt: expect.any(Date),
        migratedJobId: expect.any(String),
      });
    }
    for (const task of stored.filter((item) =>
      ["succeeded", "failed"].includes(item.state),
    )) {
      expect(task.migratedAt).toBeNull();
      expect(task.migratedJobId).toBeNull();
    }

    for (const [taskType, entityId] of [
      ["close_public_giveaway", pendingEventId],
      ["publish_event_notification", retryEventId],
      ["cleanup_event_authorization", claimedEventId],
    ] as const) {
      await expect(
        queue.findJobs(LUCKY_MASTODON_PRIMARY_QUEUE, {
          key: `${taskType}:${entityId}`,
        }),
      ).resolves.toHaveLength(1);
    }
  });

  it("does not enqueue an already-receipted runnable row", async () => {
    const eventId = randomUUID();
    const migratedJobId = randomUUID();
    await database.insert(durableTasks).values({
      taskType: "close_public_giveaway",
      idempotencyKey: `legacy-already-migrated-${eventId}`,
      payload: { eventId },
      state: "pending",
      migratedAt: new Date("2026-07-24T12:00:00.000Z"),
      migratedJobId,
    });

    await expect(bridgeLegacyDurableTasks(database, queue)).resolves.toBe(0);
    await expect(
      queue.findJobs(LUCKY_MASTODON_PRIMARY_QUEUE, {
        key: `close_public_giveaway:${eventId}`,
      }),
    ).resolves.toHaveLength(0);
  });
});
