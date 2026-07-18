import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { eq, sql } from "drizzle-orm";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { migrateDatabase } from "../src/migrate.js";
import { loadPublicGiveawayTimeline } from "../src/public-giveaway-read-model.js";
import {
  createPublicGiveawayDatabase,
  PublicGiveawayRepository,
} from "../src/public-giveaway-repositories.js";
import {
  candidateSnapshots,
  candidates,
  durableTasks,
  eventAuthorizations,
  publicGiveaways,
  randomnessRecords,
  targetPosts,
  winnerResults,
  winners,
} from "../src/schema.js";

const connectionString = inject("databaseUrl");
const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));
const pool = new Pool({ connectionString });
const database = createPublicGiveawayDatabase(pool);
const repository = new PublicGiveawayRepository(database);

beforeAll(async () => {
  await migrateDatabase({ connectionString, migrationsFolder });
});

afterAll(async () => {
  await pool.end();
});

async function createOrganizerAndPost(suffix = randomUUID()) {
  const account = await repository.upsertAccount({
    instanceOrigin: "https://social.test",
    mastodonAccountId: `account-${suffix}`,
    acct: `organizer-${suffix}@social.test`,
    url: `https://social.test/@organizer-${suffix}`,
  });
  const targetPost = await repository.upsertTargetPost({
    instanceOrigin: "https://social.test",
    mastodonStatusId: `status-${suffix}`,
    url: `https://social.test/@organizer/${suffix}`,
    visibility: "public",
    authorAccountId: account.accountId,
    contentSnapshot: "Giveaway post",
  });
  return { account, targetPost };
}

async function createEvent(suffix = randomUUID()) {
  const { account, targetPost } = await createOrganizerAndPost(suffix);
  const now = new Date("2030-01-01T00:00:00.000Z");
  const deadlineAt = new Date("2030-01-01T01:00:00.000Z");
  const link = await repository.createCreationLink({
    targetPostId: targetPost.targetPostId,
    organizerAccountId: account.accountId,
    tokenDigest: `digest-${suffix}`,
    encryptedToken: "v1.encrypted-link-token",
    expiresAt: new Date("2030-01-02T00:00:00.000Z"),
  });

  const event = await repository.createEventWithAuthorization({
    creationLinkId: link.creationLinkId,
    publicId: `public-${suffix}`,
    deadlineAt,
    displayTimezone: "Asia/Shanghai",
    winnerCount: 1,
    scopeSet: ["read:accounts", "read:statuses", "read:favourites"],
    encryptedCredential: "v1.encrypted",
    closeTaskIdempotencyKey: `close-${suffix}`,
    eventPublicationTaskIdempotencyKey: `event-publication-${suffix}`,
    now,
  });
  return { account, targetPost, link, event, now, deadlineAt };
}

