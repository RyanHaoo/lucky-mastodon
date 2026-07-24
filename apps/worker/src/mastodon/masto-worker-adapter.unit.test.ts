import { InstanceOperationError } from "@lucky-mastodon/mastodon";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mastoMocks = vi.hoisted(() => ({
  createRestAPIClient: vi.fn(),
  createStreamingAPIClient: vi.fn(),
}));

vi.mock("masto", () => mastoMocks);

import { createMastoWorkerAdapter } from "./masto-worker-adapter.js";

const botAccount = {
  id: "bot-1",
  username: "lucky",
  acct: "lucky",
  displayName: "Lucky Bot",
  url: "https://social.example/@lucky",
};

const organizerAccount = {
  id: "organizer-1",
  username: "organizer",
  acct: "organizer",
  displayName: "Organizer",
  url: "https://social.example/@organizer",
};

function createStatus(overrides: Record<string, unknown> = {}) {
  return {
    id: "status-1",
    createdAt: "2026-07-18T08:00:00.000Z",
    uri: "https://social.example/users/organizer/statuses/status-1",
    url: "https://social.example/@organizer/status-1",
    visibility: "public",
    spoilerText: "Prize details",
    content: "<p>Giveaway</p>",
    account: organizerAccount,
    mentions: [
      {
        id: botAccount.id,
        username: botAccount.username,
        acct: botAccount.acct,
        url: botAccount.url,
      },
    ],
    ...overrides,
  };
}

function createNotification(overrides: Record<string, unknown> = {}) {
  return {
    id: "notification-1",
    type: "mention",
    account: organizerAccount,
    status: createStatus(),
    ...overrides,
  };
}

function createRestFixtures() {
  const verifyCredentials = vi.fn().mockResolvedValue(botAccount);
  const notificationFetch = vi.fn().mockResolvedValue(createNotification());
  const notificationSelect = vi.fn(() => ({ fetch: notificationFetch }));
  const notificationList = vi.fn().mockResolvedValue([createNotification()]);
  const publish = vi.fn();
  const accountStatusesList = vi.fn().mockResolvedValue([]);
  const accountSelect = vi.fn(() => ({
    statuses: { list: accountStatusesList },
  }));
  const instanceFetch = vi.fn();
  const statusFetch = vi.fn().mockResolvedValue(createStatus());
  const statusSelect = vi.fn(() => ({ fetch: statusFetch }));

  const botRest = {
    v1: {
      accounts: { verifyCredentials, $select: accountSelect },
      notifications: {
        $select: notificationSelect,
        list: notificationList,
      },
      statuses: { create: publish },
    },
    v2: { instance: { fetch: instanceFetch } },
  };
  const organizerRest = {
    v1: { statuses: { $select: statusSelect } },
  };

  mastoMocks.createRestAPIClient.mockImplementation(
    (options: { accessToken: string }) =>
      options.accessToken === "bot-token" ? botRest : organizerRest,
  );

  return {
    botRest,
    accountSelect,
    accountStatusesList,
    instanceFetch,
    notificationFetch,
    notificationList,
    notificationSelect,
    organizerRest,
    publish,
    statusFetch,
    statusSelect,
    verifyCredentials,
  };
}

function createAdapter() {
  return createMastoWorkerAdapter({
    mastodonOrigin: "https://social.example/some/path",
    mastodonApiOrigin: "http://mastodon-transport:4000/api",
    accessToken: "bot-token",
  });
}

