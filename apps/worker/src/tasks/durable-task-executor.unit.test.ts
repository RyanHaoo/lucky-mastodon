import { PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS } from "@lucky-mastodon/domain";
import { describe, expect, it, vi } from "vitest";
import {
  createDurableTaskExecutor,
  type DurableTaskStore,
  type PublicGiveawayTaskHandlers,
} from "./durable-task-executor.js";
import { TaskHandlerError } from "./public-giveaway-creation.js";

const now = new Date("2026-07-18T04:00:00.000Z");

function createTaskStore(): DurableTaskStore {
  return {
    claimNextTask: vi.fn(),
    succeedTask: vi.fn(),
    failTask: vi.fn(),
    retryTask: vi.fn(),
  };
}

function createHandlers(): PublicGiveawayTaskHandlers {
  return {
    process_mention_notification: vi.fn(),
    publish_creation_link: vi.fn(),
    publish_event_notification: vi.fn(),
    publish_unsupported_feedback: vi.fn(),
    close_public_giveaway: vi.fn(),
    freeze_favorite_candidates: vi.fn(),
    finalize_public_giveaway_snapshot: vi.fn(),
    wait_public_randomness: vi.fn(),
    publish_result_notification: vi.fn(),
    cleanup_event_authorization: vi.fn(),
    check_event_authorization: vi.fn(),
    publish_authorization_renewal: vi.fn(),
  };
}

const dispatchCases = [
  ["process_mention_notification", { notificationId: "notification-1" }],
  ["publish_creation_link", { creationLinkId: "creation-link-1" }],
  ["publish_event_notification", { eventId: "event-1" }],
  [
    "publish_unsupported_feedback",
    {
      classification: PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS.privateEvent,
      recipientAccountId: "account-1",
      replyToStatusId: "status-1",
    },
  ],
  [
    "publish_unsupported_feedback",
    {
      instanceCode: "instance_response_invalid",
      recipientAccountId: "account-1",
      replyToStatusId: "status-remote",
    },
  ],
  ["close_public_giveaway", { eventId: "event-1" }],
  [
    "freeze_favorite_candidates",
    { eventId: "event-1", snapshotId: "snapshot-1" },
  ],
  [
    "finalize_public_giveaway_snapshot",
    { eventId: "event-1", snapshotId: "snapshot-1" },
  ],
  ["wait_public_randomness", { eventId: "event-1" }],
  ["publish_result_notification", { eventId: "event-1" }],
  ["cleanup_event_authorization", { eventId: "event-1" }],
  ["check_event_authorization", { eventId: "event-1" }],
  ["publish_authorization_renewal", { renewalLinkId: "renewal-1" }],
] as const;

