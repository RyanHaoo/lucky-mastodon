import { PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS } from "@lucky-mastodon/domain";
import { describe, expect, it, vi } from "vitest";
import { createDurableTaskExecutor } from "./durable-task-executor.js";
import {
  createProcessMentionNotificationHandler,
  createPublishCreationLinkHandler,
  createPublishEventNotificationHandler,
  type PublicGiveawayCreationRepository,
  TaskHandlerError,
} from "./public-giveaway-creation.js";

const now = new Date("2026-07-18T04:00:00.000Z");

function createRepository(): PublicGiveawayCreationRepository {
  return {
    upsertAccountIdentity: vi.fn(),
    upsertTargetPostIdentity: vi.fn(),
    recordInboundNotification: vi.fn(),
    createCreationLink: vi.fn(),
    findCreationLink: vi.fn(),
    findTargetPost: vi.fn(),
    findAccount: vi.fn(),
    findEvent: vi.fn(),
    createPublication: vi.fn(),
    markPublicationPublished: vi.fn(),
    markPublicationFailed: vi.fn(),
    markCreationLinkDelivered: vi.fn(),
    markEventPublication: vi.fn(),
    failEvent: vi.fn(),
    enqueueTask: vi.fn(),
  };
}

const botObservationConnectionId = "connection-bot";

function prepareSourceConnection(origin = "https://mastodon.example") {
  return vi.fn().mockResolvedValue({
    instanceConnectionId:
      origin === "https://mastodon.example"
        ? botObservationConnectionId
        : "connection-source",
    legacyOauthRegistrationId:
      origin === "https://mastodon.example" ? null : "registration-1",
  });
}

function createSupportedNotification(sourceOrigin: string) {
  const configured = sourceOrigin === "https://mastodon.example";
  const accountId = configured ? "account-configured" : "account-observed";
  const statusId = configured ? "status-configured" : "status-observed";
  const actorUri = `${sourceOrigin}/users/organizer`;
  return {
    notificationId: `notification-${configured ? "configured" : "other"}`,
    notificationType: "mention" as const,
    account: {
      mastodonAccountId: accountId,
      canonicalActorUri: actorUri,
      username: "organizer",
      acct: configured ? "organizer" : "organizer@remote.example",
      displayName: "Organizer",
      url: `${sourceOrigin}/@organizer`,
      instanceOrigin: sourceOrigin,
    },
    status: {
      mastodonStatusId: statusId,
      uri: `${actorUri}/statuses/1`,
      url: `${sourceOrigin}/@organizer/1`,
      visibility: "public" as const,
      contentWarning: "",
      content: "@lucky draw",
      publishedAt: new Date("2026-07-18T03:55:00.000Z"),
      author: {
        mastodonAccountId: accountId,
        canonicalActorUri: actorUri,
        username: "organizer",
        acct: configured ? "organizer" : "organizer@remote.example",
        displayName: "Organizer",
        url: `${sourceOrigin}/@organizer`,
        instanceOrigin: sourceOrigin,
      },
      mentions: [
        {
          mastodonAccountId: "bot-1",
          username: "lucky",
          acct: "lucky",
          url: "https://mastodon.example/@lucky",
          instanceOrigin: "https://mastodon.example",
        },
      ],
    },
  };
}

