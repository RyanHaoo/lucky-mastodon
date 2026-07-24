import { MASTODON_INSTANCE_RESULT_CODES } from "@lucky-mastodon/domain";
import { describe, expect, it, vi } from "vitest";
import {
  createProcessMentionNotificationHandler,
  createPublishCreationLinkHandler,
  createPublishEventNotificationHandler,
  type PublicGiveawayCreationRepository,
} from "./public-giveaway-creation.js";

const now = new Date("2026-07-18T04:00:00.000Z");
const inboundNotificationId = "10000000-0000-4000-8000-000000000001";
const botObservationConnectionId = "connection-bot";

function createRepository(): PublicGiveawayCreationRepository {
  return {
    loadInboundNotificationSnapshot: vi.fn(),
    claimInboundNotification: vi
      .fn()
      .mockResolvedValue({ processingState: "processing" }),
    completeInboundNotification: vi.fn(),
    deferInboundNotification: vi.fn(),
    createCreationLink: vi.fn(),
    findCreationLink: vi.fn(),
    findTargetPost: vi.fn(),
    findTargetPostRepresentationForConnection: vi.fn().mockResolvedValue({
      representation: { mastodonStatusId: "status-1" },
    }),
    findAccount: vi.fn(),
    findEvent: vi.fn(),
    createPublication: vi
      .fn()
      .mockResolvedValue({ publicationId: "publication-1", state: "pending" }),
    markPublicationPublished: vi.fn(),
    markPublicationFailed: vi.fn(),
    markCreationLinkDelivered: vi.fn(),
    markEventPublication: vi.fn(),
    failEvent: vi.fn(),
    enqueueJob: vi.fn(),
  };
}

function createNotification(visibility: "public" | "private" = "public") {
  return {
    notificationId: "notification-1",
    notificationType: "mention",
    account: {
      mastodonAccountId: "organizer-observed",
      canonicalActorUri: "https://remote.example/users/organizer",
      username: "organizer",
      acct: "organizer@remote.example",
      displayName: "Organizer",
      url: "https://remote.example/@organizer",
      instanceOrigin: "https://remote.example",
    },
    status: {
      mastodonStatusId: "status-observed",
      uri: "https://remote.example/users/organizer/statuses/1",
      url: "https://remote.example/@organizer/1",
      visibility,
      contentWarning: "",
      content: "@lucky draw",
      publishedAt: new Date("2026-07-18T03:55:00.000Z"),
      author: {
        mastodonAccountId: "organizer-observed",
        canonicalActorUri: "https://remote.example/users/organizer",
        username: "organizer",
        acct: "organizer@remote.example",
        displayName: "Organizer",
        url: "https://remote.example/@organizer",
        instanceOrigin: "https://remote.example",
      },
      mentions: [
        {
          mastodonAccountId: "bot-1",
          canonicalActorUri: null,
          username: "lucky",
          acct: "lucky",
          displayName: "",
          url: "https://mastodon.example/@lucky",
          instanceOrigin: "https://mastodon.example",
        },
      ],
    },
  };
}

function storeNotification(
  repository: PublicGiveawayCreationRepository,
  notification = createNotification(),
) {
  vi.mocked(repository.loadInboundNotificationSnapshot).mockResolvedValue({
    receipt: {
      inboundNotificationId,
      organizerAccountId: "organizer-1",
      targetPostId: "target-1",
      processingState: "received",
    },
    notification,
  });
}

function createProcessHandler(
  repository: PublicGiveawayCreationRepository,
  prepareSourceConnection = vi.fn().mockResolvedValue({
    instanceConnectionId: "connection-source",
  }),
) {
  return createProcessMentionNotificationHandler({
    repository,
    botAccountId: "bot-1",
    createCreationSecret: vi.fn().mockReturnValue({
      token: "token",
      tokenDigest: "digest",
      encryptedToken: "encrypted-token",
      expiresAt: new Date("2026-07-20T04:00:00.000Z"),
    }),
    prepareSourceConnection,
    clock: () => now,
  });
}

