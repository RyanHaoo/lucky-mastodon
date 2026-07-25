import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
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
import {
  candidateExclusions,
  candidateObservations,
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
const jobQueue = createJobQueue(connectionString, "producer");
const repository = new PublicGiveawayRepository(database, jobQueue);
const DEFAULT_AUTHORIZATION_CHECK_LEAD_TIME_MS = 24 * 60 * 60 * 1_000;

beforeAll(async () => {
  await migrateDatabase({ connectionString, migrationsFolder });
  await jobQueue.start();
});

afterAll(async () => {
  await jobQueue.stop({ graceful: true });
  await pool.end();
});

async function createEvent(
  winnerCount = 1,
  eligibilityRules?: readonly ("favorite" | "boost" | "reply")[],
) {
  const suffix = randomUUID();
  const connection = await getTestConnection();
  const organizerIdentity = await repository.upsertAccountIdentity({
    instanceConnectionId: connection.instanceConnectionId,
    mastodonAccountId: `organizer-${suffix}`,
    acct: `organizer-${suffix}@result.social.test`,
  });
  if (organizerIdentity.kind !== "resolved")
    throw new Error("account conflict");
  const organizer = organizerIdentity.account;
  const botIdentity =
    eligibilityRules === undefined
      ? null
      : await repository.upsertAccountIdentity({
          instanceConnectionId: connection.instanceConnectionId,
          mastodonAccountId: `bot-${suffix}`,
          canonicalActorUri: `https://result.social.test/users/bot-${suffix}`,
          acct: `bot-${suffix}@result.social.test`,
        });
  if (botIdentity?.kind === "identity_conflict") {
    throw new Error("Bot account conflict");
  }
  const bot = botIdentity?.account ?? null;
  const targetIdentity = await repository.upsertTargetPostIdentity({
    instanceConnectionId: connection.instanceConnectionId,
    mastodonStatusId: `status-${suffix}`,
    url: `https://result.social.test/@organizer/${suffix}`,
    visibility: "public",
    authorAccountId: organizer.accountId,
    contentSnapshot: "Giveaway",
  });
  if (targetIdentity.kind !== "resolved") throw new Error("target conflict");
  const targetPost = targetIdentity.targetPost;
  const link = await repository.createCreationLink({
    targetPostId: targetPost.targetPostId,
    organizerAccountId: organizer.accountId,
    instanceConnectionId: connection.instanceConnectionId,
    ...(bot ? { boundBotAccountId: bot.accountId } : {}),
    tokenDigest: `digest-${suffix}`,
    encryptedToken: "encrypted-link-token",
    expiresAt: new Date("2030-01-02T00:00:00.000Z"),
  });
  const { event } = await repository.createEventWithAuthorization({
    creationLinkId: link.creationLinkId,
    instanceConnectionId: connection.instanceConnectionId,
    publicId: `public-${suffix}`,
    deadlineAt: new Date("2030-01-01T01:00:00.000Z"),
    authorizationCheckLeadTimeMs: DEFAULT_AUTHORIZATION_CHECK_LEAD_TIME_MS,
    displayTimezone: "UTC",
    winnerCount,
    ...(eligibilityRules
      ? { eligibilityRules }
      : { eligibilityRule: "favorite_only" as const }),
    scopeSet: ["read:favourites", "read:blocks"],
    encryptedCredential: "encrypted-event-token",
    closeTaskIdempotencyKey: `close-${suffix}`,
    eventPublicationTaskIdempotencyKey: `publish-event-${suffix}`,
    now: new Date("2030-01-01T00:00:00.000Z"),
  });
  return { event, organizer, bot, targetPost, connection };
}

async function getTestConnection() {
  const active = await repository.findActiveMastodonInstanceConnectionByOrigin(
    "https://result.social.test",
  );
  if (active) return active;
  return repository.createOrGetMastodonInstanceConnection({
    instanceOrigin: "https://result.social.test",
    credentialSource: "configured",
    registrationKey: `configured-social-${randomUUID()}`,
    redirectUri: "https://app.test/api/auth/mastodon/callback",
    scopeSet: ["read:accounts", "read:statuses"],
    registrationVersion: "v1",
  });
}

async function upsertTestAccount(input: {
  mastodonAccountId: string;
  acct: string;
  canonicalActorUri?: string;
}) {
  const connection = await getTestConnection();
  const identity = await repository.upsertAccountIdentity({
    instanceConnectionId: connection.instanceConnectionId,
    ...input,
  });
  if (identity.kind !== "resolved") throw new Error("account conflict");
  return identity.account;
}

describe("resumable candidate freezing", () => {
  it("persists page cursors, deduplicates observations, and freezes exclusions immutably", async () => {
    const { event } = await createEvent();
    expect(event).toMatchObject({
      eligibilityRules: ["favorite"],
      candidatePolicyVersion: "legacy_favorite_v1",
      boundBotAccountId: null,
    });
    const now = new Date("2030-01-01T01:00:01.000Z");
    const snapshot = await repository.startCandidateFreeze({
      eventId: event.eventId,
      drawRuleVersion: "0.1.0",
      initialCursor: "blocks:",
      now,
    });
    await expect(
      database
        .select()
        .from(candidateExclusions)
        .where(eq(candidateExclusions.snapshotId, snapshot.snapshotId)),
    ).resolves.toEqual([]);

    const blockedPage = await repository.persistFreezePage({
      snapshotId: snapshot.snapshotId,
      expectedCursor: "blocks:",
      nextCursor: "favorites:",
      blockedAccountIds: [],
      candidateAccountIds: [],
      now,
    });
    expect(blockedPage).toMatchObject({ applied: true, observationCount: 0 });
    await expect(
      repository.persistFreezePage({
        snapshotId: snapshot.snapshotId,
        expectedCursor: "blocks:",
        nextCursor: "favorites:",
        blockedAccountIds: [],
        candidateAccountIds: [],
        now,
      }),
    ).resolves.toMatchObject({ applied: false });

    const eligible = await upsertTestAccount({
      mastodonAccountId: "eligible-account",
      acct: "eligible@result.social.test",
    });
    const canonical = await upsertTestAccount({
      mastodonAccountId: "canonical-account",
      canonicalActorUri: "https://result.social.test/users/canonical",
      acct: "canonical@result.social.test",
    });
    const blocked = await upsertTestAccount({
      mastodonAccountId: "blocked-account",
      acct: "blocked@result.social.test",
    });
    const page = await repository.persistFreezePage({
      snapshotId: snapshot.snapshotId,
      expectedCursor: "favorites:",
      nextCursor: "ready",
      blockedAccountIds: [blocked.accountId],
      candidateAccountIds: [
        eligible.accountId,
        canonical.accountId,
        blocked.accountId,
        eligible.accountId,
      ],
      now,
    });
    expect(page).toMatchObject({ applied: true, observationCount: 3 });

    const inputs = await repository.listEligibleCandidateInputs(
      snapshot.snapshotId,
    );
    expect(inputs).toEqual([
      {
        accountId: canonical.accountId,
        canonicalMaterial: "https://result.social.test/users/canonical",
        displayAcct: "canonical@result.social.test",
      },
      {
        accountId: eligible.accountId,
        canonicalMaterial:
          "mastodon-account:https://result.social.test:eligible-account",
        displayAcct: "eligible@result.social.test",
      },
    ]);

    const completed = await repository.completeCandidateSnapshot({
      eventId: event.eventId,
      snapshotId: snapshot.snapshotId,
      expectedCursor: "ready",
      candidates: [
        {
          accountId: eligible.accountId,
          canonicalPosition: 1,
          canonicalMaterial:
            "mastodon-account:https://result.social.test:eligible-account",
          displayAcct: "eligible@result.social.test",
        },
      ],
      snapshotDigest: "digest-one",
      completedAt: now,
    });
    expect(completed.status).toBe("complete");

    await upsertTestAccount({
      mastodonAccountId: "eligible-account",
      acct: "renamed-after-freeze",
    });

    await repository.completeCandidateSnapshot({
      eventId: event.eventId,
      snapshotId: snapshot.snapshotId,
      expectedCursor: "ready",
      candidates: [],
      snapshotDigest: "must-not-replace",
      completedAt: new Date(now.getTime() + 1_000),
    });
    await expect(
      database
        .select()
        .from(candidateSnapshots)
        .where(eq(candidateSnapshots.snapshotId, snapshot.snapshotId)),
    ).resolves.toEqual([
      expect.objectContaining({
        snapshotDigest: "digest-one",
        candidateCount: 1,
        status: "complete",
      }),
    ]);
    await expect(
      database
        .select()
        .from(candidates)
        .where(eq(candidates.snapshotId, snapshot.snapshotId)),
    ).resolves.toEqual([
      expect.objectContaining({ displayAcct: "eligible@result.social.test" }),
    ]);
  });

  it("forms one exclusion-filtered union across engagement phases before immutable finalization", async () => {
    const { event, organizer, bot, connection } = await createEvent(1, [
      "favorite",
      "boost",
      "reply",
    ]);
    if (!bot) throw new Error("Expected an engagement-policy Bot binding");
    const now = new Date("2030-01-01T01:00:01.000Z");
    const snapshot = await repository.startCandidateFreeze({
      eventId: event.eventId,
      drawRuleVersion: "0.2.0/canonical-actor-v2",
      initialCursor: "blocks:",
      now,
    });

    await expect(
      database
        .select({ accountId: candidateExclusions.accountId })
        .from(candidateExclusions)
        .where(eq(candidateExclusions.snapshotId, snapshot.snapshotId)),
    ).resolves.toEqual(
      expect.arrayContaining([
        { accountId: organizer.accountId },
        { accountId: bot.accountId },
      ]),
    );

    const blocked = await upsertTestAccount({
      mastodonAccountId: `blocked-${event.eventId}`,
      acct: `blocked-${event.eventId}@result.social.test`,
    });
    const eligible = await upsertTestAccount({
      mastodonAccountId: `eligible-${event.eventId}`,
      canonicalActorUri: `https://result.social.test/users/eligible-${event.eventId}`,
      acct: `eligible-${event.eventId}@result.social.test`,
    });
    await expect(
      repository.upsertAccountIdentity({
        instanceConnectionId: connection.instanceConnectionId,
        mastodonAccountId: `eligible-${event.eventId}`,
        canonicalActorUri: `https://result.social.test/users/eligible-${event.eventId}`,
        acct: `renamed-${event.eventId}@result.social.test`,
      }),
    ).resolves.toMatchObject({
      kind: "resolved",
      account: { accountId: eligible.accountId },
    });
    await expect(
      repository.upsertAccountIdentity({
        instanceConnectionId: connection.instanceConnectionId,
        mastodonAccountId: `eligible-${event.eventId}`,
        canonicalActorUri: `https://result.social.test/users/conflict-${event.eventId}`,
        acct: `conflict-${event.eventId}@result.social.test`,
      }),
    ).resolves.toMatchObject({ kind: "identity_conflict" });
    const second = await upsertTestAccount({
      mastodonAccountId: `second-${event.eventId}`,
      acct: `second-${event.eventId}@result.social.test`,
    });

    await expect(
      repository.persistFreezePage({
        snapshotId: snapshot.snapshotId,
        expectedCursor: "blocks:",
        nextCursor: "favorites:",
        blockedAccountIds: [blocked.accountId],
        candidateAccountIds: [],
        now,
      }),
    ).resolves.toMatchObject({
      applied: true,
      observationCount: 0,
      eligibleCount: 0,
    });
    await expect(
      repository.persistFreezePage({
        snapshotId: snapshot.snapshotId,
        expectedCursor: "favorites:",
        nextCursor: "boosts:",
        blockedAccountIds: [],
        candidateAccountIds: [
          organizer.accountId,
          blocked.accountId,
          eligible.accountId,
          eligible.accountId,
        ],
        now,
      }),
    ).resolves.toMatchObject({
      applied: true,
      observationCount: 3,
      eligibleCount: 1,
    });
    await expect(
      repository.persistFreezePage({
        snapshotId: snapshot.snapshotId,
        expectedCursor: "boosts:",
        nextCursor: "replies:",
        blockedAccountIds: [],
        candidateAccountIds: [
          bot.accountId,
          eligible.accountId,
          second.accountId,
        ],
        now,
      }),
    ).resolves.toMatchObject({
      applied: true,
      observationCount: 5,
      eligibleCount: 2,
    });
    await expect(
      repository.persistFreezePage({
        snapshotId: snapshot.snapshotId,
        expectedCursor: "replies:",
        nextCursor: "ready",
        blockedAccountIds: [],
        candidateAccountIds: [
          eligible.accountId,
          second.accountId,
          eligible.accountId,
        ],
        now,
      }),
    ).resolves.toMatchObject({
      applied: true,
      observationCount: 5,
      eligibleCount: 2,
    });

    await expect(
      repository.persistFreezePage({
        snapshotId: snapshot.snapshotId,
        expectedCursor: "favorites:",
        nextCursor: "ready",
        blockedAccountIds: [],
        candidateAccountIds: [organizer.accountId],
        now,
      }),
    ).resolves.toMatchObject({
      applied: false,
      observationCount: 5,
      eligibleCount: 2,
    });
    await expect(
      database
        .select()
        .from(candidateObservations)
        .where(eq(candidateObservations.snapshotId, snapshot.snapshotId)),
    ).resolves.toHaveLength(5);

    const inputs = await repository.listEligibleCandidateInputs(
      snapshot.snapshotId,
    );
    expect(inputs.map((candidate) => candidate.accountId)).toEqual([
      eligible.accountId,
      second.accountId,
    ]);
    const completed = await repository.completeCandidateSnapshot({
      eventId: event.eventId,
      snapshotId: snapshot.snapshotId,
      expectedCursor: "ready",
      candidates: inputs.map((candidate, index) => ({
        ...candidate,
        canonicalPosition: index + 1,
      })),
      snapshotDigest: "engagement-union-digest",
      completedAt: now,
    });
    expect(completed).toMatchObject({
      status: "complete",
      candidateCount: 2,
      snapshotDigest: "engagement-union-digest",
    });
    await expect(
      repository.completeCandidateSnapshot({
        eventId: event.eventId,
        snapshotId: snapshot.snapshotId,
        expectedCursor: "ready",
        candidates: [],
        snapshotDigest: "must-not-replace",
        completedAt: new Date(now.getTime() + 1_000),
      }),
    ).resolves.toMatchObject({
      status: "complete",
      candidateCount: 2,
      snapshotDigest: "engagement-union-digest",
    });
  });
});

describe("immutable randomness and result persistence", () => {
  it("locks one round and records one result without redraw", async () => {
    const { event } = await createEvent();
    const now = new Date("2030-01-01T01:00:01.000Z");
    const snapshot = await repository.startCandidateFreeze({
      eventId: event.eventId,
      drawRuleVersion: "0.1.0",
      initialCursor: "ready",
      now,
    });
    const candidate = await upsertTestAccount({
      mastodonAccountId: `candidate-${event.eventId}`,
      acct: "candidate@result.social.test",
    });
    await repository.completeCandidateSnapshot({
      eventId: event.eventId,
      snapshotId: snapshot.snapshotId,
      expectedCursor: "ready",
      candidates: [
        {
          accountId: candidate.accountId,
          canonicalPosition: 1,
          canonicalMaterial: `https://result.social.test\ncandidate-${event.eventId}`,
          displayAcct: "candidate@result.social.test",
        },
      ],
      snapshotDigest: "snapshot-digest",
      completedAt: now,
    });

    const locked = await repository.lockPublicRandomness({
      eventId: event.eventId,
      provider: "drand",
      round: "42",
      lockedAt: now,
    });
    const duplicate = await repository.lockPublicRandomness({
      eventId: event.eventId,
      provider: "other",
      round: "99",
      lockedAt: new Date(now.getTime() + 1_000),
    });
    expect(duplicate.randomnessId).toBe(locked.randomnessId);
    expect(duplicate).toMatchObject({ provider: "drand", round: "42" });

    const result = await repository.recordWinnerResult({
      eventId: event.eventId,
      snapshotId: snapshot.snapshotId,
      randomnessId: locked.randomnessId,
      randomnessRound: "42",
      randomnessValue: "beacon-value",
      outcome: "selected_winners",
      winners: [{ accountId: candidate.accountId, winnerPosition: 1 }],
      determinedAt: now,
    });
    const duplicateResult = await repository.recordWinnerResult({
      eventId: event.eventId,
      snapshotId: snapshot.snapshotId,
      randomnessId: locked.randomnessId,
      randomnessRound: "42",
      randomnessValue: "must-not-replace",
      outcome: "no_winner",
      winners: [],
      determinedAt: new Date(now.getTime() + 1_000),
    });
    expect(duplicateResult.resultId).toBe(result.resultId);

    await expect(
      database
        .select()
        .from(randomnessRecords)
        .where(eq(randomnessRecords.randomnessId, locked.randomnessId)),
    ).resolves.toEqual([
      expect.objectContaining({ round: "42", value: "beacon-value" }),
    ]);
    await expect(
      database
        .select()
        .from(winnerResults)
        .where(eq(winnerResults.eventId, event.eventId)),
    ).resolves.toHaveLength(1);
    await expect(
      database
        .select()
        .from(winners)
        .where(eq(winners.resultId, result.resultId)),
    ).resolves.toHaveLength(1);
  });

  it("moves an event to failed with a structured failure code atomically", async () => {
    const { event } = await createEvent();

    await expect(
      repository.failEvent(event.eventId, "favorite_collection_failed"),
    ).resolves.toBe(true);
    await expect(
      database
        .select()
        .from(publicGiveaways)
        .where(eq(publicGiveaways.eventId, event.eventId)),
    ).resolves.toEqual([
      expect.objectContaining({
        state: "failed",
        failureCode: "favorite_collection_failed",
      }),
    ]);
    await expect(
      database
        .select()
        .from(eventAuthorizations)
        .where(eq(eventAuthorizations.eventId, event.eventId)),
    ).resolves.toEqual([
      expect.objectContaining({
        credentialState: "cleanup_pending",
        revokedAt: expect.any(Date),
      }),
    ]);
    await expect(
      jobQueue.findJobs(LUCKY_MASTODON_PRIMARY_QUEUE, {
        key: `cleanup_event_authorization:${event.eventId}`,
      }),
    ).resolves.toHaveLength(1);
  });
});
