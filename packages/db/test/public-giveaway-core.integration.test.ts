import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { eq, sql } from "drizzle-orm";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { migrateDatabase } from "../src/migrate.js";
import {
  createPublicGiveawayDatabase,
  PublicGiveawayRepository,
} from "../src/public-giveaway-repositories.js";
import {
  candidateSnapshots,
  candidates,
  eventAuthorizations,
  publicGiveaways,
  randomnessRecords,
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
  it("uses one real baseline migration containing all core tables", async () => {
    await expect(
      migrateDatabase({ connectionString, migrationsFolder }),
    ).resolves.toBe(1);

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
});

describe("draw persistence", () => {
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
    ).resolves.toHaveLength(1);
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
});
