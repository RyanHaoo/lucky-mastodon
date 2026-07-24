import type { Locale } from "@lucky-mastodon/i18n";
import {
  formatPublicGiveawayWorkerMessage,
  getWorkerMessages,
  type PublicGiveawayWorkerMessageKey,
} from "@lucky-mastodon/i18n/worker";
import type { MastodonPublicationRequest } from "@lucky-mastodon/mastodon";
import type { BotPublicationService } from "./bot-publication.js";
import { TaskHandlerError } from "./public-giveaway-creation.js";

interface FeedbackPublicationReference {
  readonly publicationId: string;
  readonly state: string;
  readonly kind: string;
  readonly visibility: string;
  readonly recipientAccountId: string | null;
  readonly replyToStatusId: string | null;
  readonly messageKey: string;
  readonly idempotencyKey: string;
}

export interface PublicGiveawayFeedbackRepository {
  findAccount(accountId: string): Promise<{
    readonly accountId: string;
    readonly acct?: string;
  } | null>;
  findPublicationForInboundNotification(
    inboundNotificationId: string,
  ): Promise<FeedbackPublicationReference | null>;
  markPublicationPublished(input: {
    publicationId: string;
    mastodonStatusId: string;
    mastodonStatusUrl: string | null;
  }): Promise<unknown>;
  markPublicationFailed(input: {
    publicationId: string;
    errorCode: string;
  }): Promise<unknown>;
}

export interface PublishUnsupportedFeedbackPayload {
  readonly inboundNotificationId: string;
}

interface PublishUnsupportedFeedbackDependencies {
  readonly repository: PublicGiveawayFeedbackRepository;
  readonly botPublication?: Pick<BotPublicationService, "execute">;
  readonly publish?: (
    request: MastodonPublicationRequest,
  ) => Promise<{ statusId: string; url: string | null }>;
  readonly locale: Locale;
  readonly clock?: () => Date;
}

export function createPublishUnsupportedFeedbackHandler(
  dependencies: PublishUnsupportedFeedbackDependencies,
) {
  return async (payload: PublishUnsupportedFeedbackPayload) => {
    const publication =
      await dependencies.repository.findPublicationForInboundNotification(
        payload.inboundNotificationId,
      );
    if (
      !publication ||
      publication.kind !== "unsupported_feedback" ||
      publication.visibility !== "direct" ||
      !publication.recipientAccountId ||
      !publication.replyToStatusId
    ) {
      throw new TaskHandlerError("invalid_task_payload");
    }
    if (publication.state === "published") {
      return;
    }

    const recipient = await dependencies.repository.findAccount(
      publication.recipientAccountId,
    );
    if (!recipient?.acct) {
      throw new TaskHandlerError("feedback_recipient_not_found");
    }

    const messageKey = parseStoredMessageKey(
      dependencies.locale,
      publication.messageKey,
    );
    if (publication.state === "permanent_failed") return;
    const message = formatPublicGiveawayWorkerMessage(
      dependencies.locale,
      messageKey,
    );
    const request: MastodonPublicationRequest = {
      kind: "unsupported_feedback",
      status: `@${recipient.acct.replace(/^@+/, "")} ${message}`,
      visibility: "direct",
      inReplyToStatusId: publication.replyToStatusId,
      idempotencyKey: publication.idempotencyKey,
    };
    if (dependencies.botPublication) {
      await dependencies.botPublication.execute({
        publicationId: publication.publicationId,
        request,
      });
      return;
    }
    if (!dependencies.publish) {
      throw new Error("BOT_PUBLICATION_SERVICE_REQUIRED");
    }
    try {
      const result = await dependencies.publish(request);
      await dependencies.repository.markPublicationPublished({
        publicationId: publication.publicationId,
        mastodonStatusId: result.statusId,
        mastodonStatusUrl: result.url,
      });
    } catch {
      await dependencies.repository.markPublicationFailed({
        publicationId: publication.publicationId,
        errorCode: "mastodon_publication_failed",
      });
      const now = dependencies.clock?.() ?? new Date();
      throw new TaskHandlerError("mastodon_publication_failed", {
        retryable: true,
        retryAt: new Date(now.getTime() + 5 * 60_000),
      });
    }
  };
}

function parseStoredMessageKey(
  locale: Locale,
  storedKey: string,
): PublicGiveawayWorkerMessageKey {
  const key = storedKey.replace(/^PublicGiveaway\./, "");
  if (!Object.hasOwn(getWorkerMessages(locale).PublicGiveaway, key)) {
    throw new TaskHandlerError("invalid_task_payload");
  }
  return key as PublicGiveawayWorkerMessageKey;
}