describe("public giveaway product migration", () => {
  it("uses the baseline and additive persistence migrations", async () => {
    await expect(
      migrateDatabase({ connectionString, migrationsFolder }),
    ).resolves.toBe(2);

    const result = await pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'
       ORDER BY table_name`,
    );

    expect(result.rows.map((row) => row.table_name)).toEqual(
      expect.arrayContaining([
        "accounts",
        "bot_publications",
        "candidate_snapshots",
        "candidates",
        "creation_links",
        "durable_tasks",
        "event_authorizations",
        "inbound_notifications",
        "public_giveaways",
        "randomness_records",
        "target_posts",
        "web_sessions",
        "winner_results",
        "winners",
      ]),
    );
  });
});

describe("event creation transaction", () => {
  it("stores authorization only alongside the unique created event", async () => {
    const suffix = randomUUID();
    const { account, targetPost } = await createOrganizerAndPost(suffix);
    const link = await repository.createCreationLink({
      targetPostId: targetPost.targetPostId,
      organizerAccountId: account.accountId,
      tokenDigest: `digest-${suffix}`,
      encryptedToken: "v1.encrypted-link-token",
      expiresAt: new Date("2030-01-02T00:00:00.000Z"),
    });

    expect(
      await database.select().from(eventAuthorizations),
    ).not.toContainEqual(
      expect.objectContaining({ organizerAccountId: account.accountId }),
    );

    const event = await repository.createEventWithAuthorization({
      creationLinkId: link.creationLinkId,
      publicId: `public-${suffix}`,
      deadlineAt: new Date("2030-01-01T01:00:00.000Z"),
      displayTimezone: "Asia/Shanghai",
      winnerCount: 2,
      scopeSet: ["read:accounts", "read:statuses", "read:favourites"],
      encryptedCredential: "v1.encrypted",
      closeTaskIdempotencyKey: `close-${suffix}`,
      eventPublicationTaskIdempotencyKey: `event-publication-${suffix}`,
      now: new Date("2030-01-01T00:00:00.000Z"),
    });

    const authorizations = await database
      .select()
      .from(eventAuthorizations)
      .where(eq(eventAuthorizations.eventId, event.eventId));
    expect(authorizations).toHaveLength(1);
    expect(authorizations[0]?.encryptedCredential).toBe("v1.encrypted");

    await expect(
      repository.createEventWithAuthorization({
        creationLinkId: link.creationLinkId,
        publicId: `duplicate-${suffix}`,
        deadlineAt: new Date("2030-01-01T01:00:00.000Z"),
        displayTimezone: "Asia/Shanghai",
        winnerCount: 2,
        scopeSet: ["read:accounts"],
        encryptedCredential: "must-not-persist",
        closeTaskIdempotencyKey: `duplicate-close-${suffix}`,
        eventPublicationTaskIdempotencyKey: `duplicate-event-publication-${suffix}`,
        now: new Date("2030-01-01T00:05:00.000Z"),
      }),
    ).rejects.toThrow("CREATION_LINK_INVALID");

    const events = await database
      .select()
      .from(publicGiveaways)
      .where(eq(publicGiveaways.targetPostId, targetPost.targetPostId));
    expect(events).toHaveLength(1);
  });

  it("keeps ingestion conflicts idempotent and returns null for missing records", async () => {
    const suffix = randomUUID();
    const { account, targetPost } = await createOrganizerAndPost(suffix);
    const lastSeenAt = new Date("2030-01-01T00:10:00.000Z");

    const updatedAccount = await repository.upsertAccount({
      instanceOrigin: account.instanceOrigin,
      mastodonAccountId: account.mastodonAccountId,
      acct: `updated-${suffix}@social.test`,
      url: `https://social.test/@updated-${suffix}`,
      lastSeenAt,
    });
    expect(updatedAccount).toMatchObject({
      accountId: account.accountId,
      acct: `updated-${suffix}@social.test`,
      lastSeenAt,
    });
    await expect(repository.findAccount(account.accountId)).resolves.toEqual(
      updatedAccount,
    );
    await expect(repository.findAccount(randomUUID())).resolves.toBeNull();

    const updatedTargetPost = await repository.upsertTargetPost({
      instanceOrigin: targetPost.instanceOrigin,
      mastodonStatusId: targetPost.mastodonStatusId,
      url: `https://social.test/@updated/${suffix}`,
      visibility: "unlisted",
      authorAccountId: account.accountId,
      contentSnapshot: "Updated giveaway post",
    });
    expect(updatedTargetPost).toMatchObject({
      targetPostId: targetPost.targetPostId,
      contentSnapshot: "Updated giveaway post",
      visibility: "unlisted",
    });
    await expect(
      repository.findTargetPost(targetPost.targetPostId),
    ).resolves.toEqual(updatedTargetPost);
    await expect(repository.findTargetPost(randomUUID())).resolves.toBeNull();

    const notification = await repository.recordInboundNotification({
      notificationId: `notification-${suffix}`,
      notificationType: "mention",
      targetPostId: targetPost.targetPostId,
      processingState: "accepted",
    });
    const duplicateNotification = await repository.recordInboundNotification({
      notificationId: notification.notificationId,
      notificationType: "mention",
      targetPostId: targetPost.targetPostId,
      processingState: "ignored",
      reasonCode: "must_not_replace",
    });
    expect(duplicateNotification).toEqual(notification);

    const link = await repository.createCreationLink({
      targetPostId: targetPost.targetPostId,
      organizerAccountId: account.accountId,
      tokenDigest: `link-${suffix}`,
      encryptedToken: "v1.first",
      expiresAt: new Date("2030-01-02T00:00:00.000Z"),
    });
    const duplicateLink = await repository.createCreationLink({
      targetPostId: targetPost.targetPostId,
      organizerAccountId: account.accountId,
      tokenDigest: `duplicate-link-${suffix}`,
      encryptedToken: "v1.must-not-replace",
      expiresAt: new Date("2030-01-03T00:00:00.000Z"),
    });
    expect(duplicateLink).toEqual(link);
    await expect(
      repository.findValidCreationLink(
        link.tokenDigest,
        new Date("2030-01-01T23:59:59.000Z"),
      ),
    ).resolves.toEqual(link);
    await expect(
      repository.findValidCreationLink(
        link.tokenDigest,
        new Date("2030-01-02T00:00:00.000Z"),
      ),
    ).resolves.toBeNull();
    await expect(
      repository.findCreationLink(link.creationLinkId),
    ).resolves.toEqual(link);
    await expect(repository.findCreationLink(randomUUID())).resolves.toBeNull();

    const session = await repository.createWebSession({
      sessionDigest: `session-${suffix}`,
      organizerAccountId: account.accountId,
      expiresAt: new Date("2030-01-02T00:00:00.000Z"),
    });
    await expect(
      repository.findWebSession(
        session.sessionDigest,
        new Date("2030-01-01T23:59:59.000Z"),
      ),
    ).resolves.toEqual(session);
    await expect(
      repository.findWebSession(
        session.sessionDigest,
        new Date("2030-01-02T00:00:00.000Z"),
      ),
    ).resolves.toBeNull();
    await expect(
      repository.findWebSession(`missing-${suffix}`, new Date("2030-01-01")),
    ).resolves.toBeNull();
  });
});

