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
} from "@lucky-mastodon/domain";
import type { Locale } from "@lucky-mastodon/i18n";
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

export type SupportedTargetVisibility = SupportedPublicGiveawayVisibility;
export type MastodonStatusVisibility =
  | SupportedTargetVisibility
  | "private"
  | "direct";

export type WorkerMastodonNotification = NormalizedMastodonMentionNotification;

export interface MastodonPublicationResult {
  readonly statusId: string;
  readonly url: string | null;
}

interface AccountReference {
  readonly accountId: string;
  readonly acct?: string;
}

interface AccountIdentityResult {
  readonly kind: "resolved" | "identity_conflict";
  readonly account?: AccountReference;
}

interface TargetPostReference {
  readonly targetPostId: string;
  readonly visibility?: MastodonStatusVisibility;
}

interface TargetPostIdentityResult {
  readonly kind: "resolved" | "identity_conflict";
  readonly targetPost?: TargetPostReference;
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
  readonly state: string;
}

interface PublicationReference {
  readonly publicationId: string;
  readonly state: string;
}

export interface PublicGiveawayCreationRepository {
  upsertAccountIdentity(input: {
    instanceConnectionId: string;
    mastodonAccountId: string;
    canonicalActorUri?: string | null;
    acct: string;
    url: string | null;
    observedAt: Date;
  }): Promise<AccountIdentityResult>;
  upsertTargetPostIdentity(input: {
    instanceConnectionId: string;
    mastodonStatusId: string;
    canonicalStatusUri?: string | null;
    url: string;
    visibility: SupportedTargetVisibility;
    authorAccountId: string;
    contentSnapshot: string;
    contentWarningSnapshot: string;
    publishedAt: Date;
    observedAt: Date;
  }): Promise<TargetPostIdentityResult>;
  recordInboundNotification(input: {
    notificationId: string;
    notificationType: string;
    targetPostId?: string | null;
    rawReceivedAt: Date;
    processingState: "accepted" | "ignored" | "failed";
    reasonCode?: string | null;
  }): Promise<{ inboundNotificationId: string }>;
  createCreationLink(input: {
    targetPostId: string;
    organizerAccountId: string;
    instanceConnectionId: string;
    tokenDigest: string;
    encryptedToken: string;
    expiresAt: Date;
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
  readonly botObservationConnectionId: string;
  readonly loadNotification: (
    notificationId: string,
  ) => Promise<WorkerMastodonNotification | null>;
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
    notificationId,
    attemptCount = 1,
  }: {
    readonly notificationId: string;
    readonly attemptCount?: number;
  }) => {
    const receivedAt = dependencies.clock?.() ?? new Date();
    const notification = await dependencies.loadNotification(notificationId);

    if (!notification) {
      await dependencies.repository.recordInboundNotification({
        notificationId,
        notificationType: "unknown",
        rawReceivedAt: receivedAt,
        processingState: "failed",
        reasonCode: "notification_not_found",
      });
      return;
    }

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
        const organizer = await resolveAccountIdentity(
          dependencies.repository.upsertAccountIdentity({
            instanceConnectionId: dependencies.botObservationConnectionId,
            mastodonAccountId: status.author.mastodonAccountId,
            canonicalActorUri: status.author.canonicalActorUri,
            acct: status.author.acct,
            url: status.author.url,
            observedAt: receivedAt,
          }),
        );
        const feedback = getPublicGiveawayUnsupportedFeedback(
          unsupportedClassification,
        );
        await dependencies.repository.recordInboundNotification({
          notificationId,
          notificationType: notification.notificationType,
          rawReceivedAt: receivedAt,
          processingState: "ignored",
          reasonCode: feedback.code,
        });
        const publication = await dependencies.repository.createPublication({
          kind: "unsupported_feedback",
          visibility: "direct",
          recipientAccountId: organizer.accountId,
          replyToStatusId: status.mastodonStatusId,
          messageKey: `PublicGiveaway.${feedback.messageKey}`,
          idempotencyKey: unsupportedFeedbackPublicationKey(
            status.mastodonStatusId,
            feedback.code,
          ),
        });
        await dependencies.repository.enqueueJob({
          taskType: "publish_unsupported_feedback",
          entityId: publication.publicationId,
          startAfter: receivedAt,
        });
        return;
      }

