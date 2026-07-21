import { describe, expect, it, vi } from "vitest";
import type { WorkerMastodonNotification } from "../tasks/public-giveaway-creation.js";
import {
  createNotificationSupervisor,
  type NotificationConnection,
} from "./notification-supervisor.js";

const notification: WorkerMastodonNotification = {
  notificationId: "notification-1",
  notificationType: "mention",
  account: {
    mastodonAccountId: "organizer-1",
    canonicalActorUri: "https://mastodon.example/users/ryan",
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
    contentWarning: "",
    content: "@lucky draw",
    publishedAt: new Date("2026-07-18T03:55:00.000Z"),
    author: {
      mastodonAccountId: "organizer-1",
      canonicalActorUri: "https://mastodon.example/users/ryan",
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
};

describe("notification supervisor", () => {
  it("forwards notifications and closes the connection on shutdown", async () => {
    let finishStream: (() => void) | undefined;
    const close = vi.fn(() => finishStream?.());
    const connect = vi.fn().mockResolvedValue({
      notifications: (async function* () {
        yield notification;
        await new Promise<void>((resolve) => {
          finishStream = resolve;
        });
      })(),
      close,
    });
    const onNotification = vi.fn();
    const supervisor = createNotificationSupervisor({
      connect,
      onNotification,
      reconnectDelayMs: 1,
    });
    const controller = new AbortController();

    const running = supervisor.run(controller.signal);
    await vi.waitFor(() =>
      expect(onNotification).toHaveBeenCalledWith(notification),
    );
    controller.abort();
    await running;

    expect(connect).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("logs a disconnect and waits before reconnecting", async () => {
    const controller = new AbortController();
    const failure = new Error("stream unavailable");
    const logger = { error: vi.fn(), info: vi.fn() };
    const sleep = vi.fn(async (_milliseconds: number, signal: AbortSignal) => {
      expect(signal).toBe(controller.signal);
      controller.abort();
    });
    const connect = vi.fn().mockRejectedValue(failure);

    await createNotificationSupervisor({
      connect,
      onNotification: vi.fn(),
      reconnectDelayMs: 25,
      sleep,
      logger,
    }).run(controller.signal);

    expect(logger.error).toHaveBeenCalledWith(
      "Mastodon notification stream disconnected.",
      failure,
    );
    expect(logger.info).not.toHaveBeenCalled();
    expect(sleep).toHaveBeenCalledWith(25, controller.signal);
  });

  it("closes a connection that arrives after shutdown", async () => {
    const controller = new AbortController();
    let resolveConnection:
      | ((connection: NotificationConnection) => void)
      | undefined;
    const close = vi.fn();
    const connect = vi.fn(
      () =>
        new Promise<NotificationConnection>((resolve) => {
          resolveConnection = resolve;
        }),
    );
    const running = createNotificationSupervisor({
      connect,
      onNotification: vi.fn(),
    }).run(controller.signal);

    await vi.waitFor(() => expect(connect).toHaveBeenCalledOnce());
    controller.abort();
    resolveConnection?.({
      notifications: (async function* () {})(),
      close,
    });
    await running;

    expect(close).toHaveBeenCalledOnce();
  });

  it("interrupts the default reconnect delay when aborted", async () => {
    const controller = new AbortController();
    const close = vi.fn();
    const connect = vi.fn().mockResolvedValue({
      notifications: (async function* () {})(),
      close,
    });
    const logger = { error: vi.fn(), info: vi.fn() };
    const running = createNotificationSupervisor({
      connect,
      onNotification: vi.fn(),
      reconnectDelayMs: 60_000,
      logger,
    }).run(controller.signal);

    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
    controller.abort();
    await running;

    expect(logger.info).toHaveBeenCalledWith(
      "Mastodon notification stream connected.",
    );
    expect(logger.error).not.toHaveBeenCalled();
  });
});