describe("Masto Worker adapter", () => {
  beforeEach(() => {
    mastoMocks.createRestAPIClient.mockReset();
    mastoMocks.createStreamingAPIClient.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses the transport origin for REST while normalizing notification identities against the canonical origin", async () => {
    const rest = createRestFixtures();
    const adapter = createAdapter();

    await expect(adapter.getBotAccountId()).resolves.toBe("bot-1");
    await expect(adapter.loadNotification("notification/1")).resolves.toEqual({
      notificationId: "notification-1",
      notificationType: "mention",
      account: {
        mastodonAccountId: "organizer-1",
        instanceOrigin: "https://social.example",
        canonicalActorUri: null,
        username: "organizer",
        acct: "organizer",
        displayName: "Organizer",
        url: "https://social.example/@organizer",
      },
      status: expect.objectContaining({
        mastodonStatusId: "status-1",
        visibility: "public",
        contentWarning: "Prize details",
        publishedAt: new Date("2026-07-18T08:00:00.000Z"),
        author: expect.objectContaining({
          instanceOrigin: "https://social.example",
        }),
      }),
    });

    expect(mastoMocks.createRestAPIClient).toHaveBeenCalledWith({
      url: "http://mastodon-transport:4000",
      accessToken: "bot-token",
    });
    expect(rest.verifyCredentials).toHaveBeenCalledOnce();
    expect(rest.notificationSelect).toHaveBeenCalledWith("notification/1");
  });

  it("preserves remote canonical actor/status URIs and Bot-local reply IDs", async () => {
    const rest = createRestFixtures();
    rest.notificationFetch.mockResolvedValue(
      createNotification({
        account: {
          ...organizerAccount,
          acct: "organizer@remote.example",
          uri: "https://remote.example/users/organizer",
        },
        status: createStatus({
          id: "bot-local-status-42",
          uri: "https://remote.example/users/organizer/statuses/9001",
          account: {
            ...organizerAccount,
            acct: "organizer@remote.example",
            uri: "https://remote.example/users/organizer",
          },
        }),
      }),
    );

    const notification = await createAdapter().loadNotification("remote-1");

    expect(notification).toMatchObject({
      account: {
        mastodonAccountId: "organizer-1",
        canonicalActorUri: "https://remote.example/users/organizer",
      },
      status: {
        mastodonStatusId: "bot-local-status-42",
        uri: "https://remote.example/users/organizer/statuses/9001",
        author: {
          mastodonAccountId: "organizer-1",
          canonicalActorUri: "https://remote.example/users/organizer",
          instanceOrigin: "https://remote.example",
        },
      },
    });
  });

  it("falls back to the canonical origin when no transport override is configured", () => {
    createRestFixtures();

    createMastoWorkerAdapter({
      mastodonOrigin: "https://social.example/some/path",
      accessToken: "bot-token",
    });

    expect(mastoMocks.createRestAPIClient).toHaveBeenCalledWith({
      url: "https://social.example",
      accessToken: "bot-token",
    });
  });

  it("returns null only for missing notifications and propagates other transport failures", async () => {
    const rest = createRestFixtures();
    const adapter = createAdapter();

    rest.notificationFetch.mockRejectedValueOnce({ response: { status: 404 } });
    await expect(adapter.loadNotification("missing")).resolves.toBeNull();

    const unavailable = { response: { status: 503 } };
    rest.notificationFetch.mockRejectedValueOnce(unavailable);
    await expect(adapter.loadNotification("unavailable")).rejects.toMatchObject(
      {
        name: "InstanceOperationError",
        instanceOutcome: {
          classification: "recoverable_definite",
          code: "instance_server_unavailable",
        },
      },
    );
  });

  it("passes cancellation to Bot REST reads", async () => {
    const rest = createRestFixtures();
    const controller = new AbortController();

    await createAdapter().getBotAccountId(controller.signal);

    expect(rest.verifyCredentials).toHaveBeenCalledWith(undefined, {
      requestInit: { signal: controller.signal },
    });
  });

  it("reads mention-only catch-up pages oldest-first with an opaque cursor and abort signal", async () => {
    const rest = createRestFixtures();
    rest.notificationList.mockResolvedValue([
      createNotification({ id: "notification-new" }),
      createNotification({ id: "notification-old" }),
    ]);
    const controller = new AbortController();

    await expect(
      createAdapter().listMentionNotificationsPage(
        "opaque/cursor",
        controller.signal,
      ),
    ).resolves.toEqual([
      expect.objectContaining({ notificationId: "notification-old" }),
      expect.objectContaining({ notificationId: "notification-new" }),
    ]);
    expect(rest.notificationList).toHaveBeenCalledWith(
      {
        types: ["mention"],
        limit: 80,
        minId: "opaque/cursor",
      },
      { requestInit: { signal: controller.signal } },
    );
  });

  it("reads only the newest retained mention ID for first-start baseline", async () => {
    const rest = createRestFixtures();
    rest.notificationList.mockResolvedValue([
      createNotification({ id: "newest-mention" }),
    ]);

    await expect(
      createAdapter().findNewestMentionNotificationId(),
    ).resolves.toBe("newest-mention");
    expect(rest.notificationList).toHaveBeenCalledWith(
      { types: ["mention"], limit: 1 },
      undefined,
    );
  });

  it("classifies an uncertain publication failure as ambiguous", async () => {
    const rest = createRestFixtures();
    rest.publish.mockRejectedValueOnce({ response: { status: 503 } });

    const result = createAdapter().publish({
      kind: "result_notification",
      status: "Result",
      visibility: "public",
      inReplyToStatusId: "status-1",
      idempotencyKey: "result:event-1",
    });

    await expect(result).rejects.toBeInstanceOf(InstanceOperationError);
    await expect(result).rejects.toMatchObject({
      instanceOutcome: {
        classification: "recoverable_ambiguous",
        code: "instance_server_unavailable",
      },
    });
  });

  it("falls back to the canonical origin and preserves a notification without a status", async () => {
    const rest = createRestFixtures();
    rest.notificationFetch.mockResolvedValue(
      createNotification({ status: null }),
    );
    const adapter = createMastoWorkerAdapter({
      mastodonOrigin: "https://social.example/path",
      accessToken: "bot-token",
    });

    await expect(adapter.loadNotification("notification-1")).resolves.toEqual(
      expect.objectContaining({ status: null }),
    );
    expect(mastoMocks.createRestAPIClient).toHaveBeenCalledWith({
      url: "https://social.example",
      accessToken: "bot-token",
    });
  });

  it("rejects invalid publication timestamps from Mastodon", async () => {
    const rest = createRestFixtures();
    rest.notificationFetch.mockResolvedValue(
      createNotification({
        status: createStatus({ createdAt: "not-a-timestamp" }),
      }),
    );

    await expect(
      createAdapter().loadNotification("notification-1"),
    ).rejects.toThrow("Status publication timestamp is invalid");
  });

  it("publishes a reply with its idempotency key and normalizes the response", async () => {
    const rest = createRestFixtures();
    const adapter = createAdapter();
    rest.publish.mockResolvedValue({
      id: "published-1",
      createdAt: "2026-07-18T08:00:00.000Z",
      uri: "https://social.example/users/lucky/statuses/published-1",
      url: "https://social.example/@lucky/published-1",
      visibility: "unlisted",
    });

    await expect(
      adapter.publish({
        kind: "result_notification",
        status: "The result",
        visibility: "unlisted",
        inReplyToStatusId: "event-status-1",
        idempotencyKey: "result:event-1",
      }),
    ).resolves.toEqual({
      statusId: "published-1",
      uri: "https://social.example/users/lucky/statuses/published-1",
      url: "https://social.example/@lucky/published-1",
      visibility: "unlisted",
      acceptedAt: new Date("2026-07-18T08:00:00.000Z"),
      idempotencyKey: "result:event-1",
    });
    expect(rest.publish).toHaveBeenCalledWith(
      {
        status: "The result",
        visibility: "unlisted",
        inReplyToId: "event-status-1",
      },
      {
        requestInit: {
          headers: { "Idempotency-Key": "result:event-1" },
        },
      },
    );
  });

  it("pages Bot statuses and normalizes reconciliation fields without link href noise", async () => {
    const rest = createRestFixtures();
    rest.accountStatusesList.mockResolvedValue([
      createStatus({
        id: "bot-status-1",
        content:
          '<p>@organizer Result <a href="https://tracking.invalid">details</a></p>',
        inReplyToId: "reply-1",
      }),
    ]);
    const controller = new AbortController();

    await expect(
      createAdapter().listBotPublicationStatusesPage(
        "bot-1",
        "opaque-cursor",
        controller.signal,
      ),
    ).resolves.toEqual({
      statuses: [
        {
          statusId: "bot-status-1",
          uri: "https://social.example/users/organizer/statuses/status-1",
          url: "https://social.example/@organizer/status-1",
          visibility: "public",
          replyToStatusId: "reply-1",
          normalizedContent: "@organizer Result details",
          acceptedAt: new Date("2026-07-18T08:00:00.000Z"),
        },
      ],
      nextCursor: null,
    });
    expect(rest.accountSelect).toHaveBeenCalledWith("bot-1");
    expect(rest.accountStatusesList).toHaveBeenCalledWith(
      { limit: 40, maxId: "opaque-cursor" },
      { requestInit: { signal: controller.signal } },
    );
  });

  it("filters streaming events, normalizes notifications, and closes all streaming resources", async () => {
    const rest = createRestFixtures();
    rest.instanceFetch.mockResolvedValue({
      configuration: {
        urls: { streaming: "ws://mastodon-transport:4000/api/v1/streaming" },
      },
    });
    const unsubscribe = vi.fn();
    const close = vi.fn();
    const subscription = {
      async *[Symbol.asyncIterator]() {
        yield { event: "status.update", payload: createStatus() };
        yield { event: "notification", payload: createNotification() };
      },
      unsubscribe,
    };
    mastoMocks.createStreamingAPIClient.mockReturnValue({
      user: { notification: { subscribe: () => subscription } },
      close,
    });
    const adapter = createAdapter();

    const connection = await adapter.connectNotifications();
    const iterator = connection.notifications[Symbol.asyncIterator]();
    await expect(iterator.next()).resolves.toEqual({
      done: false,
      value: expect.objectContaining({
        notificationId: "notification-1",
        account: expect.objectContaining({
          instanceOrigin: "https://social.example",
        }),
      }),
    });
    await expect(iterator.next()).resolves.toEqual({
      done: true,
      value: undefined,
    });

    expect(mastoMocks.createStreamingAPIClient).toHaveBeenCalledWith({
      streamingApiUrl: "ws://mastodon-transport:4000/api/v1/streaming",
      accessToken: "bot-token",
      retry: false,
      useInsecureAccessToken: false,
    });
    connection.close();
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });
});
