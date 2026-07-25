import type {
  LuckyMastodonJobPayload,
  LuckyMastodonJobQueue,
} from "@lucky-mastodon/db";
import { describe, expect, it, vi } from "vitest";
import {
  createJobDispatcher,
  type JobHandlerRegistry,
} from "./job-dispatcher.js";
import { TaskHandlerError } from "./public-giveaway-creation.js";

function createQueueHarness() {
  let callback: ((jobs: Array<{ data: unknown }>) => Promise<void>) | undefined;
  const queue = {
    work: vi.fn(async (_name, _options, handler) => {
      callback = handler;
      return "worker-id";
    }),
    offWork: vi.fn(async () => undefined),
  } as unknown as LuckyMastodonJobQueue;
  return {
    queue,
    dispatch: async (data: unknown) => {
      if (!callback) throw new Error("TEST_WORKER_NOT_STARTED");
      await callback([{ data }]);
    },
  };
}

function createHandlers(
  handler: (payload: LuckyMastodonJobPayload) => Promise<void> = vi.fn(
    async () => undefined,
  ),
): JobHandlerRegistry {
  return {
    process_mention_notification: handler,
    publish_creation_link: handler,
    publish_event_notification: handler,
    publish_unsupported_feedback: handler,
    close_public_giveaway: handler,
    check_event_authorization: handler,
    publish_authorization_renewal: handler,
    freeze_favorite_candidates: handler,
    finalize_public_giveaway_snapshot: handler,
    wait_public_randomness: handler,
    publish_result_notification: handler,
    publish_failure_feedback: handler,
    cleanup_event_authorization: handler,
    recover_instance_operation: handler,
    reconcile_bot_publication: handler,
  };
}

const payload = {
  taskType: "publish_result_notification" as const,
  entityId: "10000000-0000-4000-8000-000000000001",
};

describe("pg-boss job dispatcher", () => {
  it("validates payloads before dispatch", async () => {
    const harness = createQueueHarness();
    const handler = vi.fn(async () => undefined);
    const dispatcher = createJobDispatcher({
      queue: harness.queue,
      handlers: createHandlers(handler),
    });
    await dispatcher.start();

    await expect(
      harness.dispatch({ ...payload, content: "must not enter jobs" }),
    ).rejects.toThrow("JOB_PAYLOAD_INVALID");
    expect(handler).not.toHaveBeenCalled();
  });

  it("registers and invokes the matching allowlisted handler", async () => {
    const harness = createQueueHarness();
    const handler = vi.fn(async () => undefined);
    const dispatcher = createJobDispatcher({
      queue: harness.queue,
      handlers: createHandlers(handler),
    });
    await dispatcher.start();
    await harness.dispatch(payload);

    expect(handler).toHaveBeenCalledExactlyOnceWith(payload);
  });

  it("routes an existing freeze payload to the generalized handler once", async () => {
    const harness = createQueueHarness();
    const freezeHandler = vi.fn(async () => undefined);
    const dispatcher = createJobDispatcher({
      queue: harness.queue,
      handlers: {
        ...createHandlers(),
        freeze_favorite_candidates: freezeHandler,
      },
    });
    await dispatcher.start();
    const freezePayload = {
      taskType: "freeze_favorite_candidates" as const,
      entityId: "10000000-0000-4000-8000-000000000001",
      secondaryId: "10000000-0000-4000-8000-000000000002",
    };

    await harness.dispatch(freezePayload);

    expect(freezeHandler).toHaveBeenCalledExactlyOnceWith(freezePayload);
  });

  it("completes a classified permanent product outcome", async () => {
    const harness = createQueueHarness();
    const handler = vi.fn(async () => {
      throw new TaskHandlerError("invalid_task_payload");
    });
    const dispatcher = createJobDispatcher({
      queue: harness.queue,
      handlers: createHandlers(handler),
      logger: { info: vi.fn() },
    });
    await dispatcher.start();

    await expect(harness.dispatch(payload)).resolves.toBeUndefined();
  });

  it("rethrows retryable and unexpected failures for bounded queue handling", async () => {
    const retryableHarness = createQueueHarness();
    const retryable = new TaskHandlerError("temporary", {
      retryable: true,
      retryAt: new Date("2026-07-24T12:00:00.000Z"),
    });
    const retryableDispatcher = createJobDispatcher({
      queue: retryableHarness.queue,
      handlers: createHandlers(
        vi.fn(async () => {
          throw retryable;
        }),
      ),
    });
    await retryableDispatcher.start();
    await expect(retryableHarness.dispatch(payload)).rejects.toBe(retryable);

    const unexpectedHarness = createQueueHarness();
    const unexpected = new Error("unexpected");
    const unexpectedDispatcher = createJobDispatcher({
      queue: unexpectedHarness.queue,
      handlers: createHandlers(
        vi.fn(async () => {
          throw unexpected;
        }),
      ),
    });
    await unexpectedDispatcher.start();
    await expect(unexpectedHarness.dispatch(payload)).rejects.toBe(unexpected);
  });

  it("stops accepting work and waits for the registered worker", async () => {
    const harness = createQueueHarness();
    const dispatcher = createJobDispatcher({
      queue: harness.queue,
      handlers: createHandlers(),
    });
    await dispatcher.start();
    await dispatcher.stop();
    await dispatcher.stop();

    expect(harness.queue.offWork).toHaveBeenCalledExactlyOnceWith(
      "lucky_mastodon_work",
      { id: "worker-id", wait: true },
    );
  });
});
