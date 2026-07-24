import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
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
  creationLinks,
  eventAuthorizations,
  publicGiveaways,
} from "../src/schema.js";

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

async function createPendingLink() {
  const suffix = randomUUID();
  const connection = await repository.createOrGetMastodonInstanceConnection({
    instanceOrigin: `https://${suffix}.cutover.test`,
    credentialSource: "configured",
    registrationKey: `configured-${suffix}`,
    redirectUri: "https://giveaway.test/api/auth/mastodon/callback",
    scopeSet: ["read:accounts", "read:statuses"],
    registrationVersion: "v1",
  });
  const account = await repository.upsertAccountIdentity({
    instanceConnectionId: connection.instanceConnectionId,
    mastodonAccountId: `account-${suffix}`,
    acct: `organizer-${suffix}@cutover.test`,
  });
  if (account.kind !== "resolved") throw new Error("TEST_ACCOUNT_CONFLICT");
  const target = await repository.upsertTargetPostIdentity({
    instanceConnectionId: connection.instanceConnectionId,
    mastodonStatusId: `status-${suffix}`,
    url: `https://${suffix}.cutover.test/@organizer/status`,
    visibility: "public",
    authorAccountId: account.account.accountId,
    contentSnapshot: "Giveaway",
  });
  if (target.kind !== "resolved") throw new Error("TEST_TARGET_CONFLICT");
  const link = await repository.createCreationLink({
    targetPostId: target.targetPost.targetPostId,
    organizerAccountId: account.account.accountId,
    instanceConnectionId: connection.instanceConnectionId,
    tokenDigest: `digest-${suffix}`,
    encryptedToken: "encrypted-link",
    expiresAt: new Date("2030-01-03T00:00:00.000Z"),
  });
  return { account: account.account, connection, link, suffix };
}

function eventInput(fixture: Awaited<ReturnType<typeof createPendingLink>>) {
  return {
    creationLinkId: fixture.link.creationLinkId,
    instanceConnectionId: fixture.connection.instanceConnectionId,
    publicId: `cutover-${fixture.suffix}`,
    deadlineAt: new Date("2030-01-02T00:00:00.000Z"),
    authorizationCheckLeadTimeMs: 24 * 60 * 60 * 1_000,
    displayTimezone: "UTC",
    winnerCount: 1,
    eligibilityRule: "favorite_only" as const,
    scopeSet: ["read:accounts", "read:statuses"],
    encryptedCredential: "encrypted-authorization",
    closeTaskIdempotencyKey: `close-${fixture.suffix}`,
    eventPublicationTaskIdempotencyKey: `publish-${fixture.suffix}`,
    now: new Date("2030-01-01T00:00:00.000Z"),
  };
}

describe("repository pg-boss producer cutover", () => {
  it("commits event state and all scheduled jobs together", async () => {
    const fixture = await createPendingLink();
    const created = await repository.createEventWithAuthorization(
      eventInput(fixture),
    );
    expect(created.kind).toBe("created");

    const jobs = await queue.findJobs<{
      taskType: string;
      entityId: string;
    }>(LUCKY_MASTODON_PRIMARY_QUEUE);
    expect(
      jobs
        .filter((job) => job.data.entityId === created.event.eventId)
        .map((job) => job.data.taskType)
        .sort(),
    ).toEqual([
      "check_event_authorization",
      "close_public_giveaway",
      "publish_event_notification",
    ]);
    await expect(
      database
        .select()
        .from(eventAuthorizations)
        .where(eq(eventAuthorizations.eventId, created.event.eventId)),
    ).resolves.toHaveLength(1);
  });

  it("rolls back domain state when transactional enqueue fails", async () => {
    const fixture = await createPendingLink();
    const sendFailure = new Error("TEST_QUEUE_SEND_FAILED");
    const failingQueue = {
      send: vi.fn().mockRejectedValue(sendFailure),
    } as unknown as LuckyMastodonJobQueue;
    const failingRepository = new PublicGiveawayRepository(
      database,
      failingQueue,
    );

    await expect(
      failingRepository.createEventWithAuthorization(eventInput(fixture)),
    ).rejects.toBe(sendFailure);

    await expect(
      database
        .select()
        .from(publicGiveaways)
        .where(eq(publicGiveaways.targetPostId, fixture.link.targetPostId)),
    ).resolves.toHaveLength(0);
    await expect(
      database
        .select({ usedAt: creationLinks.usedAt })
        .from(creationLinks)
        .where(eq(creationLinks.creationLinkId, fixture.link.creationLinkId)),
    ).resolves.toEqual([{ usedAt: null }]);
  });
});