describe("process_mention_notification", () => {
  it.each([
    ["configured origin", "https://mastodon.example", "connection-bot", null],
    [
      "other origin",
      "https://remote.example",
      "connection-source",
      "registration-1",
    ],
  ] as const)(
    "runs the same accepted creation contract for %s",
    async (_placement, sourceOrigin, instanceConnectionId, registrationId) => {
      const repository = createRepository();
      vi.mocked(repository.upsertAccountIdentity).mockResolvedValue({
        kind: "resolved",
        account: { accountId: "organizer-1" },
      });
      vi.mocked(repository.upsertTargetPostIdentity).mockResolvedValue({
        kind: "resolved",
        targetPost: { targetPostId: "target-1" },
      });
      vi.mocked(repository.createCreationLink).mockResolvedValue({
        creationLinkId: "link-1",
      });
      const provisionSource = prepareSourceConnection(sourceOrigin);
      const notification = createSupportedNotification(sourceOrigin);
      const handler = createProcessMentionNotificationHandler({
        repository,
        botAccountId: "bot-1",
        botObservationConnectionId,
        prepareSourceConnection: provisionSource,
        clock: () => now,
        loadNotification: vi.fn().mockResolvedValue(notification),
        createCreationSecret: vi.fn().mockReturnValue({
          token: "plaintext-token",
          tokenDigest: "token-digest",
          encryptedToken: "encrypted-token-envelope",
          expiresAt: new Date("2026-07-19T04:00:00.000Z"),
        }),
      });

      await handler({ notificationId: notification.notificationId });

      expect(provisionSource).toHaveBeenCalledWith({ origin: sourceOrigin });
      expect(repository.createCreationLink).toHaveBeenCalledWith(
        expect.objectContaining({
          targetPostId: "target-1",
          organizerAccountId: "organizer-1",
          instanceConnectionId,
          oauthRegistrationId: registrationId,
        }),
      );
      expect(repository.enqueueTask).toHaveBeenCalledWith(
        expect.objectContaining({ taskType: "publish_creation_link" }),
      );
    },
  );

  it("persists a supported mention and enqueues only the creation-link reference", async () => {
    const repository = createRepository();
    vi.mocked(repository.upsertAccountIdentity).mockResolvedValue({
      kind: "resolved",
      account: { accountId: "organizer-1" },
    });
    vi.mocked(repository.upsertTargetPostIdentity).mockResolvedValue({
      kind: "resolved",
      targetPost: { targetPostId: "target-1" },
    });
    vi.mocked(repository.createCreationLink).mockResolvedValue({
      creationLinkId: "link-1",
    });

    const handler = createProcessMentionNotificationHandler({
      repository,
      botAccountId: "bot-1",
      botObservationConnectionId,
      prepareSourceConnection: prepareSourceConnection(),
      clock: () => now,
      loadNotification: vi.fn().mockResolvedValue({
        notificationId: "notification-1",
        notificationType: "mention",
        account: {
          mastodonAccountId: "organizer-external-1",
          username: "ryan",
          acct: "ryan",
          displayName: "Ryan",
          url: "https://mastodon.example/@ryan",
          instanceOrigin: "https://mastodon.example",
        },
        status: {
          mastodonStatusId: "status-1",
          uri: "https://mastodon.example/users/ryan/statuses/1",
          url: "https://mastodon.example/@ryan/1",
          visibility: "public",
          contentWarning: "Prize details",
          content: "@lucky draw",
          publishedAt: new Date("2026-07-18T03:55:00.000Z"),
          author: {
            mastodonAccountId: "organizer-external-1",
            username: "ryan",
            acct: "ryan",
            displayName: "Ryan",
            url: "https://mastodon.example/@ryan",
            instanceOrigin: "https://mastodon.example",
          },
          mentions: [
            {
              mastodonAccountId: "bot-1",
              username: "lucky",
              acct: "lucky",
              url: "https://mastodon.example/@lucky",
              instanceOrigin: "https://mastodon.example",
            },
          ],
        },
      }),
      createCreationSecret: vi.fn().mockReturnValue({
        token: "plaintext-token",
        tokenDigest: "token-digest",
        encryptedToken: "encrypted-token-envelope",
        expiresAt: new Date("2026-07-19T04:00:00.000Z"),
      }),
    });

    await handler({ notificationId: "notification-1" });

    expect(repository.upsertTargetPostIdentity).toHaveBeenCalledWith({
      instanceConnectionId: botObservationConnectionId,
      mastodonStatusId: "status-1",
      canonicalStatusUri: "https://mastodon.example/users/ryan/statuses/1",
      url: "https://mastodon.example/@ryan/1",
      visibility: "public",
      authorAccountId: "organizer-1",
      contentSnapshot: "@lucky draw",
      contentWarningSnapshot: "Prize details",
      publishedAt: new Date("2026-07-18T03:55:00.000Z"),
      observedAt: now,
    });
    expect(repository.createCreationLink).toHaveBeenCalledWith({
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
      instanceConnectionId: botObservationConnectionId,
      oauthRegistrationId: null,
      tokenDigest: "token-digest",
      encryptedToken: "encrypted-token-envelope",
      expiresAt: new Date("2026-07-19T04:00:00.000Z"),
    });
    expect(repository.recordInboundNotification).toHaveBeenCalledWith({
      notificationId: "notification-1",
      notificationType: "mention",
      targetPostId: "target-1",
      rawReceivedAt: now,
      processingState: "accepted",
      reasonCode: null,
    });
    expect(repository.enqueueTask).toHaveBeenCalledWith({
      taskType: "publish_creation_link",
      idempotencyKey: "publish_creation_link:link-1",
      payload: { creationLinkId: "link-1" },
      runAt: now,
    });
    expect(
      JSON.stringify(vi.mocked(repository.enqueueTask).mock.calls),
    ).not.toContain("plaintext-token");
  });

  it("binds a federated actor/status to one reusable source connection", async () => {
    const repository = createRepository();
    vi.mocked(repository.upsertAccountIdentity).mockResolvedValue({
      kind: "resolved",
      account: { accountId: "organizer-1" },
    });
    vi.mocked(repository.upsertTargetPostIdentity).mockResolvedValue({
      kind: "resolved",
      targetPost: { targetPostId: "target-1" },
    });
    vi.mocked(repository.createCreationLink).mockResolvedValue({
      creationLinkId: "link-1",
    });
    const provisionSource = prepareSourceConnection("https://remote.example");
    const handler = createProcessMentionNotificationHandler({
      repository,
      botAccountId: "bot-1",
      botObservationConnectionId,
      clock: () => now,
      prepareSourceConnection: provisionSource,
      loadNotification: vi.fn().mockResolvedValue({
        notificationId: "notification-remote-1",
        notificationType: "mention",
        account: {
          mastodonAccountId: "bot-local-organizer-1",
          canonicalActorUri: "https://remote.example/users/organizer",
          username: "organizer",
          acct: "organizer@remote.example",
          displayName: "Organizer",
          url: "https://remote.example/@organizer",
          instanceOrigin: "https://remote.example",
        },
        status: {
          mastodonStatusId: "bot-local-status-1",
          uri: "https://remote.example/users/organizer/statuses/1",
          url: "https://remote.example/@organizer/1",
          visibility: "unlisted",
          contentWarning: "",
          content: "@lucky draw",
          publishedAt: new Date("2026-07-18T03:55:00.000Z"),
          author: {
            mastodonAccountId: "bot-local-organizer-1",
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
              username: "lucky",
              acct: "lucky",
              url: "https://bot.example/@lucky",
              instanceOrigin: "https://bot.example",
            },
          ],
        },
      }),
      createCreationSecret: vi.fn().mockReturnValue({
        token: "plaintext-token",
        tokenDigest: "token-digest",
        encryptedToken: "encrypted-token-envelope",
        expiresAt: new Date("2026-07-19T04:00:00.000Z"),
      }),
    });

    await handler({ notificationId: "notification-remote-1" });

    expect(provisionSource).toHaveBeenCalledWith({
      origin: "https://remote.example",
    });
    expect(repository.upsertAccountIdentity).toHaveBeenCalledWith(
      expect.objectContaining({
        instanceConnectionId: botObservationConnectionId,
        mastodonAccountId: "bot-local-organizer-1",
        canonicalActorUri: "https://remote.example/users/organizer",
      }),
    );
    expect(repository.upsertTargetPostIdentity).toHaveBeenCalledWith(
      expect.objectContaining({
        instanceConnectionId: botObservationConnectionId,
        mastodonStatusId: "bot-local-status-1",
        canonicalStatusUri: "https://remote.example/users/organizer/statuses/1",
      }),
    );
    expect(repository.createCreationLink).toHaveBeenCalledWith(
      expect.objectContaining({
        instanceConnectionId: "connection-source",
        oauthRegistrationId: "registration-1",
      }),
    );
  });

  it("turns retryable source preparation failures into bounded durable retries", async () => {
    const repository = createRepository();
    const handler = createProcessMentionNotificationHandler({
      repository,
      botAccountId: "bot-1",
      botObservationConnectionId,
      clock: () => now,
      prepareSourceConnection: vi.fn().mockRejectedValue({
        code: "remote_network_error",
        retryable: true,
        secret: "must-not-escape",
      }),
      loadNotification: vi.fn().mockResolvedValue({
        notificationId: "notification-remote-retry",
        notificationType: "mention",
        account: {
          mastodonAccountId: "remote-local-1",
          canonicalActorUri: "https://remote.example/users/organizer",
          username: "organizer",
          acct: "organizer@remote.example",
          displayName: "Organizer",
          url: "https://remote.example/@organizer",
          instanceOrigin: "https://remote.example",
        },
        status: {
          mastodonStatusId: "bot-local-status-retry",
          uri: "https://remote.example/users/organizer/statuses/retry",
          url: "https://remote.example/@organizer/retry",
          visibility: "public",
          contentWarning: "",
          content: "@lucky draw",
          publishedAt: now,
          author: {
            mastodonAccountId: "remote-local-1",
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
              username: "lucky",
              acct: "lucky",
              url: "https://bot.example/@lucky",
              instanceOrigin: "https://bot.example",
            },
          ],
        },
      }),
      createCreationSecret: vi.fn(),
    });

    const error = await handler({
      notificationId: "notification-remote-retry",
    }).catch((caught) => caught);

    expect(error).toBeInstanceOf(TaskHandlerError);
    expect(error).toMatchObject({
      code: "instance_network_error",
      retryable: true,
      retryAt: new Date("2026-07-18T04:05:00.000Z"),
    });
    expect(String(error)).not.toContain("must-not-escape");
    expect(repository.upsertAccountIdentity).not.toHaveBeenCalled();

    vi.mocked(repository.upsertAccountIdentity).mockResolvedValue({
      kind: "resolved",
      account: { accountId: "organizer-remote" },
    });
    await expect(
      handler({
        notificationId: "notification-remote-retry",
        attemptCount: 3,
      }),
    ).resolves.toBeUndefined();
    expect(repository.recordInboundNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        processingState: "ignored",
        reasonCode: "instance_network_error",
      }),
    );
    expect(repository.enqueueTask).toHaveBeenCalledWith({
      taskType: "publish_unsupported_feedback",
      idempotencyKey: "publish_instance_feedback:notification-remote-retry",
      payload: {
        instanceCode: "instance_network_error",
        recipientAccountId: "organizer-remote",
        replyToStatusId: "bot-local-status-retry",
      },
      runAt: now,
    });
    expect(repository.createCreationLink).not.toHaveBeenCalled();
  });

  it("rejects an invalid normalized publication timestamp before persistence", async () => {
    const repository = createRepository();
    const handler = createProcessMentionNotificationHandler({
      repository,
      botAccountId: "bot-1",
      botObservationConnectionId,
      prepareSourceConnection: prepareSourceConnection(),
      clock: () => now,
      loadNotification: vi.fn().mockResolvedValue({
        notificationId: "notification-invalid-publication",
        notificationType: "mention",
        account: {
          mastodonAccountId: "organizer-external-1",
          username: "ryan",
          acct: "ryan",
          displayName: "Ryan",
          url: "https://mastodon.example/@ryan",
          instanceOrigin: "https://mastodon.example",
        },
        status: {
          mastodonStatusId: "status-invalid-publication",
          uri: null,
          url: "https://mastodon.example/@ryan/invalid",
          visibility: "public",
          contentWarning: "",
          content: "@lucky draw",
          publishedAt: new Date(Number.NaN),
          author: {
            mastodonAccountId: "organizer-external-1",
            username: "ryan",
            acct: "ryan",
            displayName: "Ryan",
            url: "https://mastodon.example/@ryan",
            instanceOrigin: "https://mastodon.example",
          },
          mentions: [
            {
              mastodonAccountId: "bot-1",
              username: "lucky",
              acct: "lucky",
              url: "https://mastodon.example/@lucky",
              instanceOrigin: "https://mastodon.example",
            },
          ],
        },
      }),
      createCreationSecret: vi.fn(),
    });

    await expect(
      handler({ notificationId: "notification-invalid-publication" }),
    ).rejects.toEqual(
      new TaskHandlerError("target_status_publication_time_invalid"),
    );
    expect(repository.upsertAccountIdentity).not.toHaveBeenCalled();
    expect(repository.upsertTargetPostIdentity).not.toHaveBeenCalled();
  });

  it.each([
    {
      visibility: "private",
      organizerAcct: "ryan",
      organizerOrigin: "https://mastodon.example",
      classification: PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS.privateEvent,
      feedbackCode: "unsupported_private_event",
    },
    {
      visibility: "direct",
      organizerAcct: "ryan",
      organizerOrigin: "https://mastodon.example",
      classification: PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS.directMention,
      feedbackCode: "unsupported_direct_mention",
    },
  ] as const)(
    "routes $classification through unsupported feedback without creating a link",
    async ({
      visibility,
      organizerAcct,
      organizerOrigin,
      classification,
      feedbackCode,
    }) => {
      const repository = createRepository();
      vi.mocked(repository.upsertAccountIdentity).mockResolvedValue({
        kind: "resolved",
        account: { accountId: "organizer-1" },
      });
      const createCreationSecret = vi.fn();
      const handler = createProcessMentionNotificationHandler({
        repository,
        botAccountId: "bot-1",
        botObservationConnectionId,
        prepareSourceConnection: prepareSourceConnection(),
        clock: () => now,
        loadNotification: vi.fn().mockResolvedValue({
          notificationId: `notification-${classification}`,
          notificationType: "mention",
          account: {
            mastodonAccountId: "organizer-external-1",
            username: "ryan",
            acct: organizerAcct,
            displayName: "Ryan",
            url: "https://mastodon.example/@ryan",
            instanceOrigin: organizerOrigin,
          },
          status: {
            mastodonStatusId: `status-${classification}`,
            uri: "https://mastodon.example/users/ryan/statuses/2",
            url: "https://mastodon.example/@ryan/2",
            visibility,
            content: "@lucky draw",
            author: {
              mastodonAccountId: "organizer-external-1",
              username: "ryan",
              acct: organizerAcct,
              displayName: "Ryan",
              url: "https://mastodon.example/@ryan",
              instanceOrigin: organizerOrigin,
            },
            mentions: [
              {
                mastodonAccountId: "bot-1",
                username: "lucky",
                acct: "lucky",
                url: "https://mastodon.example/@lucky",
                instanceOrigin: "https://mastodon.example",
              },
            ],
          },
        }),
        createCreationSecret,
      });

      await handler({ notificationId: `notification-${classification}` });

      expect(repository.recordInboundNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          notificationId: `notification-${classification}`,
          processingState: "ignored",
          reasonCode: feedbackCode,
        }),
      );
      expect(repository.enqueueTask).toHaveBeenCalledWith({
        taskType: "publish_unsupported_feedback",
        idempotencyKey: `publish_unsupported_feedback:notification-${classification}`,
        payload: {
          classification,
          recipientAccountId: "organizer-1",
          replyToStatusId: `status-${classification}`,
        },
        runAt: now,
      });
      expect(repository.upsertTargetPostIdentity).not.toHaveBeenCalled();
      expect(repository.createCreationLink).not.toHaveBeenCalled();
      expect(createCreationSecret).not.toHaveBeenCalled();
    },
  );
});