describe("publication persistence", () => {
  it("stores the canonical Mastodon status URL with a successful publication", async () => {
    const suffix = randomUUID();
    const { event, targetPost } = await createEvent(suffix);
    const publication = await repository.createPublication({
      eventId: event.eventId,
      kind: "event_notification",
      visibility: "public",
      replyToStatusId: targetPost.mastodonStatusId,
      messageKey: "PublicGiveaway.eventNotification",
      idempotencyKey: `publication-${suffix}`,
    });

    const published = await repository.markPublicationPublished({
      publicationId: publication.publicationId,
      mastodonStatusId: `published-${suffix}`,
      mastodonStatusUrl: `https://social.test/@lucky/published-${suffix}`,
    });

    expect(published).toMatchObject({
      mastodonStatusId: `published-${suffix}`,
      mastodonStatusUrl: `https://social.test/@lucky/published-${suffix}`,
      state: "published",
    });
    await expect(
      repository.findPublication(publication.publicationId),
    ).resolves.toMatchObject({
      mastodonStatusUrl: `https://social.test/@lucky/published-${suffix}`,
    });
  });

  it("deduplicates publications and reports failed or missing updates", async () => {
    const suffix = randomUUID();
    const { event, targetPost } = await createEvent(suffix);
    const publication = await repository.createPublication({
      eventId: event.eventId,
      kind: "result_notification",
      visibility: "public",
      replyToStatusId: targetPost.mastodonStatusId,
      messageKey: "PublicGiveaway.resultSelectedWinners",
      idempotencyKey: `result-publication-${suffix}`,
    });
    const duplicate = await repository.createPublication({
      eventId: event.eventId,
      kind: "result_notification",
      visibility: "unlisted",
      messageKey: "must-not-replace",
      idempotencyKey: publication.idempotencyKey,
    });
    expect(duplicate).toEqual(publication);

    const failedAt = new Date("2030-01-01T00:30:00.000Z");
    await expect(
      repository.markPublicationFailed({
        publicationId: publication.publicationId,
        errorCode: "mastodon_unavailable",
        now: failedAt,
      }),
    ).resolves.toMatchObject({
      state: "failed",
      lastErrorCode: "mastodon_unavailable",
      attemptCount: 1,
      updatedAt: failedAt,
    });
    await expect(repository.findPublication(randomUUID())).resolves.toBeNull();
    await expect(
      repository.markPublicationPublished({
        publicationId: randomUUID(),
        mastodonStatusId: "missing",
        mastodonStatusUrl: null,
      }),
    ).resolves.toBeNull();
    await expect(
      repository.markPublicationFailed({
        publicationId: randomUUID(),
        errorCode: "missing",
      }),
    ).resolves.toBeNull();
  });
});