describe("process_mention_notification", () => {
  it("creates one link from the persisted snapshot without a notification refetch dependency", async () => {
    const repository = createRepository();
    storeNotification(repository);
    vi.mocked(repository.createCreationLink).mockResolvedValue({
      creationLinkId: "link-1",
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
    });

    await createProcessHandler(repository)({ inboundNotificationId });

    expect(repository.loadInboundNotificationSnapshot).toHaveBeenCalledWith(
      inboundNotificationId,
    );
    expect(repository.createCreationLink).toHaveBeenCalledWith({
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
      instanceConnectionId: "connection-source",
      tokenDigest: "digest",
      encryptedToken: "encrypted-token",
      expiresAt: new Date("2026-07-20T04:00:00.000Z"),
    });
    expect(repository.enqueueJob).toHaveBeenCalledWith({
      taskType: "publish_creation_link",
      entityId: "link-1",
      startAfter: now,
    });
    expect(repository.completeInboundNotification).toHaveBeenCalledWith({
      inboundNotificationId,
      processingState: "accepted",
      reasonCode: null,
      now,
    });
  });

  it("persists an unsupported outcome and keys its feedback job by the inbound notification", async () => {
    const repository = createRepository();
    storeNotification(repository, createNotification("private"));

    await createProcessHandler(repository)({ inboundNotificationId });

    expect(repository.createPublication).toHaveBeenCalledWith(
      expect.objectContaining({
        inboundNotificationId,
        kind: "unsupported_feedback",
        recipientAccountId: "organizer-1",
        replyToStatusId: "status-observed",
      }),
    );
    expect(repository.enqueueJob).toHaveBeenCalledWith({
      taskType: "publish_unsupported_feedback",
      entityId: inboundNotificationId,
      startAfter: now,
    });
    expect(repository.completeInboundNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        inboundNotificationId,
        processingState: "ignored",
      }),
    );
  });

  it("closes an irrelevant stored notification without publishing", async () => {
    const repository = createRepository();
    storeNotification(repository, {
      ...createNotification(),
      notificationType: "favourite",
    });

    await createProcessHandler(repository)({ inboundNotificationId });

    expect(repository.completeInboundNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        inboundNotificationId,
        processingState: "ignored",
      }),
    );
    expect(repository.createCreationLink).not.toHaveBeenCalled();
    expect(repository.createPublication).not.toHaveBeenCalled();
  });

  it("defers recoverable organizer preparation without a bounded inline retry", async () => {
    const repository = createRepository();
    storeNotification(repository);
    const failure = Object.assign(
      new Error(MASTODON_INSTANCE_RESULT_CODES.serverError),
      {
        code: MASTODON_INSTANCE_RESULT_CODES.serverError,
        retryable: true,
      },
    );

    await createProcessHandler(
      repository,
      vi.fn().mockRejectedValue(failure),
    )({ inboundNotificationId });

    expect(repository.deferInboundNotification).toHaveBeenCalledWith({
      inboundNotificationId,
      failureCode: MASTODON_INSTANCE_RESULT_CODES.serverError,
    });
    expect(repository.completeInboundNotification).not.toHaveBeenCalled();
    expect(repository.enqueueJob).not.toHaveBeenCalled();
  });

  it("closes a permanent organizer preparation outcome without retry", async () => {
    const repository = createRepository();
    storeNotification(repository);
    const failure = Object.assign(
      new Error(MASTODON_INSTANCE_RESULT_CODES.identityMismatch),
      {
        code: MASTODON_INSTANCE_RESULT_CODES.identityMismatch,
        retryable: false,
      },
    );

    await createProcessHandler(
      repository,
      vi.fn().mockRejectedValue(failure),
    )({ inboundNotificationId });

    expect(repository.completeInboundNotification).toHaveBeenCalledWith({
      inboundNotificationId,
      processingState: "ignored",
      reasonCode: MASTODON_INSTANCE_RESULT_CODES.identityMismatch,
      now,
    });
    expect(repository.enqueueJob).toHaveBeenCalledWith({
      taskType: "publish_unsupported_feedback",
      entityId: inboundNotificationId,
      startAfter: now,
    });
    expect(repository.deferInboundNotification).not.toHaveBeenCalled();
  });

  it("preserves an existing terminal outcome", async () => {
    const repository = createRepository();
    storeNotification(repository);
    vi.mocked(repository.claimInboundNotification).mockResolvedValue({
      processingState: "accepted",
    });

    await createProcessHandler(repository)({ inboundNotificationId });

    expect(repository.createCreationLink).not.toHaveBeenCalled();
    expect(repository.completeInboundNotification).not.toHaveBeenCalled();
  });
});

describe("publish_creation_link", () => {
  it("publishes the stored link as one idempotent direct reply", async () => {
    const repository = createRepository();
    vi.mocked(repository.findCreationLink).mockResolvedValue({
      creationLinkId: "link-1",
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
      encryptedToken: "encrypted-token",
    });
    vi.mocked(repository.findTargetPost).mockResolvedValue({
      targetPostId: "target-1",
      visibility: "public",
    });
    vi.mocked(repository.findAccount).mockResolvedValue({
      accountId: "organizer-1",
      acct: "ryan",
    });
    const publish = vi.fn().mockResolvedValue({
      statusId: "bot-status-1",
      url: "https://mastodon.example/@lucky/bot-status-1",
    });

    await createPublishCreationLinkHandler({
      repository,
      botObservationConnectionId,
      publish,
      decryptCreationToken: () => "plaintext-token",
      publicWebOrigin: "https://giveaway.example",
      locale: "zh-CN",
    })({ creationLinkId: "link-1" });

    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({
        visibility: "direct",
        inReplyToStatusId: "status-1",
        idempotencyKey: "lucky-mastodon:publication:v1:creation_link:status-1",
      }),
    );
    expect(repository.markCreationLinkDelivered).toHaveBeenCalledWith(
      "link-1",
      "publication-1",
    );
  });
});

describe("publish_event_notification", () => {
  it("publishes with the stored target visibility", async () => {
    const repository = createRepository();
    vi.mocked(repository.findEvent).mockResolvedValue({
      eventId: "event-1",
      publicId: "public-1",
      targetPostId: "target-1",
      title: "Architecture books",
      deadlineAt: new Date("2026-07-19T04:00:00.000Z"),
      displayTimezone: "Asia/Shanghai",
      state: "active",
    });
    vi.mocked(repository.findTargetPost).mockResolvedValue({
      targetPostId: "target-1",
      visibility: "unlisted",
    });
    const publish = vi.fn().mockResolvedValue({
      statusId: "bot-event-1",
      url: "https://mastodon.example/@lucky/bot-event-1",
    });

    await createPublishEventNotificationHandler({
      repository,
      botObservationConnectionId,
      publish,
      publicWebOrigin: "https://giveaway.example",
      locale: "zh-CN",
    })({ eventId: "event-1" });

    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({
        visibility: "unlisted",
        inReplyToStatusId: "status-1",
      }),
    );
  });
});
