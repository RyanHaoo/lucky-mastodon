import { describe, expect, it, vi } from "vitest";
import { TaskHandlerError } from "./public-giveaway-creation.js";
import {
  createPublishUnsupportedFeedbackHandler,
  type PublicGiveawayFeedbackRepository,
} from "./public-giveaway-feedback.js";

const now = new Date("2026-07-18T04:00:00.000Z");
const payload = {
  inboundNotificationId: "10000000-0000-4000-8000-000000000001",
};
const publicationId = "10000000-0000-4000-8000-000000000003";

function createRepository(
  publication: Partial<
    NonNullable<
      Awaited<
        ReturnType<
          PublicGiveawayFeedbackRepository["findPublicationForInboundNotification"]
        >
      >
    >
  > = {},
): PublicGiveawayFeedbackRepository {
  return {
    findAccount: vi.fn().mockResolvedValue({
      accountId: "10000000-0000-4000-8000-000000000002",
      acct: "ryan@mastodon.example",
    }),
    findPublicationForInboundNotification: vi.fn().mockResolvedValue({
      publicationId,
      state: "pending",
      kind: "unsupported_feedback",
      visibility: "direct",
      recipientAccountId: "10000000-0000-4000-8000-000000000002",
      replyToStatusId: "status-private",
      messageKey: "PublicGiveaway.unsupportedPrivateEvent",
      idempotencyKey:
        "lucky-mastodon:publication:v1:unsupported_feedback:status-private",
      ...publication,
    }),
    markPublicationPublished: vi.fn(),
    markPublicationFailed: vi.fn(),
  };
}

describe("publish_unsupported_feedback", () => {
  it("publishes the persisted localized direct reply", async () => {
    const repository = createRepository();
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

    expect(
      repository.findPublicationForInboundNotification,
    ).toHaveBeenCalledWith(payload.inboundNotificationId);
    expect(publish).toHaveBeenCalledWith({
      kind: "unsupported_feedback",
      visibility: "direct",
      inReplyToStatusId: "status-private",
      idempotencyKey:
        "lucky-mastodon:publication:v1:unsupported_feedback:status-private",
      status: expect.stringMatching(/^@ryan@mastodon\.example .+私密/),
    });
    expect(repository.markPublicationPublished).toHaveBeenCalledWith({
      publicationId,
      mastodonStatusId: "bot-feedback-1",
      mastodonStatusUrl: "https://mastodon.example/@lucky/bot-feedback-1",
    });
  });

  it("does not republish a known successful feedback publication", async () => {
    const repository = createRepository({ state: "published" });
    const publish = vi.fn();
    const handler = createPublishUnsupportedFeedbackHandler({
      repository,
      publish,
      locale: "zh-CN",
    });

    await handler(payload);

    expect(publish).not.toHaveBeenCalled();
    expect(repository.findAccount).not.toHaveBeenCalled();
  });

  it.each([
    ["instanceBlocked", "不接受"],
    ["instanceUnsafe", "安全检查"],
    ["instanceIncompatible", "兼容能力"],
    ["instanceUnavailable", "暂时无法"],
    ["instanceMalformed", "无法安全处理"],
    ["instanceDenied", "授权未完成"],
    ["instanceIdentityMismatch", "权威身份"],
  ] as const)(
    "publishes content-free guidance for %s",
    async (messageKey, expectedCopy) => {
      const repository = createRepository({
        messageKey: `PublicGiveaway.${messageKey}`,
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

      await handler(payload);

      const request = publish.mock.calls[0]?.[0];
      expect(request?.status).toContain(expectedCopy);
      expect(request?.status).not.toMatch(/https?:\/\//);
    },
  );

  it("rejects an unbound or unknown stored publication", async () => {
    const missing = createRepository();
    vi.mocked(missing.findPublicationForInboundNotification).mockResolvedValue(
      null,
    );
    const invalidKey = createRepository({
      messageKey: "PublicGiveaway.futureProviderDetail",
    });

    await expect(
      createPublishUnsupportedFeedbackHandler({
        repository: missing,
        publish: vi.fn(),
        locale: "zh-CN",
      })(payload),
    ).rejects.toMatchObject({ code: "invalid_task_payload" });
    await expect(
      createPublishUnsupportedFeedbackHandler({
        repository: invalidKey,
        publish: vi.fn(),
        locale: "zh-CN",
      })(payload),
    ).rejects.toMatchObject({ code: "invalid_task_payload" });
  });

  it("records publication failure and preserves retry propagation", async () => {
    const repository = createRepository();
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
      publicationId,
      errorCode: "mastodon_publication_failed",
    });
  });
});
