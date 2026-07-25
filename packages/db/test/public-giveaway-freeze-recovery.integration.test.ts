import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  createJobQueue,
  LUCKY_MASTODON_PRIMARY_QUEUE,
} from "../src/job-queue.js";
import { migrateDatabase } from "../src/migrate.js";
import {
  createPublicGiveawayDatabase,
  PublicGiveawayRepository,
} from "../src/public-giveaway-repositories.js";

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

async function collectingFreeze(initialCursor = "blocks:") {
  const suffix = randomUUID();
  const now = new Date("2030-01-01T01:00:00.000Z");
  const origin = `https://${suffix}.freeze.test`;
  const connection = await repository.createOrGetMastodonInstanceConnection({
    instanceOrigin: origin,
    credentialSource: "configured",
    registrationKey: `configured-${suffix}`,
    redirectUri: "https://giveaway.test/api/auth/mastodon/callback",
    scopeSet: ["read:accounts"],
    registrationVersion: "v1",
  });
  const organizer = await repository.upsertAccountIdentity({
    instanceConnectionId: connection.instanceConnectionId,
    mastodonAccountId: `account-${suffix}`,
    acct: `organizer-${suffix}`,
  });
  if (organizer.kind !== "resolved") throw new Error("account conflict");
  const target = await repository.upsertTargetPostIdentity({
    instanceConnectionId: connection.instanceConnectionId,
    mastodonStatusId: `status-${suffix}`,
    url: `${origin}/@organizer/1`,
    visibility: "public",
    authorAccountId: organizer.account.accountId,
    contentSnapshot: "Giveaway",
  });
  if (target.kind !== "resolved") throw new Error("target conflict");
  const link = await repository.createCreationLink({
    targetPostId: target.targetPost.targetPostId,
    organizerAccountId: organizer.account.accountId,
    instanceConnectionId: connection.instanceConnectionId,
    tokenDigest: `digest-${suffix}`,
    encryptedToken: "encrypted",
    deliveredAt: now,
    validitySecondsApplied: 172_800,
    expiresAt: new Date("2030-01-03T01:00:00.000Z"),
    createdAt: now,
  });
  const created = await repository.createEventWithAuthorization({
    creationLinkId: link.creationLinkId,
    instanceConnectionId: connection.instanceConnectionId,
    publicId: suffix.replaceAll("-", ""),
    deadlineAt: new Date("2030-01-01T02:00:00.000Z"),
    displayTimezone: "Asia/Shanghai",
    winnerCount: 1,
    eligibilityRule: "favorite_only",
    scopeSet: ["read:accounts"],
    encryptedCredential: "encrypted-credential",
    authorizationCheckLeadTimeMs: 60_000,
    closeTaskIdempotencyKey: `close-${suffix}`,
    eventPublicationTaskIdempotencyKey: `event-${suffix}`,
    now,
  });
  const snapshot = await repository.startCandidateFreeze({
    eventId: created.event.eventId,
    drawRuleVersion: "0.2.0",
    initialCursor,
    now: new Date("2030-01-01T02:00:00.000Z"),
  });
  return { event: created.event, snapshot, connection };
}

