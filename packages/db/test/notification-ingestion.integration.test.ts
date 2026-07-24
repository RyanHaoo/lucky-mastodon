import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { desc, eq, isNull } from "drizzle-orm";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import {
  createJobQueue,
  LUCKY_MASTODON_PRIMARY_QUEUE,
  type LuckyMastodonJobQueue,
} from "../src/job-queue.js";
import { migrateDatabase } from "../src/migrate.js";
import {
  createPublicGiveawayDatabase,
  PublicGiveawayRepository,
} from "../src/public-giveaway-repositories.js";
import {
  inboundNotifications,
  notificationCheckpoints,
} from "../src/schema.js";

const connectionString = inject("databaseUrl");
const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));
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

async function createConnection() {
  const suffix = randomUUID();
  return repository.createOrGetMastodonInstanceConnection({
    instanceOrigin: `https://${suffix}.notifications.test`,
    credentialSource: "configured",
    registrationKey: `configured-${suffix}`,
    redirectUri: "https://giveaway.test/api/auth/mastodon/callback",
    scopeSet: ["read:accounts", "read:notifications"],
    registrationVersion: "v1",
  });
}

function notification(id: string, origin: string) {
  const account = {
    mastodonAccountId: `account-${id}`,
    canonicalActorUri: `${origin}/users/organizer-${id}`,
    username: `organizer-${id}`,
    acct: `organizer-${id}`,
    displayName: "Organizer",
    url: `${origin}/@organizer-${id}`,
    instanceOrigin: origin,
  };
  return {
    notificationId: id,
    notificationType: "mention",
    account,
    status: {
      mastodonStatusId: `status-${id}`,
      uri: `${origin}/users/organizer-${id}/statuses/1`,
      url: `${origin}/@organizer-${id}/1`,
      visibility: "public",
      contentWarning: "",
      content: `<p>Giveaway ${id}</p>`,
      publishedAt: new Date("2026-07-18T03:55:00.000Z"),
      author: account,
      mentions: [
        {
          mastodonAccountId: "bot-1",
          username: "lucky",
          acct: "lucky",
          url: `${origin}/@lucky`,
          instanceOrigin: origin,
        },
      ],
    },
  };
}

