import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { eq, sql } from "drizzle-orm";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  createJobQueue,
  LUCKY_MASTODON_PRIMARY_QUEUE,
} from "../src/job-queue.js";
import { migrateDatabase } from "../src/migrate.js";
import {
  loadGlobalAccountIdentity,
  loadGlobalTargetPostIdentity,
  loadPublicGiveawayTimeline,
} from "../src/public-giveaway-read-model.js";
import {
  createPublicGiveawayDatabase,
  PublicGiveawayRepository,
} from "../src/public-giveaway-repositories.js";
import {
  accountRepresentations,
  authorizationRenewalLinks,
  candidateSnapshots,
  candidates,
  creationLinks,
  eventAuthorizations,
  mastodonInstanceConnections,
  publicGiveaways,
  randomnessRecords,
  targetPostRepresentations,
  targetPosts,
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

async function findEventJobs(eventId: string) {
  const jobs = await jobQueue.findJobs<{
    taskType: string;
    entityId: string;
  }>(LUCKY_MASTODON_PRIMARY_QUEUE);
  return jobs.filter((job) => job.data.entityId === eventId);
}

beforeAll(async () => {
  await migrateDatabase({ connectionString, migrationsFolder });
  await jobQueue.start();
});

afterAll(async () => {
  await jobQueue.stop({ graceful: true });
  await pool.end();
});

async function createOrganizerAndPost(suffix = randomUUID()) {
  const connection = await getTestConnection("https://social.test");
  const accountIdentity = await repository.upsertAccountIdentity({
    instanceConnectionId: connection.instanceConnectionId,
    mastodonAccountId: `account-${suffix}`,
    acct: `organizer-${suffix}@social.test`,
    url: `https://social.test/@organizer-${suffix}`,
  });
  if (accountIdentity.kind !== "resolved") throw new Error("account conflict");
  const account = {
    ...accountIdentity.account,
    instanceOrigin: connection.instanceOrigin,
    mastodonAccountId: accountIdentity.representation.mastodonAccountId,
  };
  const targetIdentity = await repository.upsertTargetPostIdentity({
    instanceConnectionId: connection.instanceConnectionId,
    mastodonStatusId: `status-${suffix}`,
    url: `https://social.test/@organizer/${suffix}`,
    visibility: "public",
    authorAccountId: account.accountId,
    contentSnapshot: "Giveaway post",
  });
  if (targetIdentity.kind !== "resolved") throw new Error("target conflict");
  const targetPost = {
    ...targetIdentity.targetPost,
    instanceOrigin: connection.instanceOrigin,
    mastodonStatusId: targetIdentity.representation.mastodonStatusId,
  };
  return { account, targetPost, connection };
}

async function getTestConnection(instanceOrigin: string) {
  const active =
    await repository.findActiveMastodonInstanceConnectionByOrigin(
      instanceOrigin,
    );
  if (active) return active;
  return repository.createOrGetMastodonInstanceConnection({
    instanceOrigin,
    credentialSource: "configured",
    registrationKey: `configured:${instanceOrigin}:${randomUUID()}`,
    redirectUri: "https://app.test/api/auth/mastodon/callback",
    scopeSet: ["read:accounts", "read:statuses"],
    registrationVersion: "v1",
  });
}

async function upsertTestAccount(input: {
  instanceOrigin: string;
  mastodonAccountId: string;
  canonicalActorUri?: string;
  acct: string;
  url?: string;
  lastSeenAt?: Date;
}) {
  const connection = await getTestConnection(input.instanceOrigin);
  const result = await repository.upsertAccountIdentity({
    instanceConnectionId: connection.instanceConnectionId,
    mastodonAccountId: input.mastodonAccountId,
    canonicalActorUri: input.canonicalActorUri,
    acct: input.acct,
    url: input.url,
    observedAt: input.lastSeenAt,
  });
  if (result.kind !== "resolved") throw new Error("account conflict");
  return {
    ...result.account,
    instanceOrigin: connection.instanceOrigin,
    mastodonAccountId: result.representation.mastodonAccountId,
  };
}

async function upsertTestTargetPost(input: {
  instanceOrigin: string;
  mastodonStatusId: string;
  canonicalStatusUri?: string;
  url: string;
  visibility: "public" | "unlisted" | "private" | "direct";
  authorAccountId: string;
  contentSnapshot: string;
  contentWarningSnapshot?: string;
  publishedAt?: Date | null;
  observedAt?: Date;
}) {
  const connection = await getTestConnection(input.instanceOrigin);
  const result = await repository.upsertTargetPostIdentity({
    instanceConnectionId: connection.instanceConnectionId,
    mastodonStatusId: input.mastodonStatusId,
    canonicalStatusUri: input.canonicalStatusUri,
    url: input.url,
    visibility: input.visibility,
    authorAccountId: input.authorAccountId,
    contentSnapshot: input.contentSnapshot,
    contentWarningSnapshot: input.contentWarningSnapshot,
    publishedAt: input.publishedAt,
    observedAt: input.observedAt,
  });
  if (result.kind !== "resolved") throw new Error("target conflict");
  return {
    ...result.targetPost,
    instanceOrigin: connection.instanceOrigin,
    mastodonStatusId: result.representation.mastodonStatusId,
  };
}

async function createEvent(suffix = randomUUID()) {
  const { account, targetPost, connection } =
    await createOrganizerAndPost(suffix);
  const now = new Date("2030-01-01T00:00:00.000Z");
  const deadlineAt = new Date("2030-01-01T01:00:00.000Z");
  const link = await repository.createCreationLink({
    targetPostId: targetPost.targetPostId,
    organizerAccountId: account.accountId,
    instanceConnectionId: connection.instanceConnectionId,
    tokenDigest: `digest-${suffix}`,
    encryptedToken: "v1.encrypted-link-token",
    expiresAt: new Date("2030-01-02T00:00:00.000Z"),
  });

  const { event } = await repository.createEventWithAuthorization({
    creationLinkId: link.creationLinkId,
    instanceConnectionId: connection.instanceConnectionId,
    publicId: `public-${suffix}`,
    deadlineAt,
    authorizationCheckLeadTimeMs: DEFAULT_AUTHORIZATION_CHECK_LEAD_TIME_MS,
    displayTimezone: "Asia/Shanghai",
    winnerCount: 1,
    eligibilityRule: "favorite_only",
    scopeSet: ["read:accounts", "read:statuses", "read:favourites"],
    encryptedCredential: "v1.encrypted",
    closeTaskIdempotencyKey: `close-${suffix}`,
    eventPublicationTaskIdempotencyKey: `event-publication-${suffix}`,
    now,
  });
  return { account, targetPost, connection, link, event, now, deadlineAt };
}

describe("public giveaway product migration", () => {
  it("uses all migrations through engagement rule combinations", async () => {
    await expect(
      migrateDatabase({ connectionString, migrationsFolder }),
    ).resolves.toBe(7);

    const result = await pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'
       ORDER BY table_name`,
    );

    expect(result.rows.map((row) => row.table_name)).toEqual(
      expect.arrayContaining([
        "accounts",
        "account_representations",
        "authorization_renewal_links",
        "bot_publications",
        "candidate_snapshots",
        "candidates",
        "creation_links",
        "durable_tasks",
        "event_authorizations",
        "inbound_notifications",
        "mastodon_instance_connections",
        "public_giveaways",
        "randomness_records",
        "target_posts",
        "target_post_representations",
        "web_sessions",
        "winner_results",
        "winners",
      ]),
    );
  });

  it.each([
    "active",
    "freezing",
    "freeze_delayed",
    "awaiting_randomness",
    "drawn",
    "result_published",
    "failed",
  ] as const)(
    "preserves migrated favorite policy in the %s state",
    async (state) => {
      const { event } = await createEvent(randomUUID());
      const freezeBlockedAt = new Date("2030-01-01T01:05:00.000Z");
      await database
        .update(publicGiveaways)
        .set({
          state,
          ...(state === "freeze_delayed"
            ? {
                freezeStartedAt: new Date("2030-01-01T01:00:00.000Z"),
                freezeBlockedAt,
                freezeRecoverySecondsApplied: 3_600,
                freezeRecoveryExpiresAt: new Date(
                  freezeBlockedAt.getTime() + 3_600_000,
                ),
              }
            : {}),
          ...(state === "failed"
            ? { failureCode: "legacy_compatibility_failure" }
            : {}),
        })
        .where(eq(publicGiveaways.eventId, event.eventId));

      await expect(repository.findEvent(event.eventId)).resolves.toMatchObject({
        state,
        eligibilityRules: ["favorite"],
        candidatePolicyVersion: "legacy_favorite_v1",
        boundBotAccountId: null,
      });
    },
  );

  it.each([
    ["favorite"],
    ["boost"],
    ["reply"],
    ["favorite", "boost"],
    ["favorite", "reply"],
    ["boost", "reply"],
    ["favorite", "boost", "reply"],
  ] as const)(
    "persists canonical engagement policy for %j",
    async (...eligibilityRules) => {
      const suffix = randomUUID();
      const { account, targetPost, connection } =
        await createOrganizerAndPost(suffix);
      const botIdentity = await repository.upsertAccountIdentity({
        instanceConnectionId: connection.instanceConnectionId,
        mastodonAccountId: `bot-${suffix}`,
        canonicalActorUri: `https://social.test/users/bot-${suffix}`,
        acct: `bot-${suffix}@social.test`,
      });
      if (botIdentity.kind !== "resolved") throw new Error("bot conflict");
      const now = new Date("2030-01-01T00:00:00.000Z");
      const link = await repository.createCreationLink({
        targetPostId: targetPost.targetPostId,
        organizerAccountId: account.accountId,
        instanceConnectionId: connection.instanceConnectionId,
        boundBotAccountId: botIdentity.account.accountId,
        tokenDigest: `digest-${suffix}`,
        encryptedToken: "v1.encrypted-link-token",
        expiresAt: new Date("2030-01-02T00:00:00.000Z"),
      });

      const result = await repository.createEventWithAuthorization({
        creationLinkId: link.creationLinkId,
        instanceConnectionId: connection.instanceConnectionId,
        publicId: `public-${suffix}`,
        deadlineAt: new Date("2030-01-01T01:00:00.000Z"),
        authorizationCheckLeadTimeMs: DEFAULT_AUTHORIZATION_CHECK_LEAD_TIME_MS,
        displayTimezone: "Asia/Shanghai",
        winnerCount: 1,
        eligibilityRules,
        scopeSet: ["read:accounts", "read:blocks", "read:statuses"],
        encryptedCredential: "v1.encrypted",
        closeTaskIdempotencyKey: `close-${suffix}`,
        eventPublicationTaskIdempotencyKey: `event-publication-${suffix}`,
        now,
      });

      expect(result.event).toMatchObject({
        eligibilityRules,
        candidatePolicyVersion: "engagement_or_v1",
        boundBotAccountId: botIdentity.account.accountId,
      });
      const changedRules =
        eligibilityRules.length === 1 && eligibilityRules[0] === "reply"
          ? (["favorite"] as const)
          : (["reply"] as const);
      await expect(
        database
          .update(publicGiveaways)
          .set({ eligibilityRules: [...changedRules] })
          .where(eq(publicGiveaways.eventId, result.event.eventId)),
      ).rejects.toThrow();
    },
  );

  it("reconciles unused links and requires the bound Bot representation on the event connection", async () => {
    const suffix = randomUUID();
    const { account, targetPost, connection } =
      await createOrganizerAndPost(suffix);
    const configuredConnection = await getTestConnection(
      `https://bot-${suffix}.test`,
    );
    const botIdentity = await repository.upsertAccountIdentity({
      instanceConnectionId: configuredConnection.instanceConnectionId,
      mastodonAccountId: `configured-bot-${suffix}`,
      canonicalActorUri: `https://bot-${suffix}.test/users/lucky`,
      acct: `lucky@bot-${suffix}.test`,
    });
    if (botIdentity.kind !== "resolved") throw new Error("bot conflict");
    const link = await repository.createCreationLink({
      targetPostId: targetPost.targetPostId,
      organizerAccountId: account.accountId,
      instanceConnectionId: connection.instanceConnectionId,
      tokenDigest: `reconcile-${suffix}`,
      encryptedToken: "v1.encrypted-link-token",
      expiresAt: new Date("2030-01-02T00:00:00.000Z"),
    });

    await expect(
      repository.reconcileUnusedCreationLinkBotBindings(
        botIdentity.account.accountId,
      ),
    ).resolves.toBeGreaterThanOrEqual(1);
    await expect(
      repository.findCreationLink(link.creationLinkId),
    ).resolves.toMatchObject({
      boundBotAccountId: botIdentity.account.accountId,
    });

    const createInput = {
      creationLinkId: link.creationLinkId,
      instanceConnectionId: connection.instanceConnectionId,
      publicId: `reconciled-${suffix}`,
      deadlineAt: new Date("2030-01-01T01:00:00.000Z"),
      authorizationCheckLeadTimeMs: DEFAULT_AUTHORIZATION_CHECK_LEAD_TIME_MS,
      displayTimezone: "UTC",
      winnerCount: 1,
      eligibilityRules: ["reply"] as const,
      scopeSet: ["read:accounts", "read:blocks", "read:statuses"],
      encryptedCredential: "v1.encrypted",
      closeTaskIdempotencyKey: `reconciled-close-${suffix}`,
      eventPublicationTaskIdempotencyKey: `reconciled-publish-${suffix}`,
      now: new Date("2030-01-01T00:00:00.000Z"),
    };
    await expect(
      repository.createEventWithAuthorization(createInput),
    ).rejects.toThrow("CREATION_LINK_BOT_BINDING_UNAVAILABLE");

    const eventConnectionBot = await repository.upsertAccountIdentity({
      instanceConnectionId: connection.instanceConnectionId,
      mastodonAccountId: `remote-bot-${suffix}`,
      canonicalActorUri: botIdentity.account.canonicalActorUri,
      acct: `lucky@bot-${suffix}.test`,
    });
    expect(eventConnectionBot).toMatchObject({
      kind: "resolved",
      account: { accountId: botIdentity.account.accountId },
    });
    await expect(
      repository.createEventWithAuthorization(createInput),
    ).resolves.toMatchObject({
      kind: "created",
      event: { boundBotAccountId: botIdentity.account.accountId },
    });
  });

  it("fails closed when the event-connection Bot representation collides", async () => {
    const suffix = randomUUID();
    const { connection } = await createOrganizerAndPost(suffix);
    const configuredConnection = await getTestConnection(
      `https://bot-collision-${suffix}.test`,
    );
    const botIdentity = await repository.upsertAccountIdentity({
      instanceConnectionId: configuredConnection.instanceConnectionId,
      mastodonAccountId: `configured-bot-${suffix}`,
      canonicalActorUri: `https://bot-collision-${suffix}.test/users/lucky`,
      acct: `lucky@bot-collision-${suffix}.test`,
    });
    if (botIdentity.kind !== "resolved") throw new Error("bot conflict");
    const occupyingIdentity = await repository.upsertAccountIdentity({
      instanceConnectionId: connection.instanceConnectionId,
      mastodonAccountId: `occupied-bot-${suffix}`,
      canonicalActorUri: `https://other.test/users/${suffix}`,
      acct: `other-${suffix}@other.test`,
    });
    if (occupyingIdentity.kind !== "resolved") {
      throw new Error("occupying account conflict");
    }

    await expect(
      repository.upsertAccountIdentity({
        instanceConnectionId: connection.instanceConnectionId,
        mastodonAccountId: `occupied-bot-${suffix}`,
        canonicalActorUri: botIdentity.account.canonicalActorUri,
        acct: `lucky@bot-collision-${suffix}.test`,
      }),
    ).resolves.toMatchObject({
      kind: "identity_conflict",
    });
  });

  it("rejects invalid engagement rule arrays before creating an event", async () => {
    const suffix = randomUUID();
    const { account, targetPost, connection } =
      await createOrganizerAndPost(suffix);
    const botIdentity = await repository.upsertAccountIdentity({
      instanceConnectionId: connection.instanceConnectionId,
      mastodonAccountId: `bot-${suffix}`,
      acct: `bot-${suffix}@social.test`,
    });
    if (botIdentity.kind !== "resolved") throw new Error("bot conflict");
    const link = await repository.createCreationLink({
      targetPostId: targetPost.targetPostId,
      organizerAccountId: account.accountId,
      instanceConnectionId: connection.instanceConnectionId,
      boundBotAccountId: botIdentity.account.accountId,
      tokenDigest: `digest-${suffix}`,
      encryptedToken: "v1.encrypted-link-token",
      expiresAt: new Date("2030-01-02T00:00:00.000Z"),
    });

    await expect(
      repository.createEventWithAuthorization({
        creationLinkId: link.creationLinkId,
        instanceConnectionId: connection.instanceConnectionId,
        publicId: `public-${suffix}`,
        deadlineAt: new Date("2030-01-01T01:00:00.000Z"),
        authorizationCheckLeadTimeMs: DEFAULT_AUTHORIZATION_CHECK_LEAD_TIME_MS,
        displayTimezone: "Asia/Shanghai",
        winnerCount: 1,
        eligibilityRules: ["favorite", "favorite"] as never,
        scopeSet: ["read:statuses"],
        encryptedCredential: "v1.encrypted",
        closeTaskIdempotencyKey: `close-${suffix}`,
        eventPublicationTaskIdempotencyKey: `event-publication-${suffix}`,
        now: new Date("2030-01-01T00:00:00.000Z"),
      }),
    ).rejects.toThrow("ELIGIBILITY_RULES_INVALID");
  });
});

