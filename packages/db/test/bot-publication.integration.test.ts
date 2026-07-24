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

async function pendingCreationPublication() {
  const suffix = randomUUID();
  const origin = `https://${suffix}.publication.test`;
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
  if (organizer.kind !== "resolved") throw new Error("test account conflict");
  const target = await repository.upsertTargetPostIdentity({
    instanceConnectionId: connection.instanceConnectionId,
    mastodonStatusId: `status-${suffix}`,
    url: `${origin}/@organizer/1`,
    visibility: "public",
    authorAccountId: organizer.account.accountId,
    contentSnapshot: "Giveaway",
  });
  if (target.kind !== "resolved") throw new Error("test target conflict");
  const link = await repository.createCreationLink({
    targetPostId: target.targetPost.targetPostId,
    organizerAccountId: organizer.account.accountId,
    instanceConnectionId: connection.instanceConnectionId,
    tokenDigest: `digest-${suffix}`,
    encryptedToken: "encrypted",
  });
  const publication = await repository.createPublication({
    kind: "creation_link",
    visibility: "direct",
    recipientAccountId: organizer.account.accountId,
    replyToStatusId: target.representation.mastodonStatusId,
    messageKey: "PublicGiveaway.creationLink",
    idempotencyKey: `creation-link-${suffix}`,
  });
  await repository.markCreationLinkDelivered(
    link.creationLinkId,
    publication.publicationId,
  );
  return { link, publication };
}

