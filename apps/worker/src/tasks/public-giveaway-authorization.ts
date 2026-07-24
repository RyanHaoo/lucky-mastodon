export interface EventAuthorizationCleanupRepository {
  findEventAuthorization(eventId: string): Promise<{
    encryptedCredential: string | null;
    credentialState: string;
    instanceConnectionId: string;
  } | null>;
  deleteEventAuthorizationCredential(input: {
    eventId: string;
    outcomeCode: string;
    attemptedAt: Date;
  }): Promise<boolean>;
}

export function createCleanupEventAuthorizationHandler(dependencies: {
  repository: EventAuthorizationCleanupRepository;
  decryptCredential: (encryptedCredential: string) => string;
  revokeToken: (input: {
    instanceConnectionId: string;
    accessToken: string;
  }) => Promise<void>;
  clock?: () => Date;
}) {
  return async ({ eventId }: { eventId: string }) => {
    const authorization =
      await dependencies.repository.findEventAuthorization(eventId);
    if (!authorization || authorization.credentialState === "deleted") {
      return;
    }
    if (
      authorization.credentialState !== "cleanup_pending" ||
      !authorization.encryptedCredential
    ) {
      return;
    }

    const attemptedAt = dependencies.clock?.() ?? new Date();
    let outcomeCode = "instance_revoked";
    try {
      await dependencies.revokeToken({
        instanceConnectionId: authorization.instanceConnectionId,
        accessToken: dependencies.decryptCredential(
          authorization.encryptedCredential,
        ),
      });
    } catch {
      outcomeCode = "instance_revocation_unconfirmed";
    } finally {
      await dependencies.repository.deleteEventAuthorizationCredential({
        eventId,
        outcomeCode,
        attemptedAt,
      });
    }
  };
}

interface AuthorizationHealthRepository {
  findEvent(eventId: string): Promise<{
    eventId: string;
    state: string;
    deadlineAt?: Date;
    organizerAccountId: string;
  } | null>;
  findEventAuthorization(eventId: string): Promise<{
    encryptedCredential: string | null;
    credentialState: string;
    instanceConnectionId: string;
  } | null>;
  findAccount(accountId: string): Promise<{
    canonicalActorUri: string | null;
  } | null>;
  findAccountRepresentationForConnection(input: {
    accountId: string;
    instanceConnectionId: string;
  }): Promise<{ representation: { mastodonAccountId: string } } | null>;
  findMastodonInstanceConnection(instanceConnectionId: string): Promise<{
    instanceOrigin: string;
    status: string;
  } | null>;
  findAuthorizationRenewalLinkByEventId(eventId: string): Promise<unknown>;
  createOrGetAuthorizationRenewalLink(input: {
    eventId: string;
    organizerAccountId: string;
    instanceConnectionId: string;
    tokenDigest: string;
    encryptedToken: string;
    expiresAt: Date;
    publicationTaskRunAt: Date;
  }): Promise<unknown>;
}