describe("unified Mastodon identity foundation", () => {
  it("projects global identities with instance-scoped representations", async () => {
    const { account, targetPost, connection } = await createOrganizerAndPost();

    await expect(
      loadGlobalAccountIdentity(database, account.accountId),
    ).resolves.toMatchObject({
      accountId: account.accountId,
      fallbackIdentityKey: `mastodon-account:https://social.test:${account.mastodonAccountId}`,
      representations: [
        {
          instanceConnectionId: connection.instanceConnectionId,
          mastodonAccountId: account.mastodonAccountId,
        },
      ],
    });
    await expect(
      loadGlobalTargetPostIdentity(database, targetPost.targetPostId),
    ).resolves.toMatchObject({
      targetPostId: targetPost.targetPostId,
      fallbackIdentityKey: `mastodon-status:https://social.test:${targetPost.mastodonStatusId}`,
      representations: [
        {
          instanceConnectionId: connection.instanceConnectionId,
          mastodonStatusId: targetPost.mastodonStatusId,
        },
      ],
    });
  });

  async function createConnection(input: {
    origin: string;
    key?: string;
    credentialSource?: "configured" | "dynamic";
  }) {
    const credentialSource = input.credentialSource ?? "configured";
    return repository.createOrGetMastodonInstanceConnection({
      instanceOrigin: input.origin,
      credentialSource,
      registrationKey: input.key ?? `connection-${randomUUID()}`,
      redirectUri: "https://app.test/api/auth/mastodon/callback",
      scopeSet: ["read:accounts", "read:statuses"],
      registrationVersion: "v1",
      clientId: credentialSource === "dynamic" ? "dynamic-client" : null,
      encryptedClientSecret:
        credentialSource === "dynamic" ? "v1.encrypted-secret" : null,
    });
  }

  it("keeps one active connection per origin under concurrent provisioning", async () => {
    const suffix = randomUUID();
    const input = {
      instanceOrigin: `https://${suffix}.instance.test`,
      credentialSource: "configured" as const,
      registrationKey: `configured-${suffix}`,
      redirectUri: "https://app.test/api/auth/mastodon/callback",
      scopeSet: ["read:accounts", "read:statuses"],
      registrationVersion: "v1",
    };

    const [first, second] = await Promise.all([
      repository.createOrGetMastodonInstanceConnection(input),
      repository.createOrGetMastodonInstanceConnection(input),
    ]);

    expect(second.instanceConnectionId).toBe(first.instanceConnectionId);
    expect(first).toMatchObject({
      credentialSource: "configured",
      clientId: null,
      encryptedClientSecret: null,
      status: "active",
    });
    await expect(
      database
        .select()
        .from(mastodonInstanceConnections)
        .where(
          eq(mastodonInstanceConnections.instanceOrigin, input.instanceOrigin),
        ),
    ).resolves.toHaveLength(1);
  });

  it("reconciles configured scope metadata in place without orphaning representations", async () => {
    const suffix = randomUUID();
    const origin = `https://${suffix}.configured.test`;
    const connection = await createConnection({
      origin,
      key: `configured-v1-${suffix}`,
    });
    const identity = await repository.upsertAccountIdentity({
      instanceConnectionId: connection.instanceConnectionId,
      mastodonAccountId: `account-${suffix}`,
      acct: `organizer@${suffix}.configured.test`,
      url: `${origin}/@organizer`,
    });
    if (identity.kind !== "resolved") {
      throw new Error("Configured identity did not resolve.");
    }

    const input = {
      instanceOrigin: origin,
      credentialSource: "configured" as const,
      registrationKey: `configured-v2-${suffix}`,
      redirectUri: "https://app.test/api/auth/mastodon/callback",
      scopeSet: [
        "read:accounts",
        "read:blocks",
        "read:favourites",
        "read:statuses",
      ],
      registrationVersion: "v2",
      lastValidatedAt: new Date("2026-07-23T00:00:00.000Z"),
    };
    const [first, second] = await Promise.all([
      repository.reconcileConfiguredMastodonInstanceConnection(input),
      repository.reconcileConfiguredMastodonInstanceConnection(input),
    ]);

    expect(first.instanceConnectionId).toBe(connection.instanceConnectionId);
    expect(second.instanceConnectionId).toBe(connection.instanceConnectionId);
    expect(first).toMatchObject({
      registrationKey: input.registrationKey,
      registrationVersion: "v2",
      scopeSet: input.scopeSet,
      status: "active",
    });
    const revalidatedAt = new Date("2026-07-23T01:00:00.000Z");
    await expect(
      repository.reconcileConfiguredMastodonInstanceConnection({
        ...input,
        lastValidatedAt: revalidatedAt,
      }),
    ).resolves.toMatchObject({
      instanceConnectionId: connection.instanceConnectionId,
      lastValidatedAt: revalidatedAt,
    });
    await expect(
      repository.findAccountRepresentationForConnection({
        accountId: identity.account.accountId,
        instanceConnectionId: connection.instanceConnectionId,
      }),
    ).resolves.toMatchObject({
      representation: { mastodonAccountId: `account-${suffix}` },
    });
    await expect(
      database
        .select()
        .from(mastodonInstanceConnections)
        .where(eq(mastodonInstanceConnections.instanceOrigin, origin)),
    ).resolves.toHaveLength(1);
  });

  it("converges concurrent representation upserts and attaches a later actor URI", async () => {
    const suffix = randomUUID();
    const origin = `https://${suffix}.account.test`;
    const connection = await createConnection({ origin });
    const input = {
      instanceConnectionId: connection.instanceConnectionId,
      mastodonAccountId: `account-${suffix}`,
      acct: `organizer@${suffix}.account.test`,
      url: `${origin}/@organizer`,
    };

    const [first, second] = await Promise.all([
      repository.upsertAccountIdentity(input),
      repository.upsertAccountIdentity(input),
    ]);
    expect(first.kind).toBe("resolved");
    expect(second.kind).toBe("resolved");
    if (first.kind !== "resolved" || second.kind !== "resolved") {
      throw new Error("Concurrent account identity did not resolve.");
    }
    expect(second.account.accountId).toBe(first.account.accountId);

    const actorUri = `${origin}/users/organizer`;
    const enriched = await repository.upsertAccountIdentity({
      ...input,
      canonicalActorUri: actorUri,
    });
    expect(enriched.kind).toBe("resolved");
    if (enriched.kind !== "resolved") {
      throw new Error("Account URI attachment did not resolve.");
    }
    expect(enriched.account).toMatchObject({
      accountId: first.account.accountId,
      canonicalActorUri: actorUri,
      fallbackIdentityKey: `mastodon-account:${origin}:${input.mastodonAccountId}`,
    });
    await expect(
      database
        .select()
        .from(accountRepresentations)
        .where(eq(accountRepresentations.accountId, first.account.accountId)),
    ).resolves.toHaveLength(1);
  });

  it("refuses to merge a canonical account with a different bound representation", async () => {
    const suffix = randomUUID();
    const firstOrigin = `https://${suffix}.first.test`;
    const secondOrigin = `https://${suffix}.second.test`;
    const [firstConnection, secondConnection] = await Promise.all([
      createConnection({ origin: firstOrigin }),
      createConnection({ origin: secondOrigin }),
    ]);
    const actorUri = `${firstOrigin}/users/organizer`;
    const canonical = await repository.upsertAccountIdentity({
      instanceConnectionId: firstConnection.instanceConnectionId,
      mastodonAccountId: `first-${suffix}`,
      canonicalActorUri: actorUri,
      acct: `organizer@${suffix}.first.test`,
    });
    const represented = await repository.upsertAccountIdentity({
      instanceConnectionId: secondConnection.instanceConnectionId,
      mastodonAccountId: `second-${suffix}`,
      acct: `different@${suffix}.second.test`,
    });
    expect(canonical.kind).toBe("resolved");
    expect(represented.kind).toBe("resolved");

    await expect(
      repository.upsertAccountIdentity({
        instanceConnectionId: secondConnection.instanceConnectionId,
        mastodonAccountId: `second-${suffix}`,
        canonicalActorUri: actorUri,
        acct: `organizer@${suffix}.first.test`,
      }),
    ).resolves.toEqual({
      kind: "identity_conflict",
      reason: "canonical_representation_conflict",
    });
  });

  it("binds a target representation once and attaches a later status URI", async () => {
    const suffix = randomUUID();
    const origin = `https://${suffix}.status.test`;
    const connection = await createConnection({ origin });
    const account = await repository.upsertAccountIdentity({
      instanceConnectionId: connection.instanceConnectionId,
      mastodonAccountId: `account-${suffix}`,
      acct: `organizer@${suffix}.status.test`,
    });
    if (account.kind !== "resolved") {
      throw new Error("Target author identity did not resolve.");
    }
    const input = {
      instanceConnectionId: connection.instanceConnectionId,
      mastodonStatusId: `status-${suffix}`,
      url: `${origin}/@organizer/1`,
      visibility: "public" as const,
      authorAccountId: account.account.accountId,
      contentSnapshot: "Giveaway",
    };
    const first = await repository.upsertTargetPostIdentity(input);
    expect(first.kind).toBe("resolved");
    if (first.kind !== "resolved") {
      throw new Error("Target identity did not resolve.");
    }
    const statusUri = `${origin}/users/organizer/statuses/1`;
    const enriched = await repository.upsertTargetPostIdentity({
      ...input,
      canonicalStatusUri: statusUri,
    });
    expect(enriched.kind).toBe("resolved");
    if (enriched.kind !== "resolved") {
      throw new Error("Target URI attachment did not resolve.");
    }
    expect(enriched.targetPost).toMatchObject({
      targetPostId: first.targetPost.targetPostId,
      canonicalStatusUri: statusUri,
      fallbackIdentityKey: `mastodon-status:${origin}:${input.mastodonStatusId}`,
    });
    await expect(
      database
        .select()
        .from(targetPostRepresentations)
        .where(
          eq(
            targetPostRepresentations.targetPostId,
            first.targetPost.targetPostId,
          ),
        ),
    ).resolves.toHaveLength(1);
  });

  it("atomically binds an exact source, converges duplicates, and enriches canonical URIs", async () => {
    const suffix = randomUUID();
    const { account, targetPost } = await createOrganizerAndPost(suffix);
    const sourceOrigin = `https://${suffix}.source.test`;
    const sourceConnection = await createConnection({ origin: sourceOrigin });
    const input = {
      instanceConnectionId: sourceConnection.instanceConnectionId,
      account: {
        accountId: account.accountId,
        mastodonAccountId: `source-account-${suffix}`,
      },
      targetPost: {
        targetPostId: targetPost.targetPostId,
        mastodonStatusId: `source-status-${suffix}`,
      },
    };

    const link = await repository.createCreationLink({
      targetPostId: targetPost.targetPostId,
      organizerAccountId: account.accountId,
      instanceConnectionId: sourceConnection.instanceConnectionId,
      tokenDigest: `unbound-link-${suffix}`,
      encryptedToken: "v1.unbound-link",
      expiresAt: new Date("2030-01-02T00:00:00.000Z"),
    });
    expect(link.instanceConnectionId).toBe(
      sourceConnection.instanceConnectionId,
    );

    const [first, second] = await Promise.all([
      repository.bindResolvedInstanceRepresentations(input),
      repository.bindResolvedInstanceRepresentations(input),
    ]);
    expect(first.kind).toBe("resolved");
    expect(second.kind).toBe("resolved");
    const actorUri = `${sourceOrigin}/users/organizer`;
    const statusUri = `${sourceOrigin}/users/organizer/statuses/1`;
    const enriched = await repository.bindResolvedInstanceRepresentations({
      ...input,
      account: {
        ...input.account,
        canonicalActorUri: actorUri,
        acct: `organizer@${suffix}.source.test`,
        url: `${sourceOrigin}/@organizer`,
      },
      targetPost: { ...input.targetPost, canonicalStatusUri: statusUri },
    });
    expect(enriched.kind).toBe("resolved");
    if (enriched.kind !== "resolved") {
      throw new Error("Exact source enrichment did not resolve.");
    }
    expect(enriched.organizer.account).toMatchObject({
      accountId: account.accountId,
      canonicalActorUri: actorUri,
      acct: `organizer@${suffix}.source.test`,
      url: `${sourceOrigin}/@organizer`,
    });
    expect(enriched.target.targetPost).toMatchObject({
      targetPostId: targetPost.targetPostId,
      canonicalStatusUri: statusUri,
    });

    const [sourceAccounts, sourceTargets] = await Promise.all([
      database
        .select()
        .from(accountRepresentations)
        .where(
          eq(
            accountRepresentations.instanceConnectionId,
            sourceConnection.instanceConnectionId,
          ),
        ),
      database
        .select()
        .from(targetPostRepresentations)
        .where(
          eq(
            targetPostRepresentations.instanceConnectionId,
            sourceConnection.instanceConnectionId,
          ),
        ),
    ]);
    expect(sourceAccounts).toHaveLength(1);
    expect(sourceTargets).toHaveLength(1);
  });

  it("refuses exact-source representation, canonical, and author rebinding", async () => {
    const suffix = randomUUID();
    const first = await createOrganizerAndPost(`first-${suffix}`);
    const second = await createOrganizerAndPost(`second-${suffix}`);
    const sourceOrigin = `https://${suffix}.collision.test`;
    const sourceConnection = await createConnection({ origin: sourceOrigin });
    const actorUri = `${sourceOrigin}/users/organizer`;
    const statusUri = `${sourceOrigin}/users/organizer/statuses/1`;
    const firstInput = {
      instanceConnectionId: sourceConnection.instanceConnectionId,
      account: {
        accountId: first.account.accountId,
        mastodonAccountId: `source-account-${suffix}`,
        canonicalActorUri: actorUri,
      },
      targetPost: {
        targetPostId: first.targetPost.targetPostId,
        mastodonStatusId: `source-status-${suffix}`,
        canonicalStatusUri: statusUri,
      },
    };
    await expect(
      repository.bindResolvedInstanceRepresentations(firstInput),
    ).resolves.toMatchObject({ kind: "resolved" });

    await expect(
      repository.bindResolvedInstanceRepresentations({
        ...firstInput,
        account: {
          ...firstInput.account,
          accountId: second.account.accountId,
        },
        targetPost: {
          ...firstInput.targetPost,
          targetPostId: second.targetPost.targetPostId,
        },
      }),
    ).resolves.toEqual({
      kind: "identity_conflict",
      reason: "canonical_representation_conflict",
    });
    await expect(
      repository.bindResolvedInstanceRepresentations({
        ...firstInput,
        account: {
          accountId: second.account.accountId,
          mastodonAccountId: `other-account-${suffix}`,
        },
        targetPost: {
          targetPostId: first.targetPost.targetPostId,
          mastodonStatusId: `other-status-${suffix}`,
        },
      }),
    ).resolves.toEqual({
      kind: "identity_conflict",
      reason: "target_author_mismatch",
    });
  });
});

