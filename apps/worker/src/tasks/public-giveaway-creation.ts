import {
  type CredentialEnvelope,
  createCreationToken,
  decryptCredential,
  encryptCredential,
} from "@lucky-mastodon/db";
import {
  getPublicGiveawayUnsupportedFeedback,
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

interface TargetPostReference {
  readonly targetPostId: string;
  readonly mastodonStatusId?: string;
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
  readonly state: string;
}

interface PublicationReference {
  readonly publicationId: string;
  readonly state: string;
}

export interface PublicGiveawayCreationRepository {
  upsertAccount(input: {
    instanceOrigin: string;
    mastodonAccountId: string;
    acct: string;
    url: string | null;
    lastSeenAt: Date;
  }): Promise<AccountReference>;
  upsertTargetPost(input: {
    instanceOrigin: string;
    mastodonStatusId: string;
    url: string;
    visibility: SupportedTargetVisibility;
    authorAccountId: string;
    contentSnapshot: string;
    contentWarningSnapshot: string;
    publishedAt: Date;
    observedAt: Date;
  }): Promise<TargetPostReference>;
  recordInboundNotification(input: {
    notificationId: string;
    notificationType: string;
    targetPostId?: string | null;
    rawReceivedAt: Date;
    processingState: "accepted" | "ignored" | "failed";
    reasonCode?: string | null;
  }): Promise<unknown>;
  createCreationLink(input: {
    targetPostId: string;
    organizerAccountId: string;
    tokenDigest: string;
    encryptedToken: string;
    expiresAt: Date;
  }): Promise<CreationLinkReference>;
  findCreationLink(
    creationLinkId: string,
  ): Promise<CreationLinkReference | null>;
  findTargetPost(targetPostId: string): Promise<TargetPostReference | null>;
  findAccount(accountId: string): Promise<AccountReference | null>;
  findEvent(eventId: string): Promise<EventReference | null>;
  createPublication(input: {
    eventId?: string | null;
    kind: "creation_link" | "event_notification";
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
  enqueueTask(input: {
    taskType: string;
    idempotencyKey: string;
    payload: Record<string, unknown>;
    runAt: Date;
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
  readonly instanceOrigin: string;
  readonly loadNotification: (
    notificationId: string,
  ) => Promise<WorkerMastodonNotification | null>;
  readonly createCreationSecret: (createdAt: Date) => CreationSecret;
  readonly clock?: () => Date;
}

export function createProcessMentionNotificationHandler(
  dependencies: ProcessMentionNotificationDependencies,
) {
  return async ({ notificationId }: { readonly notificationId: string }) => {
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
      supportedInstanceOrigin: dependencies.instanceOrigin,
    });
    if (!classification.supported) {
      const unsupportedClassification = classifyUnsupportedMentionFeedback(
        classification.code,
        notification.status?.visibility,
      );
      if (unsupportedClassification && notification.status) {
        const status = notification.status;
        const organizer = await dependencies.repository.upsertAccount({
          instanceOrigin: status.author.instanceOrigin,
          mastodonAccountId: status.author.mastodonAccountId,
          acct: status.author.acct,
          url: status.author.url,
          lastSeenAt: receivedAt,
        });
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
        await dependencies.repository.enqueueTask({
          taskType: "publish_unsupported_feedback",
          idempotencyKey: `publish_unsupported_feedback:${notificationId}`,
          payload: {
            classification: unsupportedClassification,
            recipientAccountId: organizer.accountId,
            replyToStatusId: status.mastodonStatusId,
          },
          runAt: receivedAt,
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
    const organizer = await dependencies.repository.upsertAccount({
      instanceOrigin: status.author.instanceOrigin,
      mastodonAccountId: status.author.mastodonAccountId,
      acct: status.author.acct,
      url: status.author.url,
      lastSeenAt: receivedAt,
    });
    const targetPost = await dependencies.repository.upsertTargetPost({
      instanceOrigin: dependencies.instanceOrigin,
      mastodonStatusId: status.mastodonStatusId,
      url: targetUrl,
      visibility: status.visibility,
      authorAccountId: organizer.accountId,
      contentSnapshot: status.content,
      contentWarningSnapshot: status.contentWarning,
      publishedAt: status.publishedAt,
      observedAt: receivedAt,
    });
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
      tokenDigest: secret.tokenDigest,
      encryptedToken: secret.encryptedToken,
      expiresAt: secret.expiresAt,
    });
    await dependencies.repository.enqueueTask({
      taskType: "publish_creation_link",
      idempotencyKey: `publish_creation_link:${creationLink.creationLinkId}`,
      payload: { creationLinkId: creationLink.creationLinkId },
      runAt: receivedAt,
    });
  };
}

function classifyUnsupportedMentionFeedback(
  mentionCode: string,
  visibility: string | undefined,
): PublicGiveawayUnsupportedClassification | null {
  if (mentionCode === MASTODON_MENTION_CLASSIFICATION_CODES.remoteOrganizer) {
    return PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS.remoteOrganizer;
  }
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

    const [targetPost, organizer] = await Promise.all([
      dependencies.repository.findTargetPost(creationLink.targetPostId),
      dependencies.repository.findAccount(creationLink.organizerAccountId),
    ]);
    if (!targetPost?.mastodonStatusId || !organizer?.acct) {
      throw new TaskHandlerError("creation_link_context_not_found");
    }

    const idempotencyKey = buildPublicationIdempotencyKey(
      "creation_link",
      targetPost.mastodonStatusId,
    );
    const publication = await dependencies.repository.createPublication({
      kind: "creation_link",
      visibility: "direct",
      recipientAccountId: creationLink.organizerAccountId,
      replyToStatusId: targetPost.mastodonStatusId,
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
        targetStatusId: targetPost.mastodonStatusId,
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

    const targetPost = await dependencies.repository.findTargetPost(
      event.targetPostId,
    );
    if (
      !targetPost?.mastodonStatusId ||
      (targetPost.visibility !== "public" &&
        targetPost.visibility !== "unlisted")
    ) {
      throw new TaskHandlerError("event_target_not_found");
    }

    const idempotencyKey = buildPublicationIdempotencyKey(
      "event_notification",
      eventId,
    );
    const publication = await dependencies.repository.createPublication({
      eventId,
      kind: "event_notification",
      visibility: targetPost.visibility,
      replyToStatusId: targetPost.mastodonStatusId,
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
        targetStatusId: targetPost.mastodonStatusId,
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