describe("candidate freeze recovery", () => {
  it("captures one immutable boundary and resumes the same snapshot", async () => {
    const fixture = await collectingFreeze("favorites:opaque-next-page");
    const blockedAt = new Date("2030-01-01T02:05:00.000Z");
    const first = await repository.deferCandidateFreeze({
      eventId: fixture.event.eventId,
      instanceConnectionId: fixture.connection.instanceConnectionId,
      failureCode: "instance_timeout",
      recoveryWindowSeconds: 86_400,
      now: blockedAt,
      random: () => 0,
    });
    expect(first).toMatchObject({
      kind: "deferred",
      freezeRecoveryExpiresAt: new Date("2030-01-02T02:05:00.000Z"),
    });

    await repository.deferCandidateFreeze({
      eventId: fixture.event.eventId,
      instanceConnectionId: fixture.connection.instanceConnectionId,
      failureCode: "instance_rate_limited",
      recoveryWindowSeconds: 3_600,
      now: new Date("2030-01-01T02:10:00.000Z"),
      random: () => 0,
    });
    await expect(
      repository.findEvent(fixture.event.eventId),
    ).resolves.toMatchObject({
      state: "freeze_delayed",
      freezeBlockedAt: blockedAt,
      freezeRecoverySecondsApplied: 86_400,
      freezeRecoveryExpiresAt: new Date("2030-01-02T02:05:00.000Z"),
    });

    await expect(
      repository.resumeCandidateFreeze({
        eventId: fixture.event.eventId,
        now: new Date("2030-01-02T02:04:59.999Z"),
      }),
    ).resolves.toBe("resumed");
    await expect(
      repository.findEvent(fixture.event.eventId),
    ).resolves.toMatchObject({
      state: "freezing",
    });
    await expect(
      repository.findCandidateSnapshot(fixture.event.eventId),
    ).resolves.toMatchObject({
      snapshotId: fixture.snapshot.snapshotId,
      collectionCursor: "favorites:opaque-next-page",
      status: "collecting",
    });
    const completedAt = new Date("2030-01-02T02:05:00.000Z");
    await repository.persistFreezePage({
      snapshotId: fixture.snapshot.snapshotId,
      expectedCursor: "favorites:opaque-next-page",
      nextCursor: "ready",
      blockedAccountIds: [],
      candidateAccountIds: [],
      now: completedAt,
    });
    await repository.completeCandidateSnapshot({
      eventId: fixture.event.eventId,
      snapshotId: fixture.snapshot.snapshotId,
      expectedCursor: "ready",
      candidates: [],
      snapshotDigest: "snapshot-digest",
      completedAt,
    });
    await expect(
      repository.completeCandidateSnapshot({
        eventId: fixture.event.eventId,
        snapshotId: fixture.snapshot.snapshotId,
        expectedCursor: "ready",
        candidates: [],
        snapshotDigest: "changed-digest",
        completedAt: new Date(completedAt.getTime() + 1),
      }),
    ).resolves.toMatchObject({
      snapshotId: fixture.snapshot.snapshotId,
      snapshotDigest: "snapshot-digest",
      collectionCompletedAt: completedAt,
    });
    await expect(
      repository.findEvent(fixture.event.eventId),
    ).resolves.toMatchObject({
      freezeCompletedAt: completedAt,
    });
  });

  it("fails once at the boundary, cleans authorization, and creates no winner", async () => {
    const fixture = await collectingFreeze();
    const blockedAt = new Date("2030-01-01T02:05:00.000Z");
    const deferred = await repository.deferCandidateFreeze({
      eventId: fixture.event.eventId,
      instanceConnectionId: fixture.connection.instanceConnectionId,
      failureCode: "instance_server_unavailable",
      recoveryWindowSeconds: 3_600,
      retryAfterAt: new Date("2030-01-02T03:05:00.000Z"),
      now: blockedAt,
      random: () => 0,
    });
    const expiry = new Date("2030-01-01T03:05:00.000Z");
    if (deferred.kind !== "deferred") {
      throw new Error("expected deferred freeze");
    }
    await expect(
      repository.findInstanceOperationRecovery(deferred.recoveryId),
    ).resolves.toMatchObject({ nextProbeAt: expiry });

    const racing = await Promise.all([
      repository.resumeCandidateFreeze({
        eventId: fixture.event.eventId,
        now: expiry,
      }),
      repository.resumeCandidateFreeze({
        eventId: fixture.event.eventId,
        now: new Date(expiry.getTime() + 1),
      }),
    ]);
    expect(racing.sort()).toEqual(["expired", "no_op"]);
    await expect(
      repository.findEvent(fixture.event.eventId),
    ).resolves.toMatchObject({
      state: "failed",
      failureCode: "freeze_instance_unavailable",
    });
    await expect(
      repository.findCandidateSnapshot(fixture.event.eventId),
    ).resolves.toMatchObject({
      status: "failed",
      failureCode: "freeze_instance_unavailable",
      candidateCount: null,
      snapshotDigest: null,
    });
    await expect(
      repository.findWinnerResult(fixture.event.eventId),
    ).resolves.toBeNull();
    await expect(
      repository.findEventAuthorization(fixture.event.eventId),
    ).resolves.toMatchObject({ credentialState: "cleanup_pending" });

    const jobs = await queue.findJobs<{ taskType: string; entityId: string }>(
      LUCKY_MASTODON_PRIMARY_QUEUE,
    );
    const eventJobs = jobs.filter(
      (job) => job.data.entityId === fixture.event.eventId,
    );
    expect(
      eventJobs.filter(
        (job) => job.data.taskType === "publish_failure_feedback",
      ),
    ).toHaveLength(1);
    expect(
      eventJobs.filter(
        (job) => job.data.taskType === "cleanup_event_authorization",
      ),
    ).toHaveLength(1);
  });
});