describe("publish_creation_link", () => {
  it("decrypts the token server-side and publishes one direct organizer reply", async () => {
    const repository = createRepository();
    vi.mocked(repository.findCreationLink).mockResolvedValue({
      creationLinkId: "link-1",
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
      encryptedToken: "encrypted-token-envelope",
    });
    vi.mocked(repository.findTargetPost).mockResolvedValue({
      targetPostId: "target-1",
      mastodonStatusId: "status-1",
      visibility: "public",
    });
    vi.mocked(repository.findAccount).mockResolvedValue({
      accountId: "organizer-1",
      acct: "ryan",
    });
    vi.mocked(repository.createPublication).mockResolvedValue({
      publicationId: "publication-1",
      state: "pending",
    });
    const publish = vi.fn().mockResolvedValue({
      statusId: "bot-status-1",
      url: "https://mastodon.example/@lucky/bot-status-1",
    });
    const decryptCreationToken = vi.fn().mockReturnValue("plaintext-token");

    const handler = createPublishCreationLinkHandler({
      repository,
      publish,
      decryptCreationToken,
      publicWebOrigin: "https://giveaway.example/",
      locale: "zh-CN",
    });

    await handler({ creationLinkId: "link-1" });

    expect(decryptCreationToken).toHaveBeenCalledWith(
      "encrypted-token-envelope",
    );
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({
        visibility: "direct",
        inReplyToStatusId: "status-1",
        kind: "creation_link",
        idempotencyKey: "lucky-mastodon:publication:v1:creation_link:status-1",
        status: expect.stringContaining(
          "https://giveaway.example/zh-CN/create/plaintext-token",
        ),
      }),
    );
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({ status: expect.stringContaining("@ryan") }),
    );
    expect(repository.markPublicationPublished).toHaveBeenCalledWith({
      publicationId: "publication-1",
      mastodonStatusId: "bot-status-1",
      mastodonStatusUrl: "https://mastodon.example/@lucky/bot-status-1",
    });
    expect(repository.markCreationLinkDelivered).toHaveBeenCalledWith(
      "link-1",
      "publication-1",
    );
  });

  it("does not decrypt or republish a known successful publication", async () => {
    const repository = createRepository();
    vi.mocked(repository.findCreationLink).mockResolvedValue({
      creationLinkId: "link-1",
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
      encryptedToken: "encrypted-token-envelope",
    });
    vi.mocked(repository.findTargetPost).mockResolvedValue({
      targetPostId: "target-1",
      mastodonStatusId: "status-1",
      visibility: "public",
    });
    vi.mocked(repository.findAccount).mockResolvedValue({
      accountId: "organizer-1",
      acct: "ryan",
    });
    vi.mocked(repository.createPublication).mockResolvedValue({
      publicationId: "publication-1",
      state: "published",
    });
    const publish = vi.fn();
    const decryptCreationToken = vi.fn();

    const handler = createPublishCreationLinkHandler({
      repository,
      publish,
      decryptCreationToken,
      publicWebOrigin: "https://giveaway.example",
      locale: "zh-CN",
    });

    await handler({ creationLinkId: "link-1" });

    expect(decryptCreationToken).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    expect(repository.markCreationLinkDelivered).toHaveBeenCalledWith(
      "link-1",
      "publication-1",
    );
  });
});