describe("connection-bound organizer persistence", () => {
  it("does not invent canonical URIs", async () => {
    const { account, targetPost } = await createOrganizerAndPost();

    expect(account).toMatchObject({
      canonicalActorUri: null,
    });
    expect(targetPost).toMatchObject({
      canonicalStatusUri: null,
    });
  });

  it("converges alternate local representations on canonical actor and status URIs", async () => {
    const suffix = randomUUID();
    const actorUri = `https://organizer.test/users/${suffix}`;
    const statusUri = `${actorUri}/statuses/1`;
    const firstAccount = await upsertTestAccount({
      instanceOrigin: "https://bot.test",
      mastodonAccountId: `bot-copy-${suffix}`,
      canonicalActorUri: actorUri,
      acct: `organizer@organizer.test`,
      url: `https://organizer.test/@organizer`,
    });
    const alternateAccount = await upsertTestAccount({
      instanceOrigin: "https://other.test",
      mastodonAccountId: `other-copy-${suffix}`,
      canonicalActorUri: actorUri,
      acct: `organizer@organizer.test`,
      url: `https://organizer.test/@organizer`,
    });
    expect(alternateAccount.accountId).toBe(firstAccount.accountId);

    const firstTarget = await upsertTestTargetPost({
      instanceOrigin: "https://bot.test",
      mastodonStatusId: `bot-status-${suffix}`,
      canonicalStatusUri: statusUri,
      url: `https://organizer.test/@organizer/1`,
      visibility: "public",
      authorAccountId: firstAccount.accountId,
      contentSnapshot: "Giveaway",
    });
    const alternateTarget = await upsertTestTargetPost({
      instanceOrigin: "https://other.test",
      mastodonStatusId: `other-status-${suffix}`,
      canonicalStatusUri: statusUri,
      url: `https://organizer.test/@organizer/1`,
      visibility: "public",
      authorAccountId: firstAccount.accountId,
      contentSnapshot: "Giveaway",
    });
    expect(alternateTarget.targetPostId).toBe(firstTarget.targetPostId);
  });

  it("reuses one encrypted instance connection under concurrent insertion", async () => {
    const suffix = randomUUID();
    const input = {
      registrationKey: `registration-${suffix}`,
      instanceOrigin: "https://organizer.test",
      redirectUri: "https://app.test/api/auth/mastodon/callback",
      scopeSet: ["read:accounts", "read:search"],
      registrationVersion: "v1",
      clientId: `client-${suffix}`,
      encryptedClientSecret: "v1.encrypted-client-secret",
    };

    const [first, second] = await Promise.all([
      repository.createOrGetMastodonInstanceConnection({
        ...input,
        credentialSource: "dynamic",
      }),
      repository.createOrGetMastodonInstanceConnection({
        ...input,
        credentialSource: "dynamic",
      }),
    ]);
    expect(second.instanceConnectionId).toBe(first.instanceConnectionId);
    const rows = await database
      .select()
      .from(mastodonInstanceConnections)
      .where(
        eq(mastodonInstanceConnections.registrationKey, input.registrationKey),
      );
    expect(rows).toHaveLength(1);
  });

  it("atomically binds a dynamic-connection event and schedules its T-24 health check", async () => {
    const suffix = randomUUID();
    const remoteOrigin = "https://organizer.test";
    const account = await upsertTestAccount({
      instanceOrigin: "https://bot.test",
      mastodonAccountId: `bot-copy-${suffix}`,
      canonicalActorUri: `${remoteOrigin}/users/organizer-${suffix}`,
      acct: `organizer-${suffix}@organizer.test`,
    });
    const targetPost = await upsertTestTargetPost({
      instanceOrigin: "https://bot.test",
      mastodonStatusId: `bot-status-${suffix}`,
      canonicalStatusUri: `${remoteOrigin}/users/organizer-${suffix}/statuses/1`,
      url: `${remoteOrigin}/@organizer-${suffix}/1`,
      visibility: "public",
      authorAccountId: account.accountId,
      contentSnapshot: "Remote giveaway",
    });
    const connection = await repository.createOrGetMastodonInstanceConnection({
      instanceOrigin: remoteOrigin,
      credentialSource: "dynamic",
      registrationKey: `instance-connection-${suffix}`,
      redirectUri: "https://app.test/api/auth/mastodon/callback",
      scopeSet: ["read:accounts", "read:statuses"],
      registrationVersion: "v1",
      clientId: `client-${suffix}`,
      encryptedClientSecret: "v1.encrypted-client-secret",
    });
    const binding = await repository.bindResolvedInstanceRepresentations({
      instanceConnectionId: connection.instanceConnectionId,
      account: {
        accountId: account.accountId,
        mastodonAccountId: `home-account-${suffix}`,
        canonicalActorUri: `${remoteOrigin}/users/organizer-${suffix}`,
      },
      targetPost: {
        targetPostId: targetPost.targetPostId,
        mastodonStatusId: `home-status-${suffix}`,
        canonicalStatusUri: `${remoteOrigin}/users/organizer-${suffix}/statuses/1`,
      },
    });
    expect(binding.kind).toBe("resolved");
    const link = await repository.createCreationLink({
      targetPostId: targetPost.targetPostId,
      organizerAccountId: account.accountId,
      instanceConnectionId: connection.instanceConnectionId,
      tokenDigest: `digest-${suffix}`,
      encryptedToken: "v1.encrypted-link-token",
      expiresAt: new Date("2030-01-03T00:00:00.000Z"),
    });
    const now = new Date("2030-01-01T00:00:00.000Z");
    const deadlineAt = new Date("2030-01-02T01:00:00.000Z");

    const created = await repository.createEventWithAuthorization({
      creationLinkId: link.creationLinkId,
      instanceConnectionId: connection.instanceConnectionId,
      publicId: `remote-${suffix}`,
      deadlineAt,
      authorizationCheckLeadTimeMs: 2 * 60 * 60 * 1_000,
      displayTimezone: "Asia/Shanghai",
      winnerCount: 1,
      eligibilityRule: "favorite_only",
      scopeSet: ["read:accounts", "read:statuses"],
      encryptedCredential: "v1.remote-token",
      closeTaskIdempotencyKey: `close-${suffix}`,
      eventPublicationTaskIdempotencyKey: `publish-${suffix}`,
      now,
    });

    expect(
      await repository.findEventAuthorization(created.event.eventId),
    ).toMatchObject({
      instanceConnectionId: connection.instanceConnectionId,
      encryptedCredential: "v1.remote-token",
    });
    const tasks = await jobQueue.findJobs(LUCKY_MASTODON_PRIMARY_QUEUE, {
      key: `check_event_authorization:${created.event.eventId}`,
    });
    expect(tasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          data: expect.objectContaining({
            taskType: "check_event_authorization",
          }),
          startAfter: new Date("2030-01-01T23:00:00.000Z"),
        }),
      ]),
    );
  });

  it("schedules an exact custom health boundary for a configured connection", async () => {
    const suffix = randomUUID();
    const { account, targetPost, connection } =
      await createOrganizerAndPost(suffix);
    const now = new Date("2030-01-01T00:00:00.000Z");
    const link = await repository.createCreationLink({
      targetPostId: targetPost.targetPostId,
      organizerAccountId: account.accountId,
      instanceConnectionId: connection.instanceConnectionId,
      tokenDigest: `configured-boundary-${suffix}`,
      encryptedToken: "v1.encrypted-link-token",
      expiresAt: new Date("2030-01-02T00:01:00.000Z"),
    });
    const created = await repository.createEventWithAuthorization({
      creationLinkId: link.creationLinkId,
      instanceConnectionId: connection.instanceConnectionId,
      publicId: `configured-boundary-${suffix}`,
      deadlineAt: new Date("2030-01-01T01:00:00.000Z"),
      authorizationCheckLeadTimeMs: 60 * 60 * 1_000,
      displayTimezone: "UTC",
      winnerCount: 1,
      eligibilityRule: "favorite_only",
      scopeSet: ["read:accounts", "read:statuses"],
      encryptedCredential: "v1.configured-token",
      closeTaskIdempotencyKey: `configured-close-${suffix}`,
      eventPublicationTaskIdempotencyKey: `configured-publish-${suffix}`,
      now,
    });

    await expect(
      jobQueue.findJobs(LUCKY_MASTODON_PRIMARY_QUEUE, {
        key: `check_event_authorization:${created.event.eventId}`,
      }),
    ).resolves.toEqual([
      expect.objectContaining({
        data: expect.objectContaining({
          taskType: "check_event_authorization",
        }),
        startAfter: now,
      }),
    ]);
  });

  it("omits the authorization check when the event is shorter than the configured lead time", async () => {
    const suffix = randomUUID();
    const { account, targetPost, connection } =
      await createOrganizerAndPost(suffix);
    const now = new Date("2030-01-01T00:00:00.000Z");
    const link = await repository.createCreationLink({
      targetPostId: targetPost.targetPostId,
      organizerAccountId: account.accountId,
      instanceConnectionId: connection.instanceConnectionId,
      tokenDigest: `configured-short-${suffix}`,
      encryptedToken: "v1.encrypted-link-token",
      expiresAt: new Date("2030-01-02T00:01:00.000Z"),
    });
    const created = await repository.createEventWithAuthorization({
      creationLinkId: link.creationLinkId,
      instanceConnectionId: connection.instanceConnectionId,
      publicId: `configured-short-${suffix}`,
      deadlineAt: new Date("2030-01-01T01:00:00.000Z"),
      authorizationCheckLeadTimeMs: 2 * 60 * 60 * 1_000,
      displayTimezone: "UTC",
      winnerCount: 1,
      eligibilityRule: "favorite_only",
      scopeSet: ["read:accounts", "read:statuses"],
      encryptedCredential: "v1.configured-token",
      closeTaskIdempotencyKey: `configured-short-close-${suffix}`,
      eventPublicationTaskIdempotencyKey: `configured-short-publish-${suffix}`,
      now,
    });

    await expect(
      jobQueue.findJobs(LUCKY_MASTODON_PRIMARY_QUEUE, {
        key: `check_event_authorization:${created.event.eventId}`,
      }),
    ).resolves.toEqual([]);
  });

  it("enforces credential state and deletes ciphertext idempotently", async () => {
    const { event } = await createEvent();
    await expect(
      database
        .update(eventAuthorizations)
        .set({ encryptedCredential: null })
        .where(eq(eventAuthorizations.eventId, event.eventId)),
    ).rejects.toThrow();

    await expect(
      repository.markEventAuthorizationCleanupPending(event.eventId),
    ).resolves.toBe(true);
    await expect(
      repository.deleteEventAuthorizationCredential({
        eventId: event.eventId,
        outcomeCode: "revocation_unconfirmed",
        attemptedAt: new Date("2030-01-01T02:00:00.000Z"),
      }),
    ).resolves.toBe(true);
    await expect(
      repository.deleteEventAuthorizationCredential({
        eventId: event.eventId,
        outcomeCode: "revocation_unconfirmed",
        attemptedAt: new Date("2030-01-01T02:01:00.000Z"),
      }),
    ).resolves.toBe(true);
    expect(
      await repository.findEventAuthorization(event.eventId),
    ).toMatchObject({
      credentialState: "deleted",
      encryptedCredential: null,
      revocationOutcomeCode: "revocation_unconfirmed",
    });
  });

  it("creates at most one renewal link and replaces authorization once", async () => {
    const { account, event, connection } = await createEvent();
    const suffix = randomUUID();
    const renewalInput = {
      eventId: event.eventId,
      organizerAccountId: account.accountId,
      instanceConnectionId: connection.instanceConnectionId,
      tokenDigest: `renewal-${suffix}`,
      encryptedToken: "v1.encrypted-renewal-token",
      expiresAt: new Date("2030-01-01T00:30:00.000Z"),
      publicationTaskRunAt: new Date("2030-01-01T00:00:00.000Z"),
    };
    const first =
      await repository.createOrGetAuthorizationRenewalLink(renewalInput);
    const second = await repository.createOrGetAuthorizationRenewalLink({
      ...renewalInput,
      tokenDigest: `ignored-${suffix}`,
    });
    expect(second.renewalLinkId).toBe(first.renewalLinkId);
    await expect(
      jobQueue.findJobs(LUCKY_MASTODON_PRIMARY_QUEUE, {
        key: `publish_authorization_renewal:${first.renewalLinkId}`,
      }),
    ).resolves.toHaveLength(1);
    const replacements = await Promise.all([
      repository.replaceEventAuthorizationFromRenewal({
        tokenDigest: renewalInput.tokenDigest,
        organizerAccountId: account.accountId,
        instanceConnectionId: connection.instanceConnectionId,
        encryptedCredential: "v1.replacement",
        scopeSet: ["read:accounts"],
        now: new Date("2030-01-01T00:10:00.000Z"),
      }),
      repository.replaceEventAuthorizationFromRenewal({
        tokenDigest: renewalInput.tokenDigest,
        organizerAccountId: account.accountId,
        instanceConnectionId: connection.instanceConnectionId,
        encryptedCredential: "v1.replayed",
        scopeSet: ["read:accounts"],
        now: new Date("2030-01-01T00:11:00.000Z"),
      }),
    ]);
    expect(replacements.sort()).toEqual([false, true]);
    expect(
      await database
        .select()
        .from(authorizationRenewalLinks)
        .where(eq(authorizationRenewalLinks.eventId, event.eventId)),
    ).toHaveLength(1);
  });
});