      await dependencies.repository.recordInboundNotification({
        notificationId,
        notificationType: notification.notificationType,
        rawReceivedAt: receivedAt,
        processingState: "ignored",
        reasonCode: classification.code,
      });
      return;
    }

    const status = classification.targetStatus;
    if (Number.isNaN(status.publishedAt.getTime())) {
      throw new TaskHandlerError("target_status_publication_time_invalid");
    }
    const targetUrl = status.url ?? status.uri;
    if (!targetUrl) {
      throw new TaskHandlerError("target_status_url_missing");
    }
    const sourceOrigin = resolveSourceOrigin(status);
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
      if (preparationError.retryable && attemptCount < 3) {
        throw preparationError;
      }
      const organizer = await resolveAccountIdentity(
        dependencies.repository.upsertAccountIdentity({
          instanceConnectionId: dependencies.botObservationConnectionId,
          mastodonAccountId: status.author.mastodonAccountId,
          canonicalActorUri: status.author.canonicalActorUri,
          acct: status.author.acct,
          url: status.author.url,
          observedAt: receivedAt,
        }),
      );
      await dependencies.repository.recordInboundNotification({
        notificationId,
        notificationType: notification.notificationType,
        rawReceivedAt: receivedAt,
        processingState: "ignored",
        reasonCode: preparationError.code,
      });
      if (isMastodonInstanceResultCode(preparationError.code)) {
        const feedback = classifyMastodonInstanceFeedback(
          preparationError.code,
        );
        const publication = await dependencies.repository.createPublication({
          kind: "unsupported_feedback",
          visibility: "direct",
          recipientAccountId: organizer.accountId,
          replyToStatusId: status.mastodonStatusId,
          messageKey: `PublicGiveaway.${feedback.messageKey}`,
          idempotencyKey: unsupportedFeedbackPublicationKey(
            status.mastodonStatusId,
            preparationError.code,
          ),
        });
        await dependencies.repository.enqueueJob({
          taskType: "publish_unsupported_feedback",
          entityId: publication.publicationId,
          startAfter: receivedAt,
        });
      }
      return;
    }
    if (sourceConnection === undefined) {
      throw new TaskHandlerError(
        MASTODON_INSTANCE_RESULT_CODES.metadataIncompatible,
      );
    }
    const organizer = await resolveAccountIdentity(
      dependencies.repository.upsertAccountIdentity({
        instanceConnectionId: dependencies.botObservationConnectionId,
        mastodonAccountId: status.author.mastodonAccountId,
        canonicalActorUri: status.author.canonicalActorUri,
        acct: status.author.acct,
        url: status.author.url,
        observedAt: receivedAt,
      }),
    );
    const targetPost = await resolveTargetPostIdentity(
      dependencies.repository.upsertTargetPostIdentity({
        instanceConnectionId: dependencies.botObservationConnectionId,
        mastodonStatusId: status.mastodonStatusId,
        canonicalStatusUri: status.uri,
        url: targetUrl,
        visibility: status.visibility,
        authorAccountId: organizer.accountId,
        contentSnapshot: status.content,
        contentWarningSnapshot: status.contentWarning,
        publishedAt: status.publishedAt,
        observedAt: receivedAt,
      }),
    );
    await dependencies.repository.recordInboundNotification({
      notificationId,
      notificationType: notification.notificationType,
      targetPostId: targetPost.targetPostId,
      rawReceivedAt: receivedAt,
      processingState: "accepted",
      reasonCode: null,
    });

    const secret = dependencies.createCreationSecret(receivedAt);
    const creationLink = await dependencies.repository.createCreationLink({
      targetPostId: targetPost.targetPostId,
      organizerAccountId: organizer.accountId,
      instanceConnectionId: sourceConnection.instanceConnectionId,
      tokenDigest: secret.tokenDigest,
      encryptedToken: secret.encryptedToken,
      expiresAt: secret.expiresAt,
    });
    await dependencies.repository.enqueueJob({
      taskType: "publish_creation_link",
      entityId: creationLink.creationLinkId,
      startAfter: receivedAt,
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

async function resolveAccountIdentity(
  resultPromise: Promise<AccountIdentityResult>,
): Promise<AccountReference> {
  const result = await resultPromise;
  if (result.kind !== "resolved" || !result.account) {
    throw new TaskHandlerError("identity_conflict");
  }
  return result.account;
}

async function resolveTargetPostIdentity(
  resultPromise: Promise<TargetPostIdentityResult>,
): Promise<TargetPostReference> {
  const result = await resultPromise;
  if (result.kind !== "resolved" || !result.targetPost) {
    throw new TaskHandlerError("identity_conflict");
  }
  return result.targetPost;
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
  readonly publish: (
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

    try {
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
      const result = await dependencies.publish(request);
      await dependencies.repository.markPublicationPublished({
        publicationId: publication.publicationId,
        mastodonStatusId: result.statusId,
        mastodonStatusUrl: result.url,
      });
      await dependencies.repository.markCreationLinkDelivered(
        creationLinkId,
        publication.publicationId,
      );
    } catch (error) {
      await dependencies.repository.markPublicationFailed({
        publicationId: publication.publicationId,
        errorCode: "mastodon_publication_failed",
      });
      throw error;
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

    try {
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
      const request = buildEventPublicationRequest({
        eventId,
        targetStatusId,
        targetVisibility: targetPost.visibility,
        message: formatPublicGiveawayWorkerMessage(
          dependencies.locale,
          "eventNotification",
          { title, deadline, detailsUrl },
        ),
      });
      const result = await dependencies.publish(request);
      await dependencies.repository.markPublicationPublished({
        publicationId: publication.publicationId,
        mastodonStatusId: result.statusId,
        mastodonStatusUrl: result.url,
      });
      await dependencies.repository.markEventPublication(
        eventId,
        publication.publicationId,
      );
    } catch (error) {
      await dependencies.repository.markPublicationFailed({
        publicationId: publication.publicationId,
        errorCode: "mastodon_publication_failed",
      });
      await dependencies.repository.failEvent(
        eventId,
        "event_notification_publication_failed",
      );
      throw error;
    }
  };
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