describe("durable task dispatch", () => {
  it.each(dispatchCases)(
    "dispatches %s and records task success",
    async (taskType, payload) => {
      const taskStore = createTaskStore();
      vi.mocked(taskStore.claimNextTask).mockResolvedValue({
        taskId: `task-${taskType}`,
        taskType,
        payload,
      });
      const handlers = createHandlers();
      const executor = createDurableTaskExecutor({
        taskStore,
        handlers,
        leaseOwner: "worker-1",
        clock: () => now,
        leaseDurationMs: 5_000,
      });

      await expect(executor.pollOnce()).resolves.toBe(true);

      expect(taskStore.claimNextTask).toHaveBeenCalledWith({
        leaseOwner: "worker-1",
        now,
        leaseExpiresAt: new Date("2026-07-18T04:00:05.000Z"),
      });
      expect(handlers[taskType]).toHaveBeenCalledWith(
        taskType === "process_mention_notification"
          ? { ...payload, attemptCount: 1 }
          : payload,
      );
      expect(taskStore.succeedTask).toHaveBeenCalledWith(`task-${taskType}`);
      expect(taskStore.failTask).not.toHaveBeenCalled();
    },
  );

  it("returns false when no task is available", async () => {
    const taskStore = createTaskStore();
    vi.mocked(taskStore.claimNextTask).mockResolvedValue(null);
    const executor = createDurableTaskExecutor({
      taskStore,
      handlers: createHandlers(),
      leaseOwner: "worker-1",
      clock: () => now,
    });

    await expect(executor.pollOnce()).resolves.toBe(false);
    expect(taskStore.succeedTask).not.toHaveBeenCalled();
    expect(taskStore.failTask).not.toHaveBeenCalled();
  });

  it("records a handler's stable error code and logs the failure", async () => {
    const taskStore = createTaskStore();
    vi.mocked(taskStore.claimNextTask).mockResolvedValue({
      taskId: "task-close",
      taskType: "close_public_giveaway",
      payload: { eventId: "event-1" },
    });
    const handlers = createHandlers();
    const error = new TaskHandlerError("event_not_active");
    vi.mocked(handlers.close_public_giveaway).mockRejectedValue(error);
    const logger = { error: vi.fn() };
    const executor = createDurableTaskExecutor({
      taskStore,
      handlers,
      leaseOwner: "worker-1",
      logger,
    });

    await expect(executor.pollOnce()).resolves.toBe(true);
    expect(taskStore.failTask).toHaveBeenCalledWith(
      "task-close",
      "event_not_active",
    );
    expect(taskStore.succeedTask).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      "Durable task task-close failed with event_not_active.",
    );
  });

  it("releases the lease and schedules an explicit retry", async () => {
    const retryAt = new Date("2026-07-18T04:01:00.000Z");
    const taskStore = createTaskStore();
    vi.mocked(taskStore.claimNextTask).mockResolvedValue({
      taskId: "task-retry",
      taskType: "close_public_giveaway",
      payload: { eventId: "event-1" },
    });
    const handlers = createHandlers();
    vi.mocked(handlers.close_public_giveaway).mockRejectedValue(
      new TaskHandlerError("remote_timeout", { retryable: true, retryAt }),
    );
    const executor = createDurableTaskExecutor({
      taskStore,
      handlers,
      leaseOwner: "worker-1",
    });

    await expect(executor.pollOnce()).resolves.toBe(true);
    expect(taskStore.retryTask).toHaveBeenCalledWith({
      taskId: "task-retry",
      errorCode: "remote_timeout",
      retryAt,
    });
    expect(taskStore.failTask).not.toHaveBeenCalled();
  });

  it("fails retryable errors when no retry time is supplied", async () => {
    const taskStore = createTaskStore();
    vi.mocked(taskStore.claimNextTask).mockResolvedValue({
      taskId: "task-exhausted",
      taskType: "close_public_giveaway",
      payload: { eventId: "event-1" },
    });
    const handlers = createHandlers();
    vi.mocked(handlers.close_public_giveaway).mockRejectedValue(
      new TaskHandlerError("remote_timeout", { retryable: true }),
    );
    const executor = createDurableTaskExecutor({
      taskStore,
      handlers,
      leaseOwner: "worker-1",
    });

    await executor.pollOnce();
    expect(taskStore.failTask).toHaveBeenCalledWith(
      "task-exhausted",
      "remote_timeout",
    );
    expect(taskStore.retryTask).not.toHaveBeenCalled();
  });

  it("fails a retryable task after the third bounded attempt", async () => {
    const retryAt = new Date("2026-07-18T04:01:00.000Z");
    const taskStore = createTaskStore();
    vi.mocked(taskStore.claimNextTask).mockResolvedValue({
      taskId: "task-exhausted",
      taskType: "close_public_giveaway",
      payload: { eventId: "event-1" },
      attemptCount: 3,
    });
    const handlers = createHandlers();
    vi.mocked(handlers.close_public_giveaway).mockRejectedValue(
      new TaskHandlerError("remote_timeout", { retryable: true, retryAt }),
    );
    const executor = createDurableTaskExecutor({
      taskStore,
      handlers,
      leaseOwner: "worker-1",
    });

    await executor.pollOnce();

    expect(taskStore.failTask).toHaveBeenCalledWith(
      "task-exhausted",
      "remote_timeout",
    );
    expect(taskStore.retryTask).not.toHaveBeenCalled();
  });

  it("normalizes unexpected handler failures", async () => {
    const taskStore = createTaskStore();
    vi.mocked(taskStore.claimNextTask).mockResolvedValue({
      taskId: "task-result",
      taskType: "publish_result_notification",
      payload: { eventId: "event-1" },
    });
    const handlers = createHandlers();
    vi.mocked(handlers.publish_result_notification).mockRejectedValue(
      new Error("connection reset"),
    );
    const executor = createDurableTaskExecutor({
      taskStore,
      handlers,
      leaseOwner: "worker-1",
    });

    await expect(executor.pollOnce()).resolves.toBe(true);
    expect(taskStore.failTask).toHaveBeenCalledWith(
      "task-result",
      "task_handler_failed",
    );
  });

  it("rejects unsupported task types with a stable code", async () => {
    const taskStore = createTaskStore();
    vi.mocked(taskStore.claimNextTask).mockResolvedValue({
      taskId: "task-future",
      taskType: "future_task",
      payload: {},
    });
    const executor = createDurableTaskExecutor({
      taskStore,
      handlers: createHandlers(),
      leaseOwner: "worker-1",
    });

    await expect(executor.pollOnce()).resolves.toBe(true);
    expect(taskStore.failTask).toHaveBeenCalledWith(
      "task-future",
      "unsupported_task_type",
    );
  });

  it.each([
    ["missing required field", {}],
    ["non-string required field", { eventId: 42 }],
    ["empty required field", { eventId: "" }],
  ])("rejects a %s as an invalid payload", async (_label, payload) => {
    const taskStore = createTaskStore();
    vi.mocked(taskStore.claimNextTask).mockResolvedValue({
      taskId: "task-invalid",
      taskType: "close_public_giveaway",
      payload,
    });
    const executor = createDurableTaskExecutor({
      taskStore,
      handlers: createHandlers(),
      leaseOwner: "worker-1",
    });

    await expect(executor.pollOnce()).resolves.toBe(true);
    expect(taskStore.failTask).toHaveBeenCalledWith(
      "task-invalid",
      "invalid_task_payload",
    );
  });

  it("rejects an unknown unsupported-feedback classification", async () => {
    const taskStore = createTaskStore();
    vi.mocked(taskStore.claimNextTask).mockResolvedValue({
      taskId: "task-feedback",
      taskType: "publish_unsupported_feedback",
      payload: {
        classification: "future_feature",
        recipientAccountId: "account-1",
        replyToStatusId: "status-1",
      },
    });
    const executor = createDurableTaskExecutor({
      taskStore,
      handlers: createHandlers(),
      leaseOwner: "worker-1",
    });

    await expect(executor.pollOnce()).resolves.toBe(true);
    expect(taskStore.failTask).toHaveBeenCalledWith(
      "task-feedback",
      "invalid_task_payload",
    );
  });
});

