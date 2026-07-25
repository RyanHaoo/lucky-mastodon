import {
  type CredentialEnvelope,
  createCreationToken,
  decryptCredential,
  encryptCredential,
} from "@lucky-mastodon/db";
import {
  classifyMastodonInstanceFeedback,
  getPublicGiveawayUnsupportedFeedback,
  isMastodonInstanceResultCode,
  MASTODON_INSTANCE_RESULT_CODES,
  PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS,
  type PublicGiveawayUnsupportedClassification,
  parseEligibilityRuleSet,
} from "@lucky-mastodon/domain";
import {
  formatEligibilityRuleSummary,
  type Locale,
} from "@lucky-mastodon/i18n";
import {
  formatPublicGiveawayWorkerMessage,
  getWorkerMessages,
} from "@lucky-mastodon/i18n/worker";
import {
  buildCreationLinkPublicationRequest,
  buildEventPublicationRequest,
  buildPublicationIdempotencyKey,
  canonicalMastodonUriOrigin,
  classifyPublicGiveawayMention,
  MASTODON_MENTION_CLASSIFICATION_CODES,
  type MastodonPublicationRequest,
  type NormalizedMastodonMentionNotification,
  type SupportedPublicGiveawayVisibility,
} from "@lucky-mastodon/mastodon";
import type { BotPublicationService } from "./bot-publication.js";

export type SupportedTargetVisibility = SupportedPublicGiveawayVisibility;
export type MastodonStatusVisibility =
  | SupportedTargetVisibility
  | "private"
  | "direct";

export type WorkerMastodonNotification = NormalizedMastodonMentionNotification;

export interface MastodonPublicationResult {
  readonly statusId: string;
  readonly url: string | null;
  readonly acceptedAt: Date;
}

interface AccountReference {
  readonly accountId: string;
  readonly acct?: string;
}

interface TargetPostReference {
  readonly targetPostId: string;
  readonly visibility?: MastodonStatusVisibility;
}

interface CreationLinkReference {
  readonly creationLinkId: string;
  readonly targetPostId?: string;
  readonly organizerAccountId?: string;
  readonly encryptedToken?: string;
}

interface EventReference {
  readonly eventId: string;
  readonly publicId: string;
  readonly targetPostId: string;
  readonly title: string | null;
  readonly deadlineAt: Date;
  readonly displayTimezone: string;
  readonly eligibilityRules?: readonly string[];
  readonly state: string;
}

interface PublicationReference {
  readonly publicationId: string;
  readonly state: string;
}