describe("durable notification ingestion", () => {
  it("commits the normalized snapshot, job, and oldest-first cursor progress atomically", async () => {
    const connection = await createConnection();
    const [legacyReceipt] = await database
      .select({ notificationId: inboundNotifications.notificationId })
      .from(inboundNotifications)
      .where(isNull(inboundNotifications.botInstanceConnectionId))
      .orderBy(desc(inboundNotifications.rawReceivedAt))
      .limit(1);
    const initialized = await repository.initializeNotificationCheckpoint({
      botInstanceConnectionId: connection.instanceConnectionId,
      apiBaselineNotificationId: "baseline-1",
      now: new Date("2026-07-18T04:00:00.000Z"),
    });
    expect(initialized.lastCommittedNotificationId).toBe(
      legacyReceipt?.notificationId ?? "baseline-1",
    );

    const first = await repository.ingestNotification({
      botInstanceConnectionId: connection.instanceConnectionId,
      notification: notification("notification-2", connection.instanceOrigin),
      receivedVia: "catchup",
      receivedAt: new Date("2026-07-18T04:01:00.000Z"),
    });
    const second = await repository.ingestNotification({
      botInstanceConnectionId: connection.instanceConnectionId,
      notification: notification("notification-3", connection.instanceOrigin),
      receivedVia: "catchup",
      receivedAt: new Date("2026-07-18T04:02:00.000Z"),
    });

    expect(first.created).toBe(true);
    expect(first.receipt.processingJobId).not.toBeNull();
    expect(second.receipt.processingState).toBe("received");
    await expect(
      repository.findNotificationCheckpoint(connection.instanceConnectionId),
    ).resolves.toMatchObject({
      lastCommittedNotificationId: "notification-3",
    });
    await expect(
      repository.loadInboundNotificationSnapshot(
        first.receipt.inboundNotificationId,
      ),
    ).resolves.toMatchObject({
      notification: {
        notificationId: "notification-2",
        status: {
          mastodonStatusId: "status-notification-2",
          content: "<p>Giveaway notification-2</p>",
          mentions: [{ mastodonAccountId: "bot-1" }],
        },
      },
    });
    const jobs = await queue.findJobs<{
      taskType: string;
      entityId: string;
    }>(LUCKY_MASTODON_PRIMARY_QUEUE);
    expect(jobs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          data: {
            taskType: "process_mention_notification",
            entityId: first.receipt.inboundNotificationId,
          },
        }),
      ]),
    );
  });

  it("deduplicates stream/catch-up overlap without cursor regression or terminal reset", async () => {
    const connection = await createConnection();
    const original = await repository.ingestNotification({
      botInstanceConnectionId: connection.instanceConnectionId,
      notification: notification("overlap-2", connection.instanceOrigin),
      receivedVia: "catchup",
    });
    await repository.ingestNotification({
      botInstanceConnectionId: connection.instanceConnectionId,
      notification: notification("newer-3", connection.instanceOrigin),
      receivedVia: "catchup",
    });
    await repository.completeInboundNotification({
      inboundNotificationId: original.receipt.inboundNotificationId,
      processingState: "accepted",
      now: new Date("2026-07-18T04:05:00.000Z"),
    });

    const duplicate = await repository.ingestNotification({
      botInstanceConnectionId: connection.instanceConnectionId,
      notification: notification("overlap-2", connection.instanceOrigin),
      receivedVia: "stream",
    });

    expect(duplicate.created).toBe(false);
    expect(duplicate.receipt).toMatchObject({
      inboundNotificationId: original.receipt.inboundNotificationId,
      processingState: "accepted",
      receivedVia: "catchup",
    });
    await expect(
      repository.findNotificationCheckpoint(connection.instanceConnectionId),
    ).resolves.toMatchObject({
      lastCommittedNotificationId: "newer-3",
    });
  });

  it("rolls back receipt, checkpoint, and snapshot writes when enqueue fails", async () => {
    const connection = await createConnection();
    const failingQueue = {
      send: vi.fn().mockRejectedValue(new Error("queue unavailable")),
    } as unknown as LuckyMastodonJobQueue;
    const failingRepository = new PublicGiveawayRepository(
      database,
      failingQueue,
    );

    await expect(
      failingRepository.ingestNotification({
        botInstanceConnectionId: connection.instanceConnectionId,
        notification: notification("rollback-1", connection.instanceOrigin),
        receivedVia: "stream",
      }),
    ).rejects.toThrow("queue unavailable");

    await expect(
      database
        .select()
        .from(inboundNotifications)
        .where(eq(inboundNotifications.notificationId, "rollback-1")),
    ).resolves.toHaveLength(0);
    await expect(
      database
        .select()
        .from(notificationCheckpoints)
        .where(
          eq(
            notificationCheckpoints.botInstanceConnectionId,
            connection.instanceConnectionId,
          ),
        ),
    ).resolves.toHaveLength(0);
  });

  it("keeps one durable recovery episode across unlimited probe failures", async () => {
    const connection = await createConnection();
    const first = await repository.recordInstanceRecoveryFailure({
      instanceConnectionId: connection.instanceConnectionId,
      operationFamily: "bot_notifications",
      failureCode: "instance_timeout",
      now: new Date("2026-07-18T04:00:00.000Z"),
      random: () => 0,
    });
    const repeated = await repository.recordInstanceRecoveryFailure({
      instanceConnectionId: connection.instanceConnectionId,
      operationFamily: "bot_notifications",
      failureCode: "instance_server_unavailable",
      now: new Date("2026-07-18T04:00:30.000Z"),
      random: () => 0.5,
    });

    expect(repeated).toMatchObject({
      recoveryId: first.recoveryId,
      firstFailureAt: first.firstFailureAt,
      consecutiveProbeFailures: 2,
      state: "waiting",
    });
    await repository.markInstanceRecoveryRecovered({
      instanceConnectionId: connection.instanceConnectionId,
      operationFamily: "bot_notifications",
      now: new Date("2026-07-18T04:02:00.000Z"),
    });
    const nextEpisode = await repository.recordInstanceRecoveryFailure({
      instanceConnectionId: connection.instanceConnectionId,
      operationFamily: "bot_notifications",
      failureCode: "instance_connection_failed",
      now: new Date("2026-07-18T05:00:00.000Z"),
    });
    expect(nextEpisode.recoveryId).not.toBe(first.recoveryId);
  });
});
