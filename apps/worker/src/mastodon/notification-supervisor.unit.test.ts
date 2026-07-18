import { describe, expect, it, vi } from "vitest";
import type { WorkerMastodonNotification } from "../tasks/public-giveaway-creation.js";
import { createNotificationSupervisor } from "./notification-supervisor.js";

const notification: WorkerMastodonNotification = {
  notificationId: "notification-1",
  notificationType: "mention",
  account: {
    mastodonAccountId: "organizer-1",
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
    content: "@lucky draw",
    author: {
      mastodonAccountId: "organizer-1",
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
});