describe("publish_event_notification", () => {
  it("publishes with the target post visibility", async () => {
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
      mastodonStatusId: "status-1",
      visibility: "unlisted",
    });
    vi.mocked(repository.createPublication).mockResolvedValue({
      publicationId: "publication-event-1",
      state: "pending",
    });
    const publish = vi.fn().mockResolvedValue({
      statusId: "bot-event-1",
      url: "https://mastodon.example/@lucky/bot-event-1",
    });

    const handler = createPublishEventNotificationHandler({
      repository,
      publish,
      publicWebOrigin: "https://giveaway.example",
      locale: "zh-CN",
    });

    await handler({ eventId: "event-1" });

    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({
        visibility: "unlisted",
        inReplyToStatusId: "status-1",
        kind: "event_notification",
        idempotencyKey:
          "lucky-mastodon:publication:v1:event_notification:event-1",
        status: expect.stringContaining(
          "https://giveaway.example/zh-CN/giveaways/public-1",
        ),
      }),
    );
    expect(repository.markPublicationPublished).toHaveBeenCalledWith({
      publicationId: "publication-event-1",
      mastodonStatusId: "bot-event-1",
      mastodonStatusUrl: "https://mastodon.example/@lucky/bot-event-1",
    });
    expect(repository.markEventPublication).toHaveBeenCalledWith(
      "event-1",
      "publication-event-1",
    );
  });

  it("records publication failure and fails the created event", async () => {
    const repository = createRepository();
    vi.mocked(repository.findEvent).mockResolvedValue({
      eventId: "event-1",
      publicId: "public-1",
      targetPostId: "target-1",
      title: null,
      deadlineAt: new Date("2026-07-19T04:00:00.000Z"),
      displayTimezone: "Asia/Shanghai",
      state: "active",
    });
    vi.mocked(repository.findTargetPost).mockResolvedValue({
      targetPostId: "target-1",
      mastodonStatusId: "status-1",
      visibility: "public",
    });
    vi.mocked(repository.createPublication).mockResolvedValue({
      publicationId: "publication-event-1",
      state: "pending",
    });
    const publish = vi.fn().mockRejectedValue(new Error("network failure"));

    const handler = createPublishEventNotificationHandler({
      repository,
      publish,
      publicWebOrigin: "https://giveaway.example",
      locale: "zh-CN",
    });

    await expect(handler({ eventId: "event-1" })).rejects.toThrow(
      "network failure",
    );
    expect(repository.markPublicationFailed).toHaveBeenCalledWith({
      publicationId: "publication-event-1",
      errorCode: "mastodon_publication_failed",
    });
    expect(repository.failEvent).toHaveBeenCalledWith(
      "event-1",
      "event_notification_publication_failed",
    );
  });
});