describe("durable task leases", () => {
  it("deduplicates logical tasks and reclaims an expired lease", async () => {
    const suffix = randomUUID();
    const runAt = new Date("2020-01-01T00:00:00.000Z");
    const first = await repository.enqueueTask({
      taskType: "probe",
      idempotencyKey: `probe-${suffix}`,
      payload: { suffix },
      runAt,
    });
    const duplicate = await repository.enqueueTask({
      taskType: "probe",
      idempotencyKey: `probe-${suffix}`,
      payload: { ignored: true },
      runAt,
    });
    expect(duplicate.taskId).toBe(first.taskId);

    const claimed = await repository.claimNextTask({
      leaseOwner: "worker-a",
      now: runAt,
      leaseExpiresAt: new Date("2020-01-01T00:01:00.000Z"),
    });
    expect(claimed).toMatchObject({
      taskId: first.taskId,
      leaseOwner: "worker-a",
      attemptCount: 1,
    });

    await expect(
      repository.claimNextTask({
        leaseOwner: "worker-b",
        now: new Date("2020-01-01T00:00:30.000Z"),
        leaseExpiresAt: new Date("2020-01-01T00:02:00.000Z"),
      }),
    ).resolves.toBeNull();

    const reclaimed = await repository.claimNextTask({
      leaseOwner: "worker-b",
      now: new Date("2020-01-01T00:01:01.000Z"),
      leaseExpiresAt: new Date("2020-01-01T00:02:01.000Z"),
    });
    expect(reclaimed).toMatchObject({
      taskId: first.taskId,
      leaseOwner: "worker-b",
      attemptCount: 2,
    });
  });

  it("persists successful and failed terminal task states", async () => {
    const suffix = randomUUID();
    const succeeded = await repository.enqueueTask({
      taskType: "terminal-probe",
      idempotencyKey: `succeeded-${suffix}`,
      payload: { outcome: "succeeded" },
      state: "claimed",
      leaseOwner: "worker-a",
      leaseExpiresAt: new Date("2030-01-01T00:01:00.000Z"),
      runAt: new Date("2030-01-01T00:00:00.000Z"),
    });
    const succeededAt = new Date("2030-01-01T00:00:30.000Z");
    await repository.succeedTask(succeeded.taskId, succeededAt);

    const failed = await repository.enqueueTask({
      taskType: "terminal-probe",
      idempotencyKey: `failed-${suffix}`,
      payload: { outcome: "failed" },
      state: "claimed",
      leaseOwner: "worker-b",
      leaseExpiresAt: new Date("2030-01-01T00:02:00.000Z"),
      runAt: new Date("2030-01-01T00:00:00.000Z"),
    });
    const failedAt = new Date("2030-01-01T00:01:30.000Z");
    await repository.failTask(
      failed.taskId,
      "external_service_failed",
      failedAt,
    );

    await expect(
      database
        .select()
        .from(durableTasks)
        .where(eq(durableTasks.taskId, succeeded.taskId)),
    ).resolves.toEqual([
      expect.objectContaining({
        state: "succeeded",
        leaseOwner: null,
        leaseExpiresAt: null,
        updatedAt: succeededAt,
      }),
    ]);
    await expect(
      database
        .select()
        .from(durableTasks)
        .where(eq(durableTasks.taskId, failed.taskId)),
    ).resolves.toEqual([
      expect.objectContaining({
        state: "failed",
        lastErrorCode: "external_service_failed",
        leaseOwner: null,
        leaseExpiresAt: null,
        updatedAt: failedAt,
      }),
    ]);
  });
});