export interface PublicGiveawayCreationRepository {
  loadInboundNotificationSnapshot(inboundNotificationId: string): Promise<{
    readonly receipt: {
      readonly inboundNotificationId: string;
      readonly organizerAccountId: string | null;
      readonly targetPostId: string | null;
      readonly processingState: string;
    };
    readonly notification: WorkerMastodonNotification;
  } | null>;
  claimInboundNotification(inboundNotificationId: string): Promise<{
    readonly processingState: string;
  } | null>;
  completeInboundNotification(input: {
    inboundNotificationId: string;
    processingState: "accepted" | "ignored" | "failed";
    reasonCode?: string | null;
    now?: Date;
  }): Promise<unknown>;
  deferInboundNotification(input: {
    inboundNotificationId: string;
    failureCode: string;
  }): Promise<unknown>;
  createCreationLink(input: {
    targetPostId: string;
    organizerAccountId: string;
    instanceConnectionId: string;
    boundBotAccountId: string;
    tokenDigest: string;
    encryptedToken: string;
    expiresAt?: Date | null;
  }): Promise<CreationLinkReference>;
  findCreationLink(
    creationLinkId: string,
  ): Promise<CreationLinkReference | null>;
  findTargetPost(targetPostId: string): Promise<TargetPostReference | null>;
  findTargetPostRepresentationForConnection(input: {
    targetPostId: string;
    instanceConnectionId: string;
  }): Promise<{
    representation: { mastodonStatusId: string };
  } | null>;
  findAccount(accountId: string): Promise<AccountReference | null>;
  findEvent(eventId: string): Promise<EventReference | null>;
  createPublication(input: {
    inboundNotificationId?: string | null;
    eventId?: string | null;
    kind: "creation_link" | "event_notification" | "unsupported_feedback";
    visibility: SupportedTargetVisibility | "direct";
    recipientAccountId?: string | null;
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
  markCreationLinkDelivered(
    creationLinkId: string,
    publicationId: string,
  ): Promise<unknown>;
  markEventPublication(
    eventId: string,
    publicationId: string,
  ): Promise<unknown>;
  failEvent(eventId: string, failureCode: string): Promise<unknown>;
  enqueueJob(input: {
    taskType: "publish_creation_link" | "publish_unsupported_feedback";
    entityId: string;
    startAfter?: Date;
  }): Promise<unknown>;
}

export interface CreationSecret {
  readonly token: string;
  readonly tokenDigest: string;
  readonly encryptedToken: string;
  readonly expiresAt: Date;
}

export function createEncryptedCreationSecret(
  createdAt: Date,
  encryptionKey: string,
): CreationSecret {
  const creationToken = createCreationToken(createdAt);
  const envelope = encryptCredential(creationToken.token, encryptionKey);

  return {
    ...creationToken,
    encryptedToken: JSON.stringify(envelope),
  };
}

export function decryptStoredCreationToken(
  encryptedToken: string,
  encryptionKey: string,
): string {
  const envelope = JSON.parse(encryptedToken) as CredentialEnvelope;
  return decryptCredential(envelope, encryptionKey);
}

interface ProcessMentionNotificationDependencies {
  readonly repository: PublicGiveawayCreationRepository;
  readonly botAccountId: string;
  readonly boundBotAccountId: string;
  readonly createCreationSecret: (createdAt: Date) => CreationSecret;
  readonly prepareSourceConnection: (input: { origin: string }) => Promise<{
    readonly instanceConnectionId: string;
  }>;
  readonly clock?: () => Date;
}

export function createProcessMentionNotificationHandler(
  dependencies: ProcessMentionNotificationDependencies,
) {
  return async ({
    inboundNotificationId,
  }: {
    readonly inboundNotificationId: string;
  }) => {
    const receivedAt = dependencies.clock?.() ?? new Date();
    const stored =
      await dependencies.repository.loadInboundNotificationSnapshot(
        inboundNotificationId,
      );
    if (!stored) {
      throw new TaskHandlerError("invalid_task_payload");
    }
    const claimed = await dependencies.repository.claimInboundNotification(
      inboundNotificationId,
    );
    if (
      !claimed ||
      claimed.processingState === "accepted" ||
      claimed.processingState === "ignored" ||
      claimed.processingState === "failed"
    ) {
      return;
    }
    const notification = stored.notification;

    const classification = classifyPublicGiveawayMention(notification, {
      botAccountId: dependencies.botAccountId,
    });
    if (!classification.supported) {
      const unsupportedClassification = classifyUnsupportedMentionFeedback(
        classification.code,
        notification.status?.visibility,
      );
      if (unsupportedClassification && notification.status) {
        const status = notification.status;
        if (!stored.receipt.organizerAccountId) {
          await dependencies.repository.completeInboundNotification({
            inboundNotificationId,
            processingState: "failed",
            reasonCode: "notification_snapshot_incomplete",
            now: receivedAt,
          });
          return;
        }
        const feedback = getPublicGiveawayUnsupportedFeedback(
          unsupportedClassification,
        );
        await dependencies.repository.completeInboundNotification({
          inboundNotificationId,
          processingState: "ignored",
          reasonCode: feedback.code,
          now: receivedAt,
        });
        await dependencies.repository.createPublication({
          inboundNotificationId,
          kind: "unsupported_feedback",
          visibility: "direct",
          recipientAccountId: stored.receipt.organizerAccountId,
          replyToStatusId: status.mastodonStatusId,
          messageKey: `PublicGiveaway.${feedback.messageKey}`,
          idempotencyKey: unsupportedFeedbackPublicationKey(
            status.mastodonStatusId,
            feedback.code,
          ),
        });
        await dependencies.repository.enqueueJob({
          taskType: "publish_unsupported_feedback",
          entityId: inboundNotificationId,
          startAfter: receivedAt,
        });
        return;
      }

      await dependencies.repository.completeInboundNotification({
        inboundNotificationId,
        processingState: "ignored",
        reasonCode: classification.code,
        now: receivedAt,
      });
      return;
    }

    const status = classification.targetStatus;
    if (Number.isNaN(status.publishedAt.getTime())) {
      await dependencies.repository.completeInboundNotification({
        inboundNotificationId,
        processingState: "failed",
        reasonCode: "target_status_publication_time_invalid",
        now: receivedAt,
      });
      return;
    }
    const targetUrl = status.url ?? status.uri;
    if (!targetUrl) {
      await dependencies.repository.completeInboundNotification({
        inboundNotificationId,
        processingState: "failed",
        reasonCode: "target_status_url_missing",
        now: receivedAt,
      });
      return;
    }
    let sourceOrigin: string;
    try {
      sourceOrigin = resolveSourceOrigin(status);
    } catch (error) {
      await dependencies.repository.completeInboundNotification({
        inboundNotificationId,
        processingState: "failed",
        reasonCode:
          error instanceof TaskHandlerError ? error.code : "identity_conflict",
        now: receivedAt,
      });
      return;
    }
    let sourceConnection:
      | {
          readonly instanceConnectionId: string;
        }
      | undefined;
    try {
      sourceConnection = await dependencies.prepareSourceConnection({
        origin: sourceOrigin,
      });
    } catch (error) {
      const preparationError = sourcePreparationError(error, receivedAt);
      if (preparationError.retryable) {
        await dependencies.repository.deferInboundNotification({
          inboundNotificationId,
          failureCode: preparationError.code,
        });
        return;
      }
      await dependencies.repository.completeInboundNotification({
        inboundNotificationId,
        processingState: "ignored",
        reasonCode: preparationError.code,
        now: receivedAt,
      });
      if (
        isMastodonInstanceResultCode(preparationError.code) &&
        stored.receipt.organizerAccountId
      ) {
        const feedback = classifyMastodonInstanceFeedback(
          preparationError.code,
        );
        await dependencies.repository.createPublication({
          inboundNotificationId,
          kind: "unsupported_feedback",
          visibility: "direct",
          recipientAccountId: stored.receipt.organizerAccountId,
          replyToStatusId: status.mastodonStatusId,
          messageKey: `PublicGiveaway.${feedback.messageKey}`,
          idempotencyKey: unsupportedFeedbackPublicationKey(
            status.mastodonStatusId,
            preparationError.code,
          ),
        });
        await dependencies.repository.enqueueJob({
          taskType: "publish_unsupported_feedback",
          entityId: inboundNotificationId,
          startAfter: receivedAt,
        });
      }
      return;
    }
    if (sourceConnection === undefined) {
      await dependencies.repository.completeInboundNotification({
        inboundNotificationId,
        processingState: "failed",
        reasonCode: MASTODON_INSTANCE_RESULT_CODES.metadataIncompatible,
        now: receivedAt,
      });
      return;
    }
    if (!stored.receipt.organizerAccountId || !stored.receipt.targetPostId) {
      await dependencies.repository.completeInboundNotification({
        inboundNotificationId,
        processingState: "failed",
        reasonCode: "notification_snapshot_incomplete",
        now: receivedAt,
      });
      return;
    }

    const secret = dependencies.createCreationSecret(receivedAt);
    const creationLink = await dependencies.repository.createCreationLink({
      targetPostId: stored.receipt.targetPostId,
      organizerAccountId: stored.receipt.organizerAccountId,
      instanceConnectionId: sourceConnection.instanceConnectionId,
      boundBotAccountId: dependencies.boundBotAccountId,
      tokenDigest: secret.tokenDigest,
      encryptedToken: secret.encryptedToken,
    });
    await dependencies.repository.enqueueJob({
      taskType: "publish_creation_link",
      entityId: creationLink.creationLinkId,
      startAfter: receivedAt,
    });
    await dependencies.repository.completeInboundNotification({
      inboundNotificationId,
      processingState: "accepted",
      reasonCode: null,
      now: receivedAt,
    });
  };
}

function unsupportedFeedbackPublicationKey(
  replyToStatusId: string,
  feedbackCode: string,
): string {
  return `lucky-mastodon:publication:v1:unsupported_feedback:${encodeURIComponent(
    `${replyToStatusId}:${feedbackCode}`,
  )}`;
}

function resolveSourceOrigin(status: {
  readonly uri: string | null;
  readonly author: {
    readonly canonicalActorUri: string | null;
    readonly instanceOrigin: string;
  };
}): string {
  const actorOrigin = status.author.canonicalActorUri
    ? canonicalMastodonUriOrigin(status.author.canonicalActorUri)
    : null;
  const statusOrigin = status.uri
    ? canonicalMastodonUriOrigin(status.uri)
    : null;
  if (actorOrigin && statusOrigin && actorOrigin !== statusOrigin) {
    throw new TaskHandlerError("identity_conflict");
  }
  return actorOrigin ?? statusOrigin ?? status.author.instanceOrigin;
}

function sourcePreparationError(error: unknown, now: Date): TaskHandlerError {
  const instanceCode =
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
      ? error.code
      : null;
  const recognized = isMastodonInstanceResultCode(instanceCode);
  const code = recognized
    ? instanceCode
    : MASTODON_INSTANCE_RESULT_CODES.metadataIncompatible;
  const retryable =
    recognized &&
    typeof error === "object" &&
    error !== null &&
    "retryable" in error &&
    error.retryable === true;
  return new TaskHandlerError(code, {
    retryable,
    retryAt: retryable ? new Date(now.getTime() + 5 * 60 * 1_000) : undefined,
  });
}

function classifyUnsupportedMentionFeedback(
  mentionCode: string,
  visibility: string | undefined,
): PublicGiveawayUnsupportedClassification | null {
  if (
    mentionCode !== MASTODON_MENTION_CLASSIFICATION_CODES.unsupportedVisibility
  ) {
    return null;
  }
  if (visibility === "private") {
    return PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS.privateEvent;
  }
  if (visibility === "direct") {
    return PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS.directMention;
  }
  return null;
}

interface PublicationDependencies {
  readonly repository: PublicGiveawayCreationRepository;
  readonly botObservationConnectionId: string;
  readonly botPublication?: Pick<BotPublicationService, "execute">;
  readonly publish?: (
    request: MastodonPublicationRequest,
  ) => Promise<MastodonPublicationResult>;
  readonly publicWebOrigin: string;
  readonly locale: Locale;
}

interface PublishCreationLinkDependencies extends PublicationDependencies {
  readonly decryptCreationToken: (encryptedToken: string) => string;
}

export function createPublishCreationLinkHandler(
  dependencies: PublishCreationLinkDependencies,
) {
  return async ({ creationLinkId }: { readonly creationLinkId: string }) => {
    const creationLink =
      await dependencies.repository.findCreationLink(creationLinkId);
    if (
      !creationLink?.targetPostId ||
      !creationLink.organizerAccountId ||
      !creationLink.encryptedToken
    ) {
      throw new TaskHandlerError("creation_link_not_found");
    }

    const [targetPost, targetRepresentation, organizer] = await Promise.all([
      dependencies.repository.findTargetPost(creationLink.targetPostId),
      dependencies.repository.findTargetPostRepresentationForConnection({
        targetPostId: creationLink.targetPostId,
        instanceConnectionId: dependencies.botObservationConnectionId,
      }),
      dependencies.repository.findAccount(creationLink.organizerAccountId),
    ]);
    if (!targetPost || !targetRepresentation || !organizer?.acct) {
      throw new TaskHandlerError("creation_link_context_not_found");
    }
    const targetStatusId = targetRepresentation.representation.mastodonStatusId;

    const idempotencyKey = buildPublicationIdempotencyKey(
      "creation_link",
      targetStatusId,
    );
    const publication = await dependencies.repository.createPublication({
      kind: "creation_link",
      visibility: "direct",
      recipientAccountId: creationLink.organizerAccountId,
      replyToStatusId: targetStatusId,
      messageKey: "PublicGiveaway.creationLink",
      idempotencyKey,
    });
    if (publication.state === "published") {
      await dependencies.repository.markCreationLinkDelivered(
        creationLinkId,
        publication.publicationId,
      );
      return;
    }
    if (publication.state === "permanent_failed") return;
    await dependencies.repository.markCreationLinkDelivered(
      creationLinkId,
      publication.publicationId,
    );
    const token = dependencies.decryptCreationToken(
      creationLink.encryptedToken,
    );
    const creationUrl = createPublicUrl(dependencies.publicWebOrigin, [
      dependencies.locale,
      "create",
      token,
    ]);
    const request = buildCreationLinkPublicationRequest({
      targetStatusId,
      organizerAcct: organizer.acct,
      message: formatPublicGiveawayWorkerMessage(
        dependencies.locale,
        "creationLink",
        { creationUrl },
      ),
    });
    const outcome = dependencies.botPublication
      ? await dependencies.botPublication.execute({
          publicationId: publication.publicationId,
          request,
        })
      : await executeLegacyPublication(
          dependencies,
          publication.publicationId,
          request,
        );
    if (outcome === "published") {
      await dependencies.repository.markCreationLinkDelivered(
        creationLinkId,
        publication.publicationId,
      );
    }
  };
}

export function createPublishEventNotificationHandler(
  dependencies: PublicationDependencies,
) {
  return async ({ eventId }: { readonly eventId: string }) => {
    const event = await dependencies.repository.findEvent(eventId);
    if (!event) {
      throw new TaskHandlerError("event_not_found");
    }
    if (event.state === "failed") {
      return;
    }

    const [targetPost, targetRepresentation] = await Promise.all([
      dependencies.repository.findTargetPost(event.targetPostId),
      dependencies.repository.findTargetPostRepresentationForConnection({
        targetPostId: event.targetPostId,
        instanceConnectionId: dependencies.botObservationConnectionId,
      }),
    ]);
    if (
      !targetPost ||
      !targetRepresentation ||
      (targetPost.visibility !== "public" &&
        targetPost.visibility !== "unlisted")
    ) {
      throw new TaskHandlerError("event_target_not_found");
    }
    const targetStatusId = targetRepresentation.representation.mastodonStatusId;

    const idempotencyKey = buildPublicationIdempotencyKey(
      "event_notification",
      eventId,
    );
    const publication = await dependencies.repository.createPublication({
      eventId,
      kind: "event_notification",
      visibility: targetPost.visibility,
      replyToStatusId: targetStatusId,
      messageKey: "PublicGiveaway.eventNotification",
      idempotencyKey,
    });
    if (publication.state === "published") {
      await dependencies.repository.markEventPublication(
        eventId,
        publication.publicationId,
      );
      return;
    }

    if (publication.state === "permanent_failed") return;
    const detailsUrl = createPublicUrl(dependencies.publicWebOrigin, [
      dependencies.locale,
      "giveaways",
      event.publicId,
    ]);
    const title =
      event.title ??
      getWorkerMessages(dependencies.locale).PublicGiveaway.defaultTitle;
    const deadline = new Intl.DateTimeFormat(dependencies.locale, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: event.displayTimezone,
    }).format(event.deadlineAt);
    const eligibility = formatEligibilityRuleSummary(
      event.eligibilityRules === undefined
        ? ["favorite"]
        : parseEligibilityRuleSet(event.eligibilityRules),
      getWorkerMessages(dependencies.locale).PublicGiveaway.eligibility,
    );
    const request = buildEventPublicationRequest({
      eventId,
      targetStatusId,
      targetVisibility: targetPost.visibility,
      message: formatPublicGiveawayWorkerMessage(
        dependencies.locale,
        "eventNotification",
        { title, eligibility, deadline, detailsUrl },
      ),
    });
    const outcome = dependencies.botPublication
      ? await dependencies.botPublication.execute({
          publicationId: publication.publicationId,
          request,
        })
      : await executeLegacyPublication(
          dependencies,
          publication.publicationId,
          request,
        );
    if (outcome === "published") {
      await dependencies.repository.markEventPublication(
        eventId,
        publication.publicationId,
      );
    }
  };
}

async function executeLegacyPublication(
  dependencies: PublicationDependencies,
  publicationId: string,
  request: MastodonPublicationRequest,
): Promise<"published"> {
  if (!dependencies.publish) {
    throw new Error("BOT_PUBLICATION_SERVICE_REQUIRED");
  }
  const result = await dependencies.publish(request);
  await dependencies.repository.markPublicationPublished({
    publicationId,
    mastodonStatusId: result.statusId,
    mastodonStatusUrl: result.url,
  });
  return "published";
}

function createPublicUrl(origin: string, segments: readonly string[]): string {
  const url = new URL(origin);
  url.pathname = segments.map(encodeURIComponent).join("/");
  return url.toString();
}

export class TaskHandlerError extends Error {
  readonly retryable: boolean;
  readonly retryAt?: Date;

  constructor(
    readonly code: string,
    options: { readonly retryable?: boolean; readonly retryAt?: Date } = {},
  ) {
    super(code);
    this.name = "TaskHandlerError";
    this.retryable = options.retryable ?? false;
    this.retryAt = options.retryAt;
  }
}
