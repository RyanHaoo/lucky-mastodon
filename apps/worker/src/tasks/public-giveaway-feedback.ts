import {
  classifyMastodonInstanceFeedback,
  getPublicGiveawayUnsupportedFeedback,
  type MastodonInstanceResultCode,
  type PublicGiveawayUnsupportedClassification,
} from "@lucky-mastodon/domain";
import type { Locale } from "@lucky-mastodon/i18n";
import { formatPublicGiveawayWorkerMessage } from "@lucky-mastodon/i18n/worker";
import type { MastodonPublicationRequest } from "@lucky-mastodon/mastodon";
import {
  type MastodonPublicationResult,
  TaskHandlerError,
} from "./public-giveaway-creation.js";

interface PublicationReference {
  readonly publicationId: string;
  readonly state: string;
}

export interface PublicGiveawayFeedbackRepository {
  findAccount(accountId: string): Promise<{
    readonly accountId: string;
    readonly acct?: string;
  } | null>;
  createPublication(input: {
    eventId?: string | null;
    kind: "unsupported_feedback";
    visibility: "direct";
    recipientAccountId: string;
    replyToStatusId: string;
    messageKey: string;
    idempotencyKey: string;
  }): Promise<PublicationReference>;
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

export type PublishUnsupportedFeedbackPayload = {
  readonly recipientAccountId: string;
  readonly replyToStatusId: string;
} & (
  | {
      readonly classification: PublicGiveawayUnsupportedClassification;
      readonly instanceCode?: never;
    }
  | {
      readonly classification?: never;
      readonly instanceCode: MastodonInstanceResultCode;
    }
);

interface PublishUnsupportedFeedbackDependencies {
  readonly repository: PublicGiveawayFeedbackRepository;
  readonly publish: (
    request: MastodonPublicationRequest,
  ) => Promise<MastodonPublicationResult>;
  readonly locale: Locale;
  readonly clock?: () => Date;
}

export function createPublishUnsupportedFeedbackHandler(
  dependencies: PublishUnsupportedFeedbackDependencies,
) {
  return async (payload: PublishUnsupportedFeedbackPayload) => {
    const feedback = payload.instanceCode
      ? {
          code: payload.instanceCode,
          messageKey: classifyMastodonInstanceFeedback(payload.instanceCode)
            .messageKey,
        }
      : getPublicGiveawayUnsupportedFeedback(payload.classification);
    const idempotencyKey = buildUnsupportedFeedbackPublicationIdempotencyKey(
      payload.replyToStatusId,
      feedback.code,
    );
    const publication = await dependencies.repository.createPublication({
      kind: "unsupported_feedback",
      visibility: "direct",
      recipientAccountId: payload.recipientAccountId,
      replyToStatusId: payload.replyToStatusId,
      messageKey: `PublicGiveaway.${feedback.messageKey}`,
      idempotencyKey,
    });
    if (publication.state === "published") {
      return;
    }

    const recipient = await dependencies.repository.findAccount(
      payload.recipientAccountId,
    );
    if (!recipient?.acct) {
      throw new TaskHandlerError("feedback_recipient_not_found");
    }

    try {
      const message = formatPublicGiveawayWorkerMessage(
        dependencies.locale,
        feedback.messageKey,
      );
      const request: MastodonPublicationRequest = {
        kind: "unsupported_feedback",
        status: `@${recipient.acct.replace(/^@+/, "")} ${message}`,
        visibility: "direct",
        inReplyToStatusId: payload.replyToStatusId,
        idempotencyKey,
      };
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

function buildUnsupportedFeedbackPublicationIdempotencyKey(
  replyToStatusId: string,
  feedbackCode: string,
): string {
  return `lucky-mastodon:publication:v1:unsupported_feedback:${encodeURIComponent(
    `${replyToStatusId}:${feedbackCode}`,
  )}`;
}