describe("event creation transaction", () => {
  it("stores authorization only alongside the unique created event", async () => {
    const suffix = randomUUID();
    const { account, targetPost, connection } =
      await createOrganizerAndPost(suffix);
    const link = await repository.createCreationLink({
      targetPostId: targetPost.targetPostId,
      organizerAccountId: account.accountId,
      instanceConnectionId: connection.instanceConnectionId,
      tokenDigest: `digest-${suffix}`,
      encryptedToken: "v1.encrypted-link-token",
      expiresAt: new Date("2030-01-02T00:00:00.000Z"),
    });

    expect(
      await database.select().from(eventAuthorizations),
    ).not.toContainEqual(
      expect.objectContaining({ organizerAccountId: account.accountId }),
    );

    const result = await repository.createEventWithAuthorization({
      creationLinkId: link.creationLinkId,
      instanceConnectionId: connection.instanceConnectionId,
      publicId: `public-${suffix}`,
      deadlineAt: new Date("2030-01-01T01:00:00.000Z"),
      authorizationCheckLeadTimeMs: DEFAULT_AUTHORIZATION_CHECK_LEAD_TIME_MS,
      displayTimezone: "Asia/Shanghai",
      winnerCount: 2,
      eligibilityRule: "favorite_only",
      scopeSet: ["read:accounts", "read:statuses", "read:favourites"],
      encryptedCredential: "v1.encrypted",
      closeTaskIdempotencyKey: `close-${suffix}`,
      eventPublicationTaskIdempotencyKey: `event-publication-${suffix}`,
      now: new Date("2030-01-01T00:00:00.000Z"),
    });
    expect(result.kind).toBe("created");
    const event = result.event;

    const authorizations = await database
      .select()
      .from(eventAuthorizations)
      .where(eq(eventAuthorizations.eventId, event.eventId));
    expect(authorizations).toHaveLength(1);
    expect(authorizations[0]?.encryptedCredential).toBe("v1.encrypted");
    expect(authorizations[0]?.instanceConnectionId).toBe(
      connection.instanceConnectionId,
    );

    await expect(
      repository.createEventWithAuthorization({
        creationLinkId: link.creationLinkId,
        instanceConnectionId: connection.instanceConnectionId,
        publicId: `duplicate-${suffix}`,
        deadlineAt: new Date("2030-01-01T01:00:00.000Z"),
        authorizationCheckLeadTimeMs: DEFAULT_AUTHORIZATION_CHECK_LEAD_TIME_MS,
        displayTimezone: "Asia/Shanghai",
        winnerCount: 2,
        eligibilityRule: "favorite_only",
        scopeSet: ["read:accounts"],
        encryptedCredential: "must-not-persist",
        closeTaskIdempotencyKey: `duplicate-close-${suffix}`,
        eventPublicationTaskIdempotencyKey: `duplicate-event-publication-${suffix}`,
        now: new Date("2030-01-01T00:05:00.000Z"),
      }),
    ).resolves.toMatchObject({
      kind: "already_created",
      event: { eventId: event.eventId, publicId: event.publicId },
    });

    const events = await database
      .select()
      .from(publicGiveaways)
      .where(eq(publicGiveaways.targetPostId, targetPost.targetPostId));
    expect(events).toHaveLength(1);
  });

  it("serializes concurrent confirmations into one created and one already-created result", async () => {
    const suffix = randomUUID();
    const { account, targetPost, connection } =
      await createOrganizerAndPost(suffix);
    const link = await repository.createCreationLink({
      targetPostId: targetPost.targetPostId,
      organizerAccountId: account.accountId,
      instanceConnectionId: connection.instanceConnectionId,
      tokenDigest: `concurrent-digest-${suffix}`,
      encryptedToken: "v1.encrypted-link-token",
      expiresAt: new Date("2030-01-02T00:00:00.000Z"),
    });
    const createInput = (variant: "first" | "second") => ({
      creationLinkId: link.creationLinkId,
      instanceConnectionId: connection.instanceConnectionId,
      publicId: `${variant}-public-${suffix}`,
      title: `${variant} title`,
      deadlineAt: new Date(
        variant === "first"
          ? "2030-01-01T01:00:00.000Z"
          : "2030-01-01T02:00:00.000Z",
      ),
      authorizationCheckLeadTimeMs: DEFAULT_AUTHORIZATION_CHECK_LEAD_TIME_MS,
      displayTimezone: variant === "first" ? "Asia/Shanghai" : "UTC",
      winnerCount: variant === "first" ? 1 : 20,
      eligibilityRule: "favorite_only" as const,
      scopeSet: [variant],
      encryptedCredential: `credential-${variant}`,
      closeTaskIdempotencyKey: `close-${variant}-${suffix}`,
      eventPublicationTaskIdempotencyKey: `publish-${variant}-${suffix}`,
      now: new Date("2030-01-01T00:00:00.000Z"),
    });

    const results = await Promise.all([
      repository.createEventWithAuthorization(createInput("first")),
      repository.createEventWithAuthorization(createInput("second")),
    ]);
    expect(results.map((result) => result.kind).sort()).toEqual([
      "already_created",
      "created",
    ]);
    expect(new Set(results.map((result) => result.event.eventId)).size).toBe(1);

    const created = results.find((result) => result.kind === "created");
    expect(created).toBeDefined();
    const storedEvent = created?.event;
    if (!storedEvent) {
      throw new Error("Expected a created event result.");
    }
    const winningVariant = storedEvent.publicId.startsWith("first-")
      ? "first"
      : "second";
    const expectedInput = createInput(winningVariant);
    expect(storedEvent).toMatchObject({
      publicId: expectedInput.publicId,
      title: expectedInput.title,
      deadlineAt: expectedInput.deadlineAt,
      displayTimezone: expectedInput.displayTimezone,
      winnerCount: expectedInput.winnerCount,
      eligibilityRules: ["favorite"],
      candidatePolicyVersion: "legacy_favorite_v1",
      boundBotAccountId: null,
    });

    const [events, authorizations, tasks] = await Promise.all([
      database
        .select()
        .from(publicGiveaways)
        .where(eq(publicGiveaways.targetPostId, targetPost.targetPostId)),
      database
        .select()
        .from(eventAuthorizations)
        .where(eq(eventAuthorizations.eventId, storedEvent.eventId)),
      findEventJobs(storedEvent.eventId),
    ]);
    expect(events).toHaveLength(1);
    expect(authorizations).toHaveLength(1);
    expect(authorizations[0]).toMatchObject({
      encryptedCredential: expectedInput.encryptedCredential,
      scopeSet: expectedInput.scopeSet,
    });
    expect(tasks.map((task) => task.data.taskType).sort()).toEqual([
      "close_public_giveaway",
      "publish_event_notification",
    ]);
  });

  it("requires authorization material only for the first creation", async () => {
    const suffix = randomUUID();
    const { account, targetPost, connection } =
      await createOrganizerAndPost(suffix);
    const link = await repository.createCreationLink({
      targetPostId: targetPost.targetPostId,
      organizerAccountId: account.accountId,
      instanceConnectionId: connection.instanceConnectionId,
      tokenDigest: `missing-authorization-${suffix}`,
      encryptedToken: "v1.encrypted-link-token",
      expiresAt: new Date("2030-01-02T00:00:00.000Z"),
    });

    await expect(
      repository.createEventWithAuthorization({
        creationLinkId: link.creationLinkId,
        instanceConnectionId: connection.instanceConnectionId,
        publicId: `missing-authorization-${suffix}`,
        deadlineAt: new Date("2030-01-01T01:00:00.000Z"),
        authorizationCheckLeadTimeMs: DEFAULT_AUTHORIZATION_CHECK_LEAD_TIME_MS,
        displayTimezone: "UTC",
        winnerCount: 1,
        eligibilityRule: "favorite_only",
        scopeSet: [],
        encryptedCredential: "",
        closeTaskIdempotencyKey: `missing-authorization-close-${suffix}`,
        eventPublicationTaskIdempotencyKey: `missing-authorization-publish-${suffix}`,
        now: new Date("2030-01-01T00:00:00.000Z"),
      }),
    ).rejects.toThrow("CREATION_AUTHORIZATION_REQUIRED");
    await expect(
      repository.findCreationLink(link.creationLinkId),
    ).resolves.toMatchObject({ usedAt: null });
  });

  it("refuses confirmation through a connection other than the link binding", async () => {
    const suffix = randomUUID();
    const { account, targetPost, connection } =
      await createOrganizerAndPost(suffix);
    const otherConnection =
      await repository.createOrGetMastodonInstanceConnection({
        instanceOrigin: `https://${suffix}.other.test`,
        credentialSource: "configured",
        registrationKey: `other-confirmation-${suffix}`,
        redirectUri: "https://app.test/api/auth/mastodon/callback",
        scopeSet: ["read:accounts", "read:statuses"],
        registrationVersion: "v1",
      });
    const link = await repository.createCreationLink({
      targetPostId: targetPost.targetPostId,
      organizerAccountId: account.accountId,
      instanceConnectionId: connection.instanceConnectionId,
      tokenDigest: `connection-mismatch-${suffix}`,
      encryptedToken: "v1.encrypted-link-token",
      expiresAt: new Date("2030-01-02T00:00:00.000Z"),
    });

    await expect(
      repository.createEventWithAuthorization({
        creationLinkId: link.creationLinkId,
        instanceConnectionId: otherConnection.instanceConnectionId,
        publicId: `connection-mismatch-${suffix}`,
        deadlineAt: new Date("2030-01-01T01:00:00.000Z"),
        authorizationCheckLeadTimeMs: DEFAULT_AUTHORIZATION_CHECK_LEAD_TIME_MS,
        displayTimezone: "UTC",
        winnerCount: 1,
        eligibilityRule: "favorite_only",
        scopeSet: ["read:statuses"],
        encryptedCredential: "must-not-persist",
        closeTaskIdempotencyKey: `connection-mismatch-close-${suffix}`,
        eventPublicationTaskIdempotencyKey: `connection-mismatch-publish-${suffix}`,
        now: new Date("2030-01-01T00:00:00.000Z"),
      }),
    ).rejects.toThrow("CREATION_AUTHORIZATION_BINDING_INVALID");
    await expect(
      repository.findCreationLink(link.creationLinkId),
    ).resolves.toMatchObject({
      usedAt: null,
    });
  });

  it("returns the committed event on a changed-payload retry without replacing credentials or tasks", async () => {
    const suffix = randomUUID();
    const { account, targetPost, connection } =
      await createOrganizerAndPost(suffix);
    const link = await repository.createCreationLink({
      targetPostId: targetPost.targetPostId,
      organizerAccountId: account.accountId,
      instanceConnectionId: connection.instanceConnectionId,
      tokenDigest: `retry-digest-${suffix}`,
      encryptedToken: "v1.encrypted-link-token",
      expiresAt: new Date("2030-01-02T00:00:00.000Z"),
    });
    const first = await repository.createEventWithAuthorization({
      creationLinkId: link.creationLinkId,
      instanceConnectionId: connection.instanceConnectionId,
      publicId: `original-${suffix}`,
      title: "Original title",
      deadlineAt: new Date("2030-01-01T01:00:00.000Z"),
      authorizationCheckLeadTimeMs: DEFAULT_AUTHORIZATION_CHECK_LEAD_TIME_MS,
      displayTimezone: "Asia/Shanghai",
      winnerCount: 2,
      eligibilityRule: "favorite_only",
      scopeSet: ["original-scope"],
      encryptedCredential: "original-credential",
      closeTaskIdempotencyKey: `original-close-${suffix}`,
      eventPublicationTaskIdempotencyKey: `original-publish-${suffix}`,
      now: new Date("2030-01-01T00:00:00.000Z"),
    });
    const retry = await repository.createEventWithAuthorization({
      creationLinkId: link.creationLinkId,
      instanceConnectionId: connection.instanceConnectionId,
      publicId: `changed-${suffix}`,
      title: "Changed title",
      deadlineAt: new Date("2030-01-01T03:00:00.000Z"),
      authorizationCheckLeadTimeMs: DEFAULT_AUTHORIZATION_CHECK_LEAD_TIME_MS,
      displayTimezone: "UTC",
      winnerCount: 20,
      eligibilityRule: "favorite_only",
      scopeSet: ["changed-scope"],
      encryptedCredential: "changed-credential",
      closeTaskIdempotencyKey: `changed-close-${suffix}`,
      eventPublicationTaskIdempotencyKey: `changed-publish-${suffix}`,
      now: new Date("2030-01-01T00:05:00.000Z"),
    });

    expect(first.kind).toBe("created");
    expect(retry).toEqual({ kind: "already_created", event: first.event });
    const [authorization] = await database
      .select()
      .from(eventAuthorizations)
      .where(eq(eventAuthorizations.eventId, first.event.eventId));
    expect(authorization).toMatchObject({
      encryptedCredential: "original-credential",
      scopeSet: ["original-scope"],
    });
    const tasks = await findEventJobs(first.event.eventId);
    expect(tasks).toHaveLength(2);
    expect(tasks.map((task) => task.data.taskType).sort()).toEqual([
      "close_public_giveaway",
      "publish_event_notification",
    ]);
  });

  it("fails closed when a used creation link has no associated event", async () => {
    const suffix = randomUUID();
    const { account, targetPost, connection } =
      await createOrganizerAndPost(suffix);
    const link = await repository.createCreationLink({
      targetPostId: targetPost.targetPostId,
      organizerAccountId: account.accountId,
      instanceConnectionId: connection.instanceConnectionId,
      tokenDigest: `orphan-digest-${suffix}`,
      encryptedToken: "v1.encrypted-link-token",
      expiresAt: new Date("2030-01-02T00:00:00.000Z"),
    });
    await database
      .update(creationLinks)
      .set({ usedAt: new Date("2030-01-01T00:00:00.000Z") })
      .where(eq(creationLinks.creationLinkId, link.creationLinkId));

    await expect(
      repository.createEventWithAuthorization({
        creationLinkId: link.creationLinkId,
        instanceConnectionId: connection.instanceConnectionId,
        publicId: `orphan-${suffix}`,
        deadlineAt: new Date("2030-01-01T01:00:00.000Z"),
        authorizationCheckLeadTimeMs: DEFAULT_AUTHORIZATION_CHECK_LEAD_TIME_MS,
        displayTimezone: "UTC",
        winnerCount: 1,
        eligibilityRule: "favorite_only",
        scopeSet: ["read:statuses"],
        encryptedCredential: "must-not-persist",
        closeTaskIdempotencyKey: `orphan-close-${suffix}`,
        eventPublicationTaskIdempotencyKey: `orphan-publish-${suffix}`,
        now: new Date("2030-01-01T00:05:00.000Z"),
      }),
    ).rejects.toThrow("CREATION_LINK_INTEGRITY_ERROR");
  });

  it("keeps ingestion conflicts idempotent and returns null for missing records", async () => {
    const suffix = randomUUID();
    const { account, targetPost, connection } =
      await createOrganizerAndPost(suffix);
    const lastSeenAt = new Date("2030-01-01T00:10:00.000Z");

    const updatedAccount = await upsertTestAccount({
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
    await expect(
      repository.findAccount(account.accountId),
    ).resolves.toMatchObject({
      accountId: updatedAccount.accountId,
      acct: updatedAccount.acct,
      lastSeenAt: updatedAccount.lastSeenAt,
    });
    await expect(repository.findAccount(randomUUID())).resolves.toBeNull();

    const updatedTargetPost = await upsertTestTargetPost({
      instanceOrigin: targetPost.instanceOrigin,
      mastodonStatusId: targetPost.mastodonStatusId,
      url: `https://social.test/@updated/${suffix}`,
      visibility: "unlisted",
      authorAccountId: account.accountId,
      contentSnapshot: "Updated giveaway post",
    });
    expect(updatedTargetPost).toMatchObject({
      targetPostId: targetPost.targetPostId,
      contentSnapshot: "Giveaway post",
      visibility: "public",
    });
    await expect(
      repository.findTargetPost(targetPost.targetPostId),
    ).resolves.toMatchObject({
      targetPostId: updatedTargetPost.targetPostId,
      contentSnapshot: updatedTargetPost.contentSnapshot,
      visibility: updatedTargetPost.visibility,
    });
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
      instanceConnectionId: connection.instanceConnectionId,
      tokenDigest: `link-${suffix}`,
      encryptedToken: "v1.first",
      expiresAt: new Date("2030-01-02T00:00:00.000Z"),
    });
    const duplicateLink = await repository.createCreationLink({
      targetPostId: targetPost.targetPostId,
      organizerAccountId: account.accountId,
      instanceConnectionId: connection.instanceConnectionId,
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

describe("assisted-creation persistence", () => {
  it("keeps source snapshots immutable while defaulting attempt counts", async () => {
    const suffix = randomUUID();
    const { account, targetPost, connection } =
      await createOrganizerAndPost(suffix);
    expect(targetPost).toMatchObject({
      contentWarningSnapshot: "",
      publishedAt: null,
    });

    const publishedAt = new Date("2026-07-18T08:00:00.000Z");
    const updated = await upsertTestTargetPost({
      instanceOrigin: targetPost.instanceOrigin,
      mastodonStatusId: targetPost.mastodonStatusId,
      url: targetPost.url,
      visibility: "unlisted",
      authorAccountId: account.accountId,
      contentSnapshot: "Updated visible body",
      contentWarningSnapshot: "Prize details",
      publishedAt,
    });
    expect(updated).toMatchObject({
      targetPostId: targetPost.targetPostId,
      contentSnapshot: "Giveaway post",
      contentWarningSnapshot: "",
      publishedAt: null,
    });

    const link = await repository.createCreationLink({
      targetPostId: targetPost.targetPostId,
      organizerAccountId: account.accountId,
      instanceConnectionId: connection.instanceConnectionId,
      tokenDigest: `snapshot-digest-${suffix}`,
      encryptedToken: "v1.encrypted-link-token",
      expiresAt: new Date("2030-01-02T00:00:00.000Z"),
    });
    expect(link.aiAssistanceAttemptCount).toBe(0);
    await expect(
      repository.findCreationLinkByTokenDigest(link.tokenDigest),
    ).resolves.toEqual(link);
    await expect(
      repository.findCreationLink(link.creationLinkId),
    ).resolves.toEqual(link);
  });

  it("enforces a non-negative assistance-attempt count", async () => {
    const suffix = randomUUID();
    const { account, targetPost, connection } =
      await createOrganizerAndPost(suffix);
    await expect(
      repository.createCreationLink({
        targetPostId: targetPost.targetPostId,
        organizerAccountId: account.accountId,
        instanceConnectionId: connection.instanceConnectionId,
        tokenDigest: `negative-attempt-digest-${suffix}`,
        encryptedToken: "v1.encrypted-link-token",
        expiresAt: new Date("2030-01-02T00:00:00.000Z"),
        aiAssistanceAttemptCount: -1,
      }),
    ).rejects.toThrow();
  });

  it("atomically reserves a configured maximum and persists consumed attempts across reloads", async () => {
    const suffix = randomUUID();
    const { account, targetPost, connection } =
      await createOrganizerAndPost(suffix);
    const link = await repository.createCreationLink({
      targetPostId: targetPost.targetPostId,
      organizerAccountId: account.accountId,
      instanceConnectionId: connection.instanceConnectionId,
      tokenDigest: `attempt-digest-${suffix}`,
      encryptedToken: "v1.encrypted-link-token",
      expiresAt: new Date("2030-01-02T00:00:00.000Z"),
    });
    const now = new Date("2030-01-01T00:00:00.000Z");

    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        repository.reserveAiAssistanceAttempt(link.tokenDigest, now, 5),
      ),
    );
    const reserved = results.filter((result) => result.kind === "reserved");
    expect(reserved).toHaveLength(5);
    expect(
      reserved
        .map((result) => result.attemptNumber)
        .sort((left, right) => left - right),
    ).toEqual([1, 2, 3, 4, 5]);
    expect(
      reserved
        .map((result) => result.attemptsRemaining)
        .sort((left, right) => left - right),
    ).toEqual([0, 1, 2, 3, 4]);
    expect(
      results.filter((result) => result.kind === "limit_reached"),
    ).toHaveLength(3);

    const reloadedRepository = new PublicGiveawayRepository(
      createPublicGiveawayDatabase(pool),
    );
    const persisted = await reloadedRepository.findCreationLink(
      link.creationLinkId,
    );
    expect(persisted?.aiAssistanceAttemptCount).toBe(5);
    await expect(
      reloadedRepository.reserveAiAssistanceAttempt(link.tokenDigest, now, 5),
    ).resolves.toEqual({ kind: "limit_reached" });
    expect(
      (await reloadedRepository.findCreationLink(link.creationLinkId))
        ?.aiAssistanceAttemptCount,
    ).toBe(5);
  });

  it("classifies missing, expired, and used links without consuming an attempt", async () => {
    const suffix = randomUUID();
    const { account, targetPost, connection } =
      await createOrganizerAndPost(suffix);
    const link = await repository.createCreationLink({
      targetPostId: targetPost.targetPostId,
      organizerAccountId: account.accountId,
      instanceConnectionId: connection.instanceConnectionId,
      tokenDigest: `invalid-attempt-digest-${suffix}`,
      encryptedToken: "v1.encrypted-link-token",
      expiresAt: new Date("2030-01-01T00:00:00.000Z"),
    });
    await expect(
      repository.reserveAiAssistanceAttempt(
        `missing-${suffix}`,
        new Date("2029-12-31T23:00:00.000Z"),
        5,
      ),
    ).resolves.toEqual({ kind: "invalid_link" });
    await expect(
      repository.reserveAiAssistanceAttempt(
        link.tokenDigest,
        new Date("2030-01-01T00:00:00.000Z"),
        5,
      ),
    ).resolves.toEqual({ kind: "invalid_link" });

    await database
      .update(creationLinks)
      .set({
        expiresAt: new Date("2030-01-02T00:00:00.000Z"),
        usedAt: new Date("2030-01-01T00:00:00.000Z"),
      })
      .where(eq(creationLinks.creationLinkId, link.creationLinkId));
    await expect(
      repository.reserveAiAssistanceAttempt(
        link.tokenDigest,
        new Date("2030-01-01T00:05:00.000Z"),
        5,
      ),
    ).resolves.toEqual({ kind: "invalid_link" });
    expect(
      (await repository.findCreationLink(link.creationLinkId))
        ?.aiAssistanceAttemptCount,
    ).toBe(0);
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
      state: "permanent_failed",
      lastErrorCode: "mastodon_unavailable",
      attemptCount: 0,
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
    const candidateAccount = await upsertTestAccount({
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
    const candidateAccount = await upsertTestAccount({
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