async function pendingFirstResponsePublication() {
  const suffix = randomUUID();
  const origin = `https://${suffix}.first-response.test`;
  const connection = await repository.createOrGetMastodonInstanceConnection({
    instanceOrigin: origin,
    credentialSource: "configured",
    registrationKey: `configured-${suffix}`,
    redirectUri: "https://giveaway.test/api/auth/mastodon/callback",
    scopeSet: ["read:accounts", "read:notifications"],
    registrationVersion: "v1",
  });
  const account = {
    mastodonAccountId: `account-${suffix}`,
    canonicalActorUri: `${origin}/users/organizer`,
    username: "organizer",
    acct: "organizer",
    displayName: "Organizer",
    url: `${origin}/@organizer`,
    instanceOrigin: origin,
  };
  const ingested = await repository.ingestNotification({
    botInstanceConnectionId: connection.instanceConnectionId,
    notification: {
      notificationId: `notification-${suffix}`,
      notificationType: "mention",
      account,
      status: {
        mastodonStatusId: `status-${suffix}`,
        uri: `${origin}/users/organizer/statuses/1`,
        url: `${origin}/@organizer/1`,
        visibility: "public",
        contentWarning: "",
        content: "<p>@lucky draw</p>",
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
    },
    receivedVia: "stream",
  });
  const { organizerAccountId, targetPostId, inboundNotificationId } =
    ingested.receipt;
  if (!organizerAccountId || !targetPostId) {
    throw new Error("test notification identity was not persisted");
  }
  const link = await repository.createCreationLink({
    targetPostId,
    organizerAccountId,
    instanceConnectionId: connection.instanceConnectionId,
    tokenDigest: `digest-${suffix}`,
    encryptedToken: "encrypted",
  });
  const publication = await repository.createPublication({
    kind: "creation_link",
    visibility: "direct",
    recipientAccountId: organizerAccountId,
    replyToStatusId: `status-${suffix}`,
    messageKey: "PublicGiveaway.creationLink",
    idempotencyKey: `creation-link-${suffix}`,
  });
  await repository.markCreationLinkDelivered(
    link.creationLinkId,
    publication.publicationId,
  );
  await repository.completeInboundNotification({
    inboundNotificationId,
    processingState: "accepted",
  });
  return { inboundNotificationId, publication };
}

describe("Bot publication persistence", () => {
  it("locks one logical attempt and rejects fingerprint drift", async () => {
    const { publication } = await pendingCreationPublication();
    const first = await repository.prepareBotPublicationAttempt({
      publicationId: publication.publicationId,
      contentFingerprint: "fingerprint-a",
      now: new Date("2026-07-18T04:00:00.000Z"),
    });
    expect(first).toMatchObject({
      state: "attempting",
      attemptCount: 1,
      contentFingerprint: "fingerprint-a",
      firstAttemptAt: new Date("2026-07-18T04:00:00.000Z"),
      lastAttemptAt: new Date("2026-07-18T04:00:00.000Z"),
    });
    await repository.markBotPublicationDeferred({
      publicationId: publication.publicationId,
      errorCode: "instance_timeout",
    });
    const second = await repository.prepareBotPublicationAttempt({
      publicationId: publication.publicationId,
      contentFingerprint: "fingerprint-a",
      now: new Date("2026-07-18T04:02:00.000Z"),
    });
    expect(second).toMatchObject({
      state: "attempting",
      attemptCount: 2,
      firstAttemptAt: new Date("2026-07-18T04:00:00.000Z"),
      lastAttemptAt: new Date("2026-07-18T04:02:00.000Z"),
    });
    await expect(
      repository.prepareBotPublicationAttempt({
        publicationId: publication.publicationId,
        contentFingerprint: "fingerprint-b",
      }),
    ).rejects.toThrow("PUBLICATION_FINGERPRINT_MISMATCH");
  });

  it("atomically starts default link validity at Mastodon acceptance", async () => {
    const { link, publication } = await pendingCreationPublication();
    const acceptedAt = new Date("2026-07-18T04:00:05.000Z");

    await repository.acceptBotPublication({
      publicationId: publication.publicationId,
      mastodonStatusId: "bot-status-1",
      mastodonStatusUrl: "https://publication.test/@bot/1",
      acceptedAt,
      creationLinkValiditySeconds: 172_800,
    });

    await expect(
      repository.findCreationLink(link.creationLinkId),
    ).resolves.toMatchObject({
      deliveredAt: acceptedAt,
      validitySecondsApplied: 172_800,
      expiresAt: new Date("2026-07-20T04:00:05.000Z"),
    });
    await expect(
      repository.findPublication(publication.publicationId),
    ).resolves.toMatchObject({
      state: "published",
      mastodonStatusId: "bot-status-1",
      acceptedAt,
    });
  });

  it("captures a custom duration once and preserves reconciled created_at", async () => {
    const { link, publication } = await pendingCreationPublication();
    const acceptedAt = new Date("2026-07-18T03:58:00.000Z");
    const reconciledAt = new Date("2026-07-18T06:00:00.000Z");
    await repository.acceptBotPublication({
      publicationId: publication.publicationId,
      mastodonStatusId: "reconciled-1",
      mastodonStatusUrl: null,
      acceptedAt,
      reconciledAt,
      creationLinkValiditySeconds: 3_600,
    });
    await repository.acceptBotPublication({
      publicationId: publication.publicationId,
      mastodonStatusId: "reconciled-1",
      mastodonStatusUrl: null,
      acceptedAt,
      reconciledAt: new Date("2026-07-18T07:00:00.000Z"),
      creationLinkValiditySeconds: 3_600,
    });

    await expect(
      repository.findCreationLink(link.creationLinkId),
    ).resolves.toMatchObject({
      deliveredAt: acceptedAt,
      validitySecondsApplied: 3_600,
      expiresAt: new Date("2026-07-18T04:58:00.000Z"),
    });
    await expect(
      repository.findPublication(publication.publicationId),
    ).resolves.toMatchObject({
      state: "published",
      acceptedAt,
      reconciledAt,
    });
  });

  it("makes permanent rejection terminal and never overwrites it with success", async () => {
    const { publication } = await pendingCreationPublication();
    await repository.markBotPublicationPermanentFailed({
      publicationId: publication.publicationId,
      errorCode: "instance_permission_denied",
      now: new Date("2026-07-18T04:00:00.000Z"),
    });
    await repository.acceptBotPublication({
      publicationId: publication.publicationId,
      mastodonStatusId: "must-not-win",
      mastodonStatusUrl: null,
      acceptedAt: new Date("2026-07-18T04:01:00.000Z"),
      creationLinkValiditySeconds: 172_800,
    });
    await expect(
      repository.findPublication(publication.publicationId),
    ).resolves.toMatchObject({
      state: "permanent_failed",
      lastErrorCode: "instance_permission_denied",
      mastodonStatusId: null,
    });
  });

  it("records a stable operator outcome when the first response is permanently rejected", async () => {
    const { inboundNotificationId, publication } =
      await pendingFirstResponsePublication();
    await repository.markBotPublicationPermanentFailed({
      publicationId: publication.publicationId,
      errorCode: "instance_permission_denied",
      now: new Date("2026-07-18T04:00:00.000Z"),
    });

    await expect(
      repository.findInboundNotification(inboundNotificationId),
    ).resolves.toMatchObject({
      processingState: "failed",
      reasonCode: "bot_publication_permanent_failure",
      lastFailureCode: "instance_permission_denied",
    });
    await expect(
      repository.findPublication(publication.publicationId),
    ).resolves.toMatchObject({
      state: "permanent_failed",
      eventId: null,
    });
  });
});
