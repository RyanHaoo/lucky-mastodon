import { PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS } from "@lucky-mastodon/domain";
import { describe, expect, it, vi } from "vitest";
import { createDurableTaskExecutor } from "./durable-task-executor.js";
import { TaskHandlerError } from "./public-giveaway-creation.js";
import {
  createPublishUnsupportedFeedbackHandler,
  type PublicGiveawayFeedbackRepository,
  type PublishUnsupportedFeedbackPayload,
} from "./public-giveaway-feedback.js";

const now = new Date("2026-07-18T04:00:00.000Z");
const payload = {
  classification: PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS.privateEvent,
  recipientAccountId: "organizer-1",
  replyToStatusId: "status-private",
} as const;

function createRepository(): PublicGiveawayFeedbackRepository {
  return {
    findAccount: vi.fn().mockResolvedValue({
      accountId: "organizer-1",
      acct: "ryan@mastodon.example",
    }),
    createPublication: vi.fn(),
    markPublicationPublished: vi.fn(),
    markPublicationFailed: vi.fn(),
  };
}

describe("publish_unsupported_feedback", () => {
  it("publishes one localized direct reply through the reusable feedback task", async () => {
    const repository = createRepository();
    vi.mocked(repository.createPublication).mockResolvedValue({
      publicationId: "publication-feedback-1",
      state: "pending",
    });
    const publish = vi.fn().mockResolvedValue({
      statusId: "bot-feedback-1",
      url: "https://mastodon.example/@lucky/bot-feedback-1",
    });
    const handler = createPublishUnsupportedFeedbackHandler({
      repository,
      publish,
      locale: "zh-CN",
    });

    await handler(payload);

    expect(repository.createPublication).toHaveBeenCalledWith({
      kind: "unsupported_feedback",
      visibility: "direct",
      recipientAccountId: "organizer-1",
      replyToStatusId: "status-private",
      messageKey: "PublicGiveaway.unsupportedPrivateEvent",
      idempotencyKey:
        "lucky-mastodon:publication:v1:unsupported_feedback:status-private%3Aunsupported_private_event",
    });
    expect(publish).toHaveBeenCalledWith({
      kind: "unsupported_feedback",
      visibility: "direct",
      inReplyToStatusId: "status-private",
      idempotencyKey:
        "lucky-mastodon:publication:v1:unsupported_feedback:status-private%3Aunsupported_private_event",
      status: expect.stringMatching(/^@ryan@mastodon\.example .+/),
    });
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({ status: expect.stringContaining("私密") }),
    );
    expect(repository.markPublicationPublished).toHaveBeenCalledWith({
      publicationId: "publication-feedback-1",
      mastodonStatusId: "bot-feedback-1",
      mastodonStatusUrl: "https://mastodon.example/@lucky/bot-feedback-1",
    });
  });

  it("does not republish a known successful feedback publication", async () => {
    const repository = createRepository();
    vi.mocked(repository.createPublication).mockResolvedValue({
      publicationId: "publication-feedback-1",
      state: "published",
    });
    const publish = vi.fn();
    const handler = createPublishUnsupportedFeedbackHandler({
      repository,
      publish,
      locale: "zh-CN",
    });

    await handler(payload);

    expect(publish).not.toHaveBeenCalled();
    expect(repository.findAccount).not.toHaveBeenCalled();
    expect(repository.markPublicationPublished).not.toHaveBeenCalled();
  });

  it.each([
    ["instance_origin_blocked", "instanceBlocked", "不接受"],
    ["instance_destination_unsafe", "instanceUnsafe", "安全检查"],
    [
      "instance_oauth_metadata_incompatible",
      "instanceIncompatible",
      "兼容能力",
    ],
    ["instance_network_error", "instanceUnavailable", "暂时无法"],
    ["instance_response_invalid", "instanceMalformed", "无法安全处理"],
    ["instance_denied", "instanceDenied", "授权未完成"],
    ["instance_identity_mismatch", "instanceIdentityMismatch", "权威身份"],
  ] as const)(
    "publishes content-free guidance for %s",
    async (instanceCode, messageKey, expectedCopy) => {
      const repository = createRepository();
      vi.mocked(repository.createPublication).mockResolvedValue({
        publicationId: "publication-feedback-instance",
        state: "pending",
      });
      const publish = vi.fn().mockResolvedValue({
        statusId: "bot-feedback-instance",
        url: null,
      });
      const handler = createPublishUnsupportedFeedbackHandler({
        repository,
        publish,
        locale: "zh-CN",
      });

      await handler({
        instanceCode,
        recipientAccountId: "organizer-1",
        replyToStatusId: "status-instance",
      });

      expect(repository.createPublication).toHaveBeenCalledWith(
        expect.objectContaining({
          messageKey: `PublicGiveaway.${messageKey}`,
          idempotencyKey: expect.stringContaining(instanceCode),
        }),
      );
      const request = publish.mock.calls[0]?.[0];
      expect(request?.status).toContain(expectedCopy);
      expect(request?.status).not.toContain(instanceCode);
      expect(request?.status).not.toMatch(/https?:\/\//);
    },
  );

  it("records publication failure and preserves error propagation", async () => {
    const repository = createRepository();
    vi.mocked(repository.createPublication).mockResolvedValue({
      publicationId: "publication-feedback-1",
      state: "pending",
    });
    const publish = vi.fn().mockRejectedValue(new Error("network failure"));
    const handler = createPublishUnsupportedFeedbackHandler({
      repository,
      publish,
      locale: "zh-CN",
      clock: () => now,
    });

    const failure = handler(payload);
    await expect(failure).rejects.toBeInstanceOf(TaskHandlerError);
    await expect(failure).rejects.toMatchObject({
      code: "mastodon_publication_failed",
      retryable: true,
      retryAt: new Date("2026-07-18T04:05:00.000Z"),
    });
    expect(repository.markPublicationFailed).toHaveBeenCalledWith({
      publicationId: "publication-feedback-1",
      errorCode: "mastodon_publication_failed",
    });
  });
});