describe("durable task polling", () => {
  it("dispatches a claimed task and records success", async () => {
    const taskStore = {
      claimNextTask: vi.fn().mockResolvedValue({
        taskId: "task-1",
        taskType: "publish_creation_link",
        payload: { creationLinkId: "link-1" },
      }),
      succeedTask: vi.fn(),
      failTask: vi.fn(),
    };
    const publishCreationLink = vi.fn();
    const executor = createDurableTaskExecutor({
      taskStore,
      leaseOwner: "worker-1",
      clock: () => now,
      handlers: {
        process_mention_notification: vi.fn(),
        publish_creation_link: publishCreationLink,
        publish_event_notification: vi.fn(),
        publish_unsupported_feedback: vi.fn(),
        close_public_giveaway: vi.fn(),
        freeze_favorite_candidates: vi.fn(),
        finalize_public_giveaway_snapshot: vi.fn(),
        wait_public_randomness: vi.fn(),
        publish_result_notification: vi.fn(),
      },
    });

    expect(await executor.pollOnce()).toBe(true);

    expect(taskStore.claimNextTask).toHaveBeenCalledWith({
      leaseOwner: "worker-1",
      now,
      leaseExpiresAt: new Date("2026-07-18T04:00:30.000Z"),
    });
    expect(publishCreationLink).toHaveBeenCalledWith({
      creationLinkId: "link-1",
    });
    expect(taskStore.succeedTask).toHaveBeenCalledWith("task-1");
    expect(taskStore.failTask).not.toHaveBeenCalled();
  });

  it("records a stable failure code when payload validation fails", async () => {
    const taskStore = {
      claimNextTask: vi.fn().mockResolvedValue({
        taskId: "task-1",
        taskType: "publish_event_notification",
        payload: {},
      }),
      succeedTask: vi.fn(),
      failTask: vi.fn(),
    };
    const executor = createDurableTaskExecutor({
      taskStore,
      leaseOwner: "worker-1",
      clock: () => now,
      handlers: {
        process_mention_notification: vi.fn(),
        publish_creation_link: vi.fn(),
        publish_event_notification: vi.fn(),
        publish_unsupported_feedback: vi.fn(),
        close_public_giveaway: vi.fn(),
        freeze_favorite_candidates: vi.fn(),
        finalize_public_giveaway_snapshot: vi.fn(),
        wait_public_randomness: vi.fn(),
        publish_result_notification: vi.fn(),
      },
    });

    expect(await executor.pollOnce()).toBe(true);

    expect(taskStore.failTask).toHaveBeenCalledWith(
      "task-1",
      "invalid_task_payload",
    );
    expect(taskStore.succeedTask).not.toHaveBeenCalled();
  });
});
