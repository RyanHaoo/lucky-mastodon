import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createJobQueue } from "../src/job-queue.js";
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

async function deliveredCreationLink() {
  const suffix = randomUUID();
  const origin = `https://${suffix}.draft.test`;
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
  const now = new Date("2026-07-18T04:00:00.000Z");
  const expiresAt = new Date("2026-07-20T04:00:00.000Z");
  const link = await repository.createCreationLink({
    targetPostId: target.targetPost.targetPostId,
    organizerAccountId: organizer.account.accountId,
    instanceConnectionId: connection.instanceConnectionId,
    tokenDigest: `digest-${suffix}`,
    encryptedToken: "encrypted",
    deliveredAt: now,
    validitySecondsApplied: 172_800,
    expiresAt,
    createdAt: now,
  });
  return {
    link,
    organizer: organizer.account,
    connection,
    now,
    expiresAt,
  };
}

const rawValues = {
  title: " 周末抽奖 ",
  deadline: "2026-07-19T20:00",
  displayTimezone: "Asia/Shanghai",
  winnerCount: "02",
  eligibilityRules: ["favorite", "reply"] as const,
};

describe("confirmation draft persistence", () => {
  it("upserts exact raw values and permits only the bound organizer to read", async () => {
    const fixture = await deliveredCreationLink();
    await repository.upsertConfirmationDraft({
      creationLinkId: fixture.link.creationLinkId,
      organizerAccountId: fixture.organizer.accountId,
      values: rawValues,
      now: fixture.now,
    });
    await repository.upsertConfirmationDraft({
      creationLinkId: fixture.link.creationLinkId,
      organizerAccountId: fixture.organizer.accountId,
      values: { ...rawValues, title: " replacement " },
      now: new Date(fixture.now.getTime() + 1_000),
    });

    await expect(
      repository.findConfirmationDraft({
        creationLinkId: fixture.link.creationLinkId,
        organizerAccountId: fixture.organizer.accountId,
        now: fixture.now,
      }),
    ).resolves.toMatchObject({
      ...rawValues,
      title: " replacement ",
      schemaVersion: 2,
      expiresAt: fixture.expiresAt,
    });
    await expect(
      repository.findConfirmationDraft({
        creationLinkId: fixture.link.creationLinkId,
        organizerAccountId: randomUUID(),
        now: fixture.now,
      }),
    ).resolves.toBeNull();
  });

  it("rejects cross-organizer writes and deletes expired drafts", async () => {
    const fixture = await deliveredCreationLink();
    await expect(
      repository.upsertConfirmationDraft({
        creationLinkId: fixture.link.creationLinkId,
        organizerAccountId: randomUUID(),
        values: rawValues,
        now: fixture.now,
      }),
    ).rejects.toThrow("CONFIRMATION_DRAFT_BINDING_INVALID");

    await repository.upsertConfirmationDraft({
      creationLinkId: fixture.link.creationLinkId,
      organizerAccountId: fixture.organizer.accountId,
      values: rawValues,
      now: fixture.now,
    });
    await expect(
      repository.deleteExpiredConfirmationDrafts(fixture.expiresAt),
    ).resolves.toBeGreaterThanOrEqual(1);
    await expect(
      repository.findConfirmationDraft({
        creationLinkId: fixture.link.creationLinkId,
        organizerAccountId: fixture.organizer.accountId,
        now: fixture.expiresAt,
      }),
    ).resolves.toBeNull();
  });

  it("rejects unknown, duplicate, oversized, and noncanonical rule arrays", async () => {
    const fixture = await deliveredCreationLink();
    for (const eligibilityRules of [
      ["favorite", "unknown"],
      ["favorite", "favorite"],
      ["reply", "favorite"],
      ["favorite", "boost", "reply", "favorite"],
    ]) {
      await expect(
        repository.upsertConfirmationDraft({
          creationLinkId: fixture.link.creationLinkId,
          organizerAccountId: fixture.organizer.accountId,
          values: { ...rawValues, eligibilityRules },
          now: fixture.now,
        }),
      ).rejects.toThrow("eligibility");
    }
  });

  it("deletes the bound draft in the successful event transaction", async () => {
    const fixture = await deliveredCreationLink();
    await repository.upsertConfirmationDraft({
      creationLinkId: fixture.link.creationLinkId,
      organizerAccountId: fixture.organizer.accountId,
      values: rawValues,
      now: fixture.now,
    });

    await repository.createEventWithAuthorization({
      creationLinkId: fixture.link.creationLinkId,
      instanceConnectionId: fixture.connection.instanceConnectionId,
      publicId: randomUUID().replaceAll("-", ""),
      deadlineAt: new Date("2026-07-19T20:00:00.000Z"),
      displayTimezone: "Asia/Shanghai",
      winnerCount: 2,
      eligibilityRule: "favorite_only",
      scopeSet: ["read:accounts"],
      encryptedCredential: "encrypted",
      authorizationCheckLeadTimeMs: 60_000,
      closeTaskIdempotencyKey: `close:${fixture.link.creationLinkId}`,
      eventPublicationTaskIdempotencyKey: `publish:${fixture.link.creationLinkId}`,
      now: fixture.now,
    });

    await expect(
      repository.findConfirmationDraft({
        creationLinkId: fixture.link.creationLinkId,
        organizerAccountId: fixture.organizer.accountId,
        now: fixture.now,
      }),
    ).resolves.toBeNull();
  });
});