describe("unsupported feedback task dispatch", () => {
  it("validates and dispatches a claimed feedback task", async () => {
    const taskStore = {
      claimNextTask: vi.fn().mockResolvedValue({
        taskId: "task-feedback-1",
        taskType: "publish_unsupported_feedback",
        payload,
      }),
      succeedTask: vi.fn(),
      failTask: vi.fn(),
    };
    const publishUnsupportedFeedback = vi.fn();
    const executor = createDurableTaskExecutor({
      taskStore,
      leaseOwner: "worker-1",
      clock: () => now,
      handlers: createTaskHandlers(publishUnsupportedFeedback),
    });

    expect(await executor.pollOnce()).toBe(true);
    expect(publishUnsupportedFeedback).toHaveBeenCalledWith(payload);
    expect(taskStore.succeedTask).toHaveBeenCalledWith("task-feedback-1");
  });

  it("rejects an unknown unsupported classification as an invalid payload", async () => {
    const taskStore = {
      claimNextTask: vi.fn().mockResolvedValue({
        taskId: "task-feedback-1",
        taskType: "publish_unsupported_feedback",
        payload: { ...payload, classification: "future_feature" },
      }),
      succeedTask: vi.fn(),
      failTask: vi.fn(),
    };
    const executor = createDurableTaskExecutor({
      taskStore,
      leaseOwner: "worker-1",
      clock: () => now,
      handlers: createTaskHandlers(vi.fn()),
    });

    expect(await executor.pollOnce()).toBe(true);
    expect(taskStore.failTask).toHaveBeenCalledWith(
      "task-feedback-1",
      "invalid_task_payload",
    );
    expect(taskStore.succeedTask).not.toHaveBeenCalled();
  });
});

function createTaskHandlers(
  publishUnsupportedFeedback: (
    payload: PublishUnsupportedFeedbackPayload,
  ) => Promise<void>,
) {
  return {
    process_mention_notification: vi.fn(),
    publish_creation_link: vi.fn(),
    publish_event_notification: vi.fn(),
    publish_unsupported_feedback: publishUnsupportedFeedback,
    close_public_giveaway: vi.fn(),
    freeze_favorite_candidates: vi.fn(),
    finalize_public_giveaway_snapshot: vi.fn(),
    wait_public_randomness: vi.fn(),
    publish_result_notification: vi.fn(),
  };
}