describe("draw persistence", () => {
  it("guards freeze state and makes snapshot failure idempotent", async () => {
    const first = await createEvent(randomUUID());
    await expect(repository.findEvent(first.event.eventId)).resolves.toEqual(
      first.event,
    );
    await expect(repository.findEvent(randomUUID())).resolves.toBeNull();
    await expect(
      repository.findEventAuthorization(first.event.eventId),
    ).resolves.toMatchObject({ eventId: first.event.eventId, revokedAt: null });
    await expect(
      repository.findEventAuthorization(randomUUID()),
    ).resolves.toBeNull();
    await expect(
      repository.findCandidateSnapshot(first.event.eventId),
    ).resolves.toBeNull();

    const startedAt = new Date("2030-01-01T01:00:01.000Z");
    const snapshot = await repository.startCandidateFreeze({
      eventId: first.event.eventId,
      drawRuleVersion: "0.1.0",
      initialCursor: "ready",
      now: startedAt,
    });
    const duplicateSnapshot = await repository.startCandidateFreeze({
      eventId: first.event.eventId,
      drawRuleVersion: "must-not-replace",
      initialCursor: "must-not-replace",
      now: new Date(startedAt.getTime() + 1_000),
    });
    expect(duplicateSnapshot).toEqual(snapshot);

    await expect(
      repository.completeCandidateSnapshot({
        eventId: first.event.eventId,
        snapshotId: snapshot.snapshotId,
        expectedCursor: "wrong-cursor",
        candidates: [],
        snapshotDigest: "not-ready",
        completedAt: startedAt,
      }),
    ).rejects.toThrow("CANDIDATE_SNAPSHOT_NOT_READY");
    await expect(
      repository.completeCandidateSnapshot({
        eventId: first.event.eventId,
        snapshotId: randomUUID(),
        expectedCursor: "ready",
        candidates: [],
        snapshotDigest: "missing",
        completedAt: startedAt,
      }),
    ).rejects.toThrow("CANDIDATE_SNAPSHOT_NOT_FOUND");
    await expect(
      repository.completeCandidateSnapshot({
        eventId: first.event.eventId,
        snapshotId: snapshot.snapshotId,
        expectedCursor: "ready",
        candidates: [],
        snapshotDigest: "empty-snapshot",
        completedAt: startedAt,
      }),
    ).resolves.toMatchObject({ candidateCount: 0, status: "complete" });
    await expect(repository.addCandidates([])).resolves.toBe(0);

    const second = await createEvent(randomUUID());
    const secondSnapshot = await repository.startCandidateFreeze({
      eventId: second.event.eventId,
      drawRuleVersion: "0.1.0",
      initialCursor: "favorites:",
      now: startedAt,
    });
    const failedAt = new Date("2030-01-01T01:01:00.000Z");
    await expect(
      repository.failCandidateFreeze({
        eventId: second.event.eventId,
        failureCode: "favorite_collection_failed",
        now: failedAt,
      }),
    ).resolves.toBe(true);
    await expect(
      repository.failCandidateFreeze({
        eventId: second.event.eventId,
        failureCode: "must_not_replace",
        now: new Date(failedAt.getTime() + 1_000),
      }),
    ).resolves.toBe(false);
    await expect(
      repository.findCandidateSnapshot(second.event.eventId),
    ).resolves.toMatchObject({
      snapshotId: secondSnapshot.snapshotId,
      status: "failed",
      failureCode: "favorite_collection_failed",
    });
    await expect(
      repository.findEventAuthorization(second.event.eventId),
    ).resolves.toMatchObject({ revokedAt: failedAt });
    await expect(
      repository.startCandidateFreeze({
        eventId: second.event.eventId,
        drawRuleVersion: "0.1.0",
        initialCursor: "ready",
        now: failedAt,
      }),
    ).rejects.toThrow("EVENT_NOT_FREEZABLE");
  });

  it("records a no-randomness result once and finalizes publication once", async () => {
    const suffix = randomUUID();
    const { event, targetPost } = await createEvent(suffix);
    await expect(
      repository.lockPublicRandomness({
        eventId: event.eventId,
        provider: "drand",
        round: "42",
        lockedAt: new Date("2030-01-01T01:00:00.000Z"),
      }),
    ).rejects.toThrow("EVENT_NOT_WAITING_FOR_RANDOMNESS");
    await expect(
      repository.recordWinnerResult({
        eventId: event.eventId,
        snapshotId: randomUUID(),
        outcome: "no_winner",
        winners: [],
        determinedAt: new Date("2030-01-01T01:00:00.000Z"),
      }),
    ).rejects.toThrow("EVENT_NOT_DRAWABLE");

    const determinedAt = new Date("2030-01-01T01:00:01.000Z");
    const snapshot = await repository.startCandidateFreeze({
      eventId: event.eventId,
      drawRuleVersion: "0.1.0",
      initialCursor: "ready",
      now: determinedAt,
    });
    await repository.completeCandidateSnapshot({
      eventId: event.eventId,
      snapshotId: snapshot.snapshotId,
      expectedCursor: "ready",
      candidates: [],
      snapshotDigest: `empty-${suffix}`,
      completedAt: determinedAt,
    });
    const result = await repository.recordWinnerResult({
      eventId: event.eventId,
      snapshotId: snapshot.snapshotId,
      outcome: "no_winner",
      winners: [],
      determinedAt,
    });
    const duplicate = await repository.recordWinnerResult({
      eventId: event.eventId,
      snapshotId: snapshot.snapshotId,
      outcome: "selected_winners",
      winners: [],
      determinedAt: new Date(determinedAt.getTime() + 1_000),
    });
    expect(duplicate).toEqual(result);
    await expect(
      repository.listCandidates(snapshot.snapshotId),
    ).resolves.toEqual([]);
    await expect(repository.listWinners(result.resultId)).resolves.toEqual([]);
    await expect(repository.findWinnerResult(event.eventId)).resolves.toEqual(
      result,
    );
    await expect(repository.findWinnerResult(randomUUID())).resolves.toBeNull();
    await expect(
      repository.findRandomnessRecord(event.eventId),
    ).resolves.toMatchObject({ required: false, status: "not_required" });
    await expect(
      repository.findRandomnessRecord(randomUUID()),
    ).resolves.toBeNull();

    const publication = await repository.createPublication({
      eventId: event.eventId,
      kind: "result_notification",
      visibility: "public",
      replyToStatusId: targetPost.mastodonStatusId,
      messageKey: "PublicGiveaway.resultNoWinner",
      idempotencyKey: `no-winner-publication-${suffix}`,
    });
    await expect(
      repository.markResultPublication(
        event.eventId,
        publication.publicationId,
        new Date("2030-01-01T01:01:00.000Z"),
      ),
    ).resolves.toBe(true);
    await expect(
      repository.markResultPublication(
        event.eventId,
        publication.publicationId,
        new Date("2030-01-01T01:02:00.000Z"),
      ),
    ).resolves.toBe(false);
    await expect(
      repository.failEvent(event.eventId, "must_not_replace"),
    ).resolves.toBe(false);
  });

  it("stores immutable candidate, randomness, result, and winner rows", async () => {
    const suffix = randomUUID();
    const { event } = await createEvent(suffix);
    const candidateAccount = await repository.upsertAccount({
      instanceOrigin: "https://social.test",
      mastodonAccountId: `candidate-${suffix}`,
      acct: `candidate-${suffix}@social.test`,
    });
    const snapshot = await repository.createCandidateSnapshot({
      eventId: event.eventId,
      drawRuleVersion: "0.1.0",
      status: "complete",
      collectionCompletedAt: new Date("2030-01-01T01:00:00.000Z"),
      candidateCount: 1,
      snapshotDigest: `snapshot-${suffix}`,
    });
    expect(
      await repository.addCandidates([
        {
          snapshotId: snapshot.snapshotId,
          accountId: candidateAccount.accountId,
          canonicalPosition: 1,
          canonicalMaterial: candidateAccount.mastodonAccountId,
          displayAcct: candidateAccount.acct,
        },
      ]),
    ).toBe(1);
    expect(
      await repository.addCandidates([
        {
          snapshotId: snapshot.snapshotId,
          accountId: candidateAccount.accountId,
          canonicalPosition: 1,
          canonicalMaterial: candidateAccount.mastodonAccountId,
          displayAcct: candidateAccount.acct,
        },
      ]),
    ).toBe(0);

    const randomness = await repository.createRandomnessRecord({
      eventId: event.eventId,
      required: false,
      status: "not_required",
    });
    const result = await repository.createWinnerResult({
      result: {
        eventId: event.eventId,
        snapshotId: snapshot.snapshotId,
        randomnessId: randomness.randomnessId,
        outcome: "everyone_wins",
        winnerCount: 1,
      },
      winners: [{ accountId: candidateAccount.accountId, winnerPosition: 1 }],
    });

    await expect(
      database
        .select()
        .from(candidates)
        .where(eq(candidates.snapshotId, snapshot.snapshotId)),
    ).resolves.toEqual([
      expect.objectContaining({ displayAcct: candidateAccount.acct }),
    ]);
    await expect(
      database
        .select()
        .from(randomnessRecords)
        .where(eq(randomnessRecords.eventId, event.eventId)),
    ).resolves.toHaveLength(1);
    await expect(
      database
        .select()
        .from(winnerResults)
        .where(eq(winnerResults.resultId, result.resultId)),
    ).resolves.toHaveLength(1);
    await expect(
      database
        .select()
        .from(winners)
        .where(eq(winners.resultId, result.resultId)),
    ).resolves.toHaveLength(1);
    await expect(
      database
        .select({ count: sql<number>`count(*)::integer` })
        .from(candidateSnapshots)
        .where(eq(candidateSnapshots.eventId, event.eventId)),
    ).resolves.toEqual([{ count: 1 }]);
  });

  it("queries public timelines with persisted privacy and publication boundaries", async () => {
    const suffix = randomUUID();
    const { event, targetPost } = await createEvent(suffix);
    const candidateAccount = await repository.upsertAccount({
      instanceOrigin: "https://social.test",
      mastodonAccountId: `candidate-read-${suffix}`,
      acct: `candidate-read-${suffix}@social.test`,
    });
    const snapshot = await repository.createCandidateSnapshot({
      eventId: event.eventId,
      drawRuleVersion: "0.1.0",
      status: "complete",
      collectionCompletedAt: new Date("2030-01-01T01:00:01.000Z"),
      candidateCount: 1,
      snapshotDigest: `snapshot-read-${suffix}`,
    });
    await repository.addCandidates([
      {
        snapshotId: snapshot.snapshotId,
        accountId: candidateAccount.accountId,
        canonicalPosition: 1,
        canonicalMaterial: candidateAccount.mastodonAccountId,
        displayAcct: candidateAccount.acct,
      },
    ]);

    const active = await loadPublicGiveawayTimeline(database, event.publicId);
    expect(active?.entries.map((entry) => entry.kind)).toEqual([
      "event-start",
      "ongoing",
    ]);
    expect(JSON.stringify(active)).not.toContain(candidateAccount.acct);

    const randomness = await repository.createRandomnessRecord({
      eventId: event.eventId,
      required: false,
      status: "not_required",
    });
    await repository.createWinnerResult({
      result: {
        eventId: event.eventId,
        snapshotId: snapshot.snapshotId,
        randomnessId: randomness.randomnessId,
        outcome: "everyone_wins",
        winnerCount: 1,
      },
      winners: [{ accountId: candidateAccount.accountId, winnerPosition: 1 }],
    });
    await database
      .update(publicGiveaways)
      .set({ state: "drawn" })
      .where(eq(publicGiveaways.eventId, event.eventId));

    const drawn = await loadPublicGiveawayTimeline(database, event.publicId);
    expect(drawn?.entries.map((entry) => entry.kind)).toEqual([
      "event-start",
      "frozen",
      "result",
    ]);
    expect(JSON.stringify(drawn)).toContain(candidateAccount.acct);

    const publication = await repository.createPublication({
      eventId: event.eventId,
      kind: "result_notification",
      visibility: "public",
      replyToStatusId: targetPost.mastodonStatusId,
      messageKey: "PublicGiveaway.resultEveryoneWins",
      idempotencyKey: `read-model-result-${suffix}`,
    });
    await repository.markPublicationPublished({
      publicationId: publication.publicationId,
      mastodonStatusId: `result-status-${suffix}`,
      mastodonStatusUrl: `https://social.test/@bot/result-${suffix}`,
    });
    await repository.markResultPublication(
      event.eventId,
      publication.publicationId,
    );

    const published = await loadPublicGiveawayTimeline(
      database,
      event.publicId,
    );
    expect(published?.entries.at(-1)).toMatchObject({
      kind: "published",
      resultTootUrl: `https://social.test/@bot/result-${suffix}`,
    });

    await database
      .update(targetPosts)
      .set({ visibility: "private" })
      .where(eq(targetPosts.targetPostId, targetPost.targetPostId));
    await expect(
      loadPublicGiveawayTimeline(database, event.publicId),
    ).resolves.toBeNull();
  });
});