export function createCheckEventAuthorizationHandler(dependencies: {
  repository: AuthorizationHealthRepository;
  decryptCredential: (encryptedCredential: string) => string;
  createRenewalSecret: (createdAt: Date) => {
    tokenDigest: string;
    encryptedToken: string;
    expiresAt: Date;
  };
  checkAuthorization: (input: {
    instanceConnectionId: string;
    accessToken: string;
    canonicalActorUri: string | null;
    mastodonAccountId: string;
  }) => Promise<"valid" | "invalid">;
  blockedMastodonOrigins?: ReadonlySet<string>;
  clock?: () => Date;
}) {
  return async ({ eventId }: { eventId: string }) => {
    const now = dependencies.clock?.() ?? new Date();
    const [event, authorization, existingRenewal] = await Promise.all([
      dependencies.repository.findEvent(eventId),
      dependencies.repository.findEventAuthorization(eventId),
      dependencies.repository.findAuthorizationRenewalLinkByEventId(eventId),
    ]);
    if (
      !event ||
      event.state !== "active" ||
      !event.deadlineAt ||
      event.deadlineAt.getTime() <= now.getTime() ||
      !authorization ||
      authorization.credentialState !== "active" ||
      !authorization.encryptedCredential ||
      existingRenewal
    ) {
      return;
    }
    const [organizer, representation, connection] = await Promise.all([
      dependencies.repository.findAccount(event.organizerAccountId),
      dependencies.repository.findAccountRepresentationForConnection({
        accountId: event.organizerAccountId,
        instanceConnectionId: authorization.instanceConnectionId,
      }),
      dependencies.repository.findMastodonInstanceConnection(
        authorization.instanceConnectionId,
      ),
    ]);
    if (!organizer || !representation || connection?.status !== "active") {
      return;
    }
    let health: "valid" | "invalid";
    try {
      health = await dependencies.checkAuthorization({
        instanceConnectionId: authorization.instanceConnectionId,
        accessToken: dependencies.decryptCredential(
          authorization.encryptedCredential,
        ),
        canonicalActorUri: organizer.canonicalActorUri,
        mastodonAccountId: representation.representation.mastodonAccountId,
      });
    } catch (error) {
      const outcome = classifyInstanceError(error, {
        operation: "read",
        now,
      });
      if (outcome.classification === "permanent") {
        if (
          outcome.code === INSTANCE_FAILURE_CODES.authorizationInvalid ||
          outcome.code === INSTANCE_FAILURE_CODES.permissionDenied
        ) {
          health = "invalid";
        } else {
          throw new TaskHandlerError(outcome.code);
        }
      } else {
        const retryCutoff = new Date(event.deadlineAt.getTime() - 1_000);
        if (retryCutoff.getTime() <= now.getTime()) {
          throw new TaskHandlerError(outcome.code);
        }
        throw new TaskHandlerError(outcome.code, {
          retryable: true,
          retryAt: new Date(
            Math.min(now.getTime() + 5 * 60_000, retryCutoff.getTime()),
          ),
        });
      }
    }
    if (
      health === "valid" ||
      dependencies.blockedMastodonOrigins?.has(connection.instanceOrigin)
    ) {
      return;
    }
    const secret = dependencies.createRenewalSecret(now);
    await dependencies.repository.createOrGetAuthorizationRenewalLink({
      eventId,
      organizerAccountId: event.organizerAccountId,
      instanceConnectionId: authorization.instanceConnectionId,
      tokenDigest: secret.tokenDigest,
      encryptedToken: secret.encryptedToken,
      expiresAt:
        secret.expiresAt.getTime() < event.deadlineAt.getTime()
          ? secret.expiresAt
          : event.deadlineAt,
      publicationTaskRunAt: now,
    });
  };
}

interface RenewalPublicationRepository {
  findAuthorizationRenewalLink(renewalLinkId: string): Promise<{
    renewalLinkId: string;
    eventId: string;
    organizerAccountId: string;
    encryptedToken: string;
    expiresAt: Date;
    usedAt: Date | null;
    deliveryPublicationId: string | null;
  } | null>;
  findEvent(eventId: string): Promise<{
    state: string;
    latestEventPublicationId?: string | null;
  } | null>;
  findAccount(accountId: string): Promise<{ acct?: string } | null>;
  findPublication(publicationId: string): Promise<{
    publicationId: string;
    state: string;
    mastodonStatusId?: string | null;
  } | null>;
  createPublication(input: {
    eventId: string;
    kind: "authorization_renewal";
    visibility: "direct";
    replyToStatusId: string;
    messageKey: string;
    idempotencyKey: string;
  }): Promise<{ publicationId: string; state: string }>;
  markPublicationPublished(input: {
    publicationId: string;
    mastodonStatusId: string;
    mastodonStatusUrl: string | null;
  }): Promise<unknown>;
  markPublicationFailed(input: {
    publicationId: string;
    errorCode: string;
  }): Promise<unknown>;
  markAuthorizationRenewalLinkDelivered(
    renewalLinkId: string,
    publicationId: string,
  ): Promise<void>;
}

