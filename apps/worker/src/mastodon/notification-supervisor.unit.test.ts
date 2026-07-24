import { describe, expect, it, vi } from "vitest";
import type { WorkerMastodonNotification } from "../tasks/public-giveaway-creation.js";
import {
  createNotificationSupervisor,
  type NotificationConnection,
} from "./notification-supervisor.js";

function createNotification(id: string): WorkerMastodonNotification {
  return {
    notificationId: id,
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
    status: null,
  };
}

function heldConnection(
  notifications: readonly WorkerMastodonNotification[],
): NotificationConnection {
  let finish: (() => void) | undefined;
  return {
    notifications: (async function* () {
      yield* notifications;
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
    })(),
    close: vi.fn(() => finish?.()),
  };
}

function createDependencies(
  controller: AbortController,
  overrides: Record<string, unknown> = {},
) {
  return {
    connect: vi.fn().mockResolvedValue(heldConnection([])),
    findCheckpoint: vi
      .fn()
      .mockResolvedValue({ lastCommittedNotificationId: "cursor-1" }),
    findStoredBaselineNotificationId: vi.fn().mockResolvedValue(null),
    initializeCheckpoint: vi
      .fn()
      .mockImplementation(async (lastCommittedNotificationId) => ({
        lastCommittedNotificationId,
      })),
    findNewestMentionNotificationId: vi.fn().mockResolvedValue(null),
    listMentionNotificationsPage: vi.fn().mockResolvedValue([]),
    markCatchupStarted: vi.fn(),
    markCatchupCompleted: vi.fn(),
    onNotification: vi.fn(),
    recordRecoveryFailure: vi.fn().mockImplementation(async () => {
      controller.abort();
      return { nextProbeAt: null };
    }),
    markRecoveryRecovered: vi.fn(),
    sleep: vi.fn(),
    clock: () => new Date("2026-07-18T04:00:00.000Z"),
    ...overrides,
  };
}