describe("durable task run loop", () => {
  it("sleeps at the configured interval while idle and stops after abort", async () => {
    const controller = new AbortController();
    const taskStore = createTaskStore();
    vi.mocked(taskStore.claimNextTask).mockResolvedValue(null);
    const sleep = vi.fn().mockImplementation(async (_milliseconds, signal) => {
      controller.abort();
      expect(signal).toBe(controller.signal);
    });
    const executor = createDurableTaskExecutor({
      taskStore,
      handlers: createHandlers(),
      leaseOwner: "worker-1",
      pollIntervalMs: 250,
      sleep,
    });

    await executor.run(controller.signal);

    expect(taskStore.claimNextTask).toHaveBeenCalledOnce();
    expect(sleep).toHaveBeenCalledWith(250, controller.signal);
  });

  it("re-polls immediately after handling work without sleeping", async () => {
    const controller = new AbortController();
    const taskStore = createTaskStore();
    vi.mocked(taskStore.claimNextTask).mockResolvedValue({
      taskId: "task-close",
      taskType: "close_public_giveaway",
      payload: { eventId: "event-1" },
    });
    const handlers = createHandlers();
    vi.mocked(handlers.close_public_giveaway).mockImplementation(async () => {
      controller.abort();
    });
    const sleep = vi.fn();
    const executor = createDurableTaskExecutor({
      taskStore,
      handlers,
      leaseOwner: "worker-1",
      sleep,
    });

    await executor.run(controller.signal);

    expect(taskStore.succeedTask).toHaveBeenCalledWith("task-close");
    expect(sleep).not.toHaveBeenCalled();
  });

  it("interrupts the default idle sleep when aborted", async () => {
    const controller = new AbortController();
    const taskStore = createTaskStore();
    vi.mocked(taskStore.claimNextTask).mockResolvedValue(null);
    const addEventListener = vi.spyOn(controller.signal, "addEventListener");
    const executor = createDurableTaskExecutor({
      taskStore,
      handlers: createHandlers(),
      leaseOwner: "worker-1",
      pollIntervalMs: 60_000,
    });

    const running = executor.run(controller.signal);
    await vi.waitFor(() =>
      expect(addEventListener).toHaveBeenCalledWith(
        "abort",
        expect.any(Function),
        { once: true },
      ),
    );
    controller.abort();

    await expect(running).resolves.toBeUndefined();
  });

  it("handles a signal aborted immediately before the default sleep begins", async () => {
    let abortedReads = 0;
    const signal = {
      get aborted() {
        abortedReads += 1;
        return abortedReads >= 3;
      },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as AbortSignal;
    const taskStore = createTaskStore();
    vi.mocked(taskStore.claimNextTask).mockResolvedValue(null);
    const executor = createDurableTaskExecutor({
      taskStore,
      handlers: createHandlers(),
      leaseOwner: "worker-1",
    });

    await executor.run(signal);

    expect(taskStore.claimNextTask).toHaveBeenCalledOnce();
    expect(signal.addEventListener).not.toHaveBeenCalled();
  });

  it("does not claim work when started with an aborted signal", async () => {
    const controller = new AbortController();
    controller.abort();
    const taskStore = createTaskStore();
    const executor = createDurableTaskExecutor({
      taskStore,
      handlers: createHandlers(),
      leaseOwner: "worker-1",
    });

    await executor.run(controller.signal);

    expect(taskStore.claimNextTask).not.toHaveBeenCalled();
  });
});