export function createPublishAuthorizationRenewalHandler(dependencies: {
  repository: RenewalPublicationRepository;
  decryptRenewalToken: (encryptedToken: string) => string;
  botPublication?: Pick<BotPublicationService, "execute">;
  publish?: (
    request: MastodonPublicationRequest,
  ) => Promise<{ statusId: string; url: string | null }>;
  publicWebOrigin: string;
  locale: Locale;
  clock?: () => Date;
}) {
  return async ({ renewalLinkId }: { renewalLinkId: string }) => {
    const now = dependencies.clock?.() ?? new Date();
    const link =
      await dependencies.repository.findAuthorizationRenewalLink(renewalLinkId);
    if (!link || link.usedAt || link.expiresAt.getTime() <= now.getTime()) {
      return;
    }
    const [event, organizer] = await Promise.all([
      dependencies.repository.findEvent(link.eventId),
      dependencies.repository.findAccount(link.organizerAccountId),
    ]);
    if (
      !event ||
      event.state !== "active" ||
      !event.latestEventPublicationId ||
      !organizer?.acct
    ) {
      return;
    }
    const eventPublication = await dependencies.repository.findPublication(
      event.latestEventPublicationId,
    );
    if (!eventPublication?.mastodonStatusId) return;
    if (link.deliveryPublicationId) return;
    const token = dependencies.decryptRenewalToken(link.encryptedToken);
    const renewalUrl = new URL(
      `/${dependencies.locale}/renew/${encodeURIComponent(token)}`,
      dependencies.publicWebOrigin,
    ).toString();
    const message = formatPublicGiveawayWorkerMessage(
      dependencies.locale,
      "authorizationRenewal",
      { mention: `@${organizer.acct.replace(/^@+/, "")}`, renewalUrl },
    );
    const idempotencyKey = `authorization_renewal:${link.eventId}`;
    const publication = await dependencies.repository.createPublication({
      eventId: link.eventId,
      kind: "authorization_renewal",
      visibility: "direct",
      replyToStatusId: eventPublication.mastodonStatusId,
      messageKey: "PublicGiveaway.authorizationRenewal",
      idempotencyKey,
    });
    if (publication.state === "published") {
      await dependencies.repository.markAuthorizationRenewalLinkDelivered(
        link.renewalLinkId,
        publication.publicationId,
      );
      return;
    }
    if (publication.state === "permanent_failed") return;
    const request: MastodonPublicationRequest = {
      kind: "authorization_renewal",
      status: message,
      visibility: "direct",
      inReplyToStatusId: eventPublication.mastodonStatusId,
      idempotencyKey,
    };
    let outcome: string;
    if (dependencies.botPublication) {
      outcome = await dependencies.botPublication.execute({
        publicationId: publication.publicationId,
        request,
      });
    } else {
      if (!dependencies.publish) {
        throw new Error("BOT_PUBLICATION_SERVICE_REQUIRED");
      }
      try {
        const published = await dependencies.publish(request);
        await dependencies.repository.markPublicationPublished({
          publicationId: publication.publicationId,
          mastodonStatusId: published.statusId,
          mastodonStatusUrl: published.url,
        });
        outcome = "published";
      } catch {
        await dependencies.repository.markPublicationFailed({
          publicationId: publication.publicationId,
          errorCode: "authorization_renewal_publication_failed",
        });
        return;
      }
    }
    if (outcome === "published") {
      await dependencies.repository.markAuthorizationRenewalLinkDelivered(
        link.renewalLinkId,
        publication.publicationId,
      );
    }
  };
}

import type { Locale } from "@lucky-mastodon/i18n";
import { formatPublicGiveawayWorkerMessage } from "@lucky-mastodon/i18n/worker";
import {
  classifyInstanceError,
  INSTANCE_FAILURE_CODES,
  type MastodonPublicationRequest,
} from "@lucky-mastodon/mastodon";
import type { BotPublicationService } from "./bot-publication.js";
import { TaskHandlerError } from "./public-giveaway-creation.js";