describe("notification supervisor", () => {
  it("uses a newest retained mention as the first-deployment baseline and only processes buffered live work", async () => {
    const controller = new AbortController();
    const live = createNotification("live-1");
    const onNotification = vi.fn(async () => controller.abort());
    const dependencies = createDependencies(controller, {
      connect: vi.fn().mockResolvedValue(heldConnection([live])),
      findCheckpoint: vi.fn().mockResolvedValue(null),
      findNewestMentionNotificationId: vi.fn().mockResolvedValue("baseline-1"),
      onNotification,
    });

    await createNotificationSupervisor(dependencies).run(controller.signal);

    expect(dependencies.initializeCheckpoint).toHaveBeenCalledWith(
      "baseline-1",
    );
    expect(dependencies.listMentionNotificationsPage).not.toHaveBeenCalled();
    expect(onNotification).toHaveBeenCalledWith(live, "stream");
  });

  it("prefers the newest stored receipt when upgrading an existing database", async () => {
    const controller = new AbortController();
    const dependencies = createDependencies(controller, {
      findCheckpoint: vi.fn().mockResolvedValue(null),
      findStoredBaselineNotificationId: vi.fn().mockResolvedValue("stored-9"),
      markRecoveryRecovered: vi.fn(async () => controller.abort()),
    });

    await createNotificationSupervisor(dependencies).run(controller.signal);

    expect(dependencies.initializeCheckpoint).toHaveBeenCalledWith("stored-9");
    expect(dependencies.findNewestMentionNotificationId).not.toHaveBeenCalled();
  });

  it("stores a zero cursor without replaying history when the first baseline is empty", async () => {
    const controller = new AbortController();
    const live = createNotification("live-1");
    const dependencies = createDependencies(controller, {
      connect: vi.fn().mockResolvedValue(heldConnection([live])),
      findCheckpoint: vi.fn().mockResolvedValue(null),
      findNewestMentionNotificationId: vi.fn().mockResolvedValue(null),
      onNotification: vi.fn(async () => controller.abort()),
    });

    await createNotificationSupervisor(dependencies).run(controller.signal);

    expect(dependencies.initializeCheckpoint).toHaveBeenCalledWith("0");
    expect(dependencies.listMentionNotificationsPage).not.toHaveBeenCalled();
  });

  it("buffers the stream, commits catch-up oldest-first, then flushes live notifications", async () => {
    const controller = new AbortController();
    const catchupOld = createNotification("catchup-2");
    const catchupNew = createNotification("catchup-3");
    const live = createNotification("live-4");
    const order: string[] = [];
    const onNotification = vi.fn(async (notification, receivedVia) => {
      order.push(`${notification.notificationId}:${receivedVia}`);
      if (notification.notificationId === "live-4") {
        controller.abort();
      }
    });
    const dependencies = createDependencies(controller, {
      connect: vi.fn().mockResolvedValue(heldConnection([live])),
      listMentionNotificationsPage: vi
        .fn()
        .mockResolvedValue([catchupOld, catchupNew]),
      onNotification,
    });

    await createNotificationSupervisor(dependencies).run(controller.signal);

    expect(order).toEqual([
      "catchup-2:catchup",
      "catchup-3:catchup",
      "live-4:stream",
    ]);
    expect(dependencies.markCatchupStarted).toHaveBeenCalledOnce();
    expect(dependencies.markCatchupCompleted).toHaveBeenCalledOnce();
  });

  it("relies on durable receipt deduplication for stream/catch-up overlap", async () => {
    const controller = new AbortController();
    const overlap = createNotification("overlap-1");
    const onNotification = vi.fn(async (_notification, receivedVia) => {
      if (receivedVia === "stream") {
        controller.abort();
      }
    });
    const dependencies = createDependencies(controller, {
      connect: vi.fn().mockResolvedValue(heldConnection([overlap])),
      listMentionNotificationsPage: vi.fn().mockResolvedValue([overlap]),
      onNotification,
    });

    await createNotificationSupervisor(dependencies).run(controller.signal);

    expect(onNotification.mock.calls).toEqual([
      [overlap, "catchup"],
      [overlap, "stream"],
    ]);
  });

  it("keeps progress already committed before a later catch-up page fails", async () => {
    const controller = new AbortController();
    const page = Array.from({ length: 80 }, (_, index) =>
      createNotification(`catchup-${index + 2}`),
    );
    const listMentionNotificationsPage = vi
      .fn()
      .mockResolvedValueOnce(page)
      .mockRejectedValueOnce(new Error("page unavailable"));
    const onNotification = vi.fn();
    const dependencies = createDependencies(controller, {
      listMentionNotificationsPage,
      onNotification,
    });

    await createNotificationSupervisor(dependencies).run(controller.signal);

    expect(onNotification).toHaveBeenCalledTimes(80);
    expect(listMentionNotificationsPage).toHaveBeenNthCalledWith(
      2,
      "catchup-81",
      controller.signal,
    );
    expect(dependencies.markCatchupCompleted).not.toHaveBeenCalled();
    expect(dependencies.recordRecoveryFailure).toHaveBeenCalledOnce();
  });

  it("uses the durable recovery boundary before reconnecting after disconnect or rate limit", async () => {
    const controller = new AbortController();
    const now = new Date("2026-07-18T04:00:00.000Z");
    const failure = new Error("rate limited");
    const connect = vi.fn().mockRejectedValue(failure);
    const sleep = vi.fn(async () => controller.abort());
    const dependencies = createDependencies(controller, {
      connect,
      recordRecoveryFailure: vi.fn().mockResolvedValue({
        nextProbeAt: new Date("2026-07-18T04:02:00.000Z"),
      }),
      sleep,
      clock: () => now,
    });

    await createNotificationSupervisor(dependencies).run(controller.signal);

    expect(dependencies.recordRecoveryFailure).toHaveBeenCalledWith(failure);
    expect(sleep).toHaveBeenCalledWith(120_000, controller.signal);
  });

  it("closes a connection established after shutdown begins", async () => {
    const controller = new AbortController();
    const connection = heldConnection([]);
    const dependencies = createDependencies(controller, {
      connect: vi.fn(async () => {
        controller.abort();
        return connection;
      }),
    });

    await createNotificationSupervisor(dependencies).run(controller.signal);

    expect(connection.close).toHaveBeenCalledOnce();
    expect(dependencies.markRecoveryRecovered).not.toHaveBeenCalled();
  });

  it("skips an inclusive catch-up cursor and stops completion after abort", async () => {
    const controller = new AbortController();
    const cursor = createNotification("cursor-1");
    const next = createNotification("cursor-2");
    const onNotification = vi.fn(async () => controller.abort());
    const dependencies = createDependencies(controller, {
      listMentionNotificationsPage: vi.fn().mockResolvedValue([cursor, next]),
      onNotification,
    });

    await createNotificationSupervisor(dependencies).run(controller.signal);

    expect(onNotification).toHaveBeenCalledWith(next, "catchup");
    expect(onNotification).not.toHaveBeenCalledWith(cursor, "catchup");
    expect(dependencies.markCatchupCompleted).not.toHaveBeenCalled();
  });

  it("handles a normally ended stream through the fallback recovery path", async () => {
    const controller = new AbortController();
    const connection: NotificationConnection = {
      notifications: (async function* () {})(),
      close: vi.fn(),
    };
    const dependencies = createDependencies(controller, {
      connect: vi.fn().mockResolvedValue(connection),
      clock: undefined,
      sleep: undefined,
      recordRecoveryFailure: vi.fn(async () => {
        controller.abort();
        return { nextProbeAt: null };
      }),
    });

    await createNotificationSupervisor(dependencies).run(controller.signal);

    expect(dependencies.recordRecoveryFailure).toHaveBeenCalledWith(
      expect.objectContaining({ message: "notification_stream_ended" }),
    );
    expect(connection.close).toHaveBeenCalledOnce();
  });

  it("does not deliver buffered stream work after an external abort", async () => {
    const controller = new AbortController();
    const live = createNotification("live-after-abort");
    const connection: NotificationConnection = {
      notifications: (async function* () {
        yield live;
      })(),
      close: vi.fn(),
    };
    const dependencies = createDependencies(controller, {
      connect: vi.fn().mockResolvedValue(connection),
      markRecoveryRecovered: vi.fn(async () => controller.abort()),
    });

    await createNotificationSupervisor(dependencies).run(controller.signal);

    expect(dependencies.onNotification).not.toHaveBeenCalled();
    expect(dependencies.recordRecoveryFailure).not.toHaveBeenCalled();
  });
});
