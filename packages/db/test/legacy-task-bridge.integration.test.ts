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
import {
  createPublicGiveawayDatabase,
  PublicGiveawayRepository,
} from "../src/public-giveaway-repositories.js";
import { durableTasks } from "../src/schema.js";

const connectionString = inject("databaseUrl");
const migrationsFolder = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../drizzle",
);
const pool = new Pool({ connectionString });
const database = createPublicGiveawayDatabase(pool);
const queue = createJobQueue(connectionString, "producer");
const repository = new PublicGiveawayRepository(database, queue);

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

  it("translates every supported legacy payload shape without duplicating receipts", async () => {
    const suffix = randomUUID();
    const connection = await repository.createOrGetMastodonInstanceConnection({
      instanceOrigin: `https://${suffix}.legacy.test`,
      credentialSource: "configured",
      registrationKey: `legacy-${suffix}`,
      redirectUri: "https://giveaway.test/api/auth/mastodon/callback",
      scopeSet: ["read:accounts"],
      registrationVersion: "v1",
    });
    const identity = await repository.upsertAccountIdentity({
      instanceConnectionId: connection.instanceConnectionId,
      mastodonAccountId: `organizer-${suffix}`,
      acct: `organizer-${suffix}`,
    });
    if (identity.kind !== "resolved") throw new Error("test account conflict");

    const notificationId = `legacy-notification-${suffix}`;
    const representativeFeedbackPayload = {
      recipientAccountId: identity.account.accountId,
      replyToStatusId: `feedback-${suffix}`,
      classification: "private_event",
    };
    const eventTaskTypes = [
      "publish_event_notification",
      "close_public_giveaway",
      "check_event_authorization",
      "wait_public_randomness",
      "publish_result_notification",
      "cleanup_event_authorization",
    ] as const;
    const classificationFeedback = [
      "private_event",
      "direct_mention",
      "unsupported_instance",
      "boost_eligibility",
      "editing",
      "cancellation",
      "llm_parsing",
    ] as const;
    const instanceFeedback = [
      "instance_origin_blocked",
      "instance_destination_unsafe",
      "instance_oauth_metadata_incompatible",
      "instance_network_error",
      "instance_response_invalid",
      "instance_denied",
      "instance_identity_mismatch",
    ] as const;
    const taskFixtures = [
      {
        taskType: "process_mention_notification",
        payload: { notificationId },
      },
      {
        taskType: "publish_unsupported_feedback",
        payload: representativeFeedbackPayload,
      },
      {
        taskType: "publish_creation_link",
        payload: { creationLinkId: randomUUID() },
      },
      ...eventTaskTypes.map((taskType) => ({
        taskType,
        payload: { eventId: randomUUID() },
      })),
      {
        taskType: "publish_authorization_renewal",
        payload: { renewalLinkId: randomUUID() },
      },
      {
        taskType: "freeze_favorite_candidates",
        payload: { eventId: randomUUID(), snapshotId: randomUUID() },
      },
      {
        taskType: "finalize_public_giveaway_snapshot",
        payload: { eventId: randomUUID(), snapshotId: randomUUID() },
      },
      ...classificationFeedback.map((classification, index) => ({
        taskType: "publish_unsupported_feedback",
        payload: {
          recipientAccountId: identity.account.accountId,
          replyToStatusId: `classification-${index}-${suffix}`,
          classification,
        },
      })),
      ...instanceFeedback.map((instanceCode, index) => ({
        taskType: "publish_unsupported_feedback",
        payload: {
          recipientAccountId: identity.account.accountId,
          replyToStatusId: `instance-${index}-${suffix}`,
          instanceCode,
        },
      })),
    ] as const;
    const taskIds = taskFixtures.map(() => randomUUID());
    await database.insert(durableTasks).values(
      taskFixtures.map((fixture, index) => ({
        taskId: taskIds[index],
        taskType: fixture.taskType,
        idempotencyKey: `legacy-matrix-${index}-${suffix}`,
        payload: fixture.payload,
        state: "pending" as const,
      })),
    );

    await expect(bridgeLegacyDurableTasks(database, queue)).resolves.toBe(
      taskFixtures.length,
    );
    const stored = await database
      .select()
      .from(durableTasks)
      .where(inArray(durableTasks.taskId, taskIds));
    expect(stored).toHaveLength(taskFixtures.length);
    expect(stored.every((task) => task.migratedJobId !== null)).toBe(true);
  });

  it.each([
    {
      taskType: "process_mention_notification",
      payload: {},
    },
    {
      taskType: "publish_creation_link",
      payload: { creationLinkId: "not-a-uuid" },
    },
    {
      taskType: "publish_unsupported_feedback",
      payload: {
        recipientAccountId: randomUUID(),
        replyToStatusId: "status",
      },
    },
  ] as const)("rejects malformed legacy payload %#", async (fixture) => {
    const taskId = randomUUID();
    await database.insert(durableTasks).values({
      taskId,
      taskType: fixture.taskType,
      idempotencyKey: `legacy-invalid-${taskId}`,
      payload: fixture.payload,
      state: "pending",
    });

    await expect(bridgeLegacyDurableTasks(database, queue)).rejects.toThrow(
      "LEGACY_TASK_TRANSLATION_INVALID",
    );
    await database
      .delete(durableTasks)
      .where(inArray(durableTasks.taskId, [taskId]));
  });
});
