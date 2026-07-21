export interface EventAuthorizationCleanupRepository {
  findEventAuthorization(eventId: string): Promise<{
    encryptedCredential: string | null;
    credentialState: string;
    instanceOrigin: string | null;
    oauthRegistrationId: string | null;
  } | null>;
  findRemoteOauthRegistration(registrationId: string): Promise<{
    instanceOrigin: string;
    clientId: string;
    encryptedClientSecret: string;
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
  revokeRemoteToken: (input: {
    instanceOrigin: string;
    accessToken: string;
    clientId: string;
    clientSecret: string;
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
    let outcomeCode = "authorization_deleted";
    try {
      if (authorization.oauthRegistrationId && authorization.instanceOrigin) {
        const registration =
          await dependencies.repository.findRemoteOauthRegistration(
            authorization.oauthRegistrationId,
          );
        if (
          !registration ||
          registration.instanceOrigin !== authorization.instanceOrigin
        ) {
          throw new Error("Remote authorization registration is unavailable.");
        }
        await dependencies.revokeRemoteToken({
          instanceOrigin: authorization.instanceOrigin,
          accessToken: dependencies.decryptCredential(
            authorization.encryptedCredential,
          ),
          clientId: registration.clientId,
          clientSecret: dependencies.decryptCredential(
            registration.encryptedClientSecret,
          ),
        });
        outcomeCode = "remote_revoked";
      }
    } catch {
      outcomeCode = "remote_revocation_unconfirmed";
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
    instanceOrigin: string | null;
    oauthRegistrationId: string | null;
  } | null>;
  findAccount(accountId: string): Promise<{
    canonicalActorUri: string | null;
    homeMastodonAccountId: string | null;
  } | null>;
  findAuthorizationRenewalLinkByEventId(eventId: string): Promise<unknown>;
  createOrGetAuthorizationRenewalLink(input: {
    eventId: string;
    organizerAccountId: string;
    oauthRegistrationId: string | null;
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
    instanceOrigin: string;
    oauthRegistrationId: string;
    accessToken: string;
    canonicalActorUri: string;
    homeMastodonAccountId: string;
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
      !authorization.instanceOrigin ||
      !authorization.oauthRegistrationId ||
      existingRenewal
    ) {
      return;
    }
    const organizer = await dependencies.repository.findAccount(
      event.organizerAccountId,
    );
    if (!organizer?.canonicalActorUri || !organizer.homeMastodonAccountId) {
      return;
    }
    let health: "valid" | "invalid";
    try {
      health = await dependencies.checkAuthorization({
        instanceOrigin: authorization.instanceOrigin,
        oauthRegistrationId: authorization.oauthRegistrationId,
        accessToken: dependencies.decryptCredential(
          authorization.encryptedCredential,
        ),
        canonicalActorUri: organizer.canonicalActorUri,
        homeMastodonAccountId: organizer.homeMastodonAccountId,
      });
    } catch {
      const retryCutoff = new Date(event.deadlineAt.getTime() - 1_000);
      if (retryCutoff.getTime() <= now.getTime()) {
        throw new TaskHandlerError("authorization_health_check_failed");
      }
      throw new TaskHandlerError("authorization_health_check_failed", {
        retryable: true,
        retryAt: new Date(
          Math.min(now.getTime() + 5 * 60_000, retryCutoff.getTime()),
        ),
      });
    }
    if (
      health === "valid" ||
      dependencies.blockedMastodonOrigins?.has(authorization.instanceOrigin)
    ) {
      return;
    }
    const secret = dependencies.createRenewalSecret(now);
    await dependencies.repository.createOrGetAuthorizationRenewalLink({
      eventId,
      organizerAccountId: event.organizerAccountId,
      oauthRegistrationId: authorization.oauthRegistrationId,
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
  publish: (
    request: MastodonPublicationRequest,
  ) => Promise<MastodonPublicationResult>;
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
    const request: MastodonPublicationRequest = {
      kind: "authorization_renewal",
      status: message,
      visibility: "direct",
      inReplyToStatusId: eventPublication.mastodonStatusId,
      idempotencyKey,
    };
    try {
      const published = await dependencies.publish(request);
      await dependencies.repository.markPublicationPublished({
        publicationId: publication.publicationId,
        mastodonStatusId: published.statusId,
        mastodonStatusUrl: published.url,
      });
      await dependencies.repository.markAuthorizationRenewalLinkDelivered(
        link.renewalLinkId,
        publication.publicationId,
      );
    } catch {
      await dependencies.repository.markPublicationFailed({
        publicationId: publication.publicationId,
        errorCode: "authorization_renewal_publication_failed",
      });
    }
  };
}

import type { Locale } from "@lucky-mastodon/i18n";
import { formatPublicGiveawayWorkerMessage } from "@lucky-mastodon/i18n/worker";
import type { MastodonPublicationRequest } from "@lucky-mastodon/mastodon";
import {
  type MastodonPublicationResult,
  TaskHandlerError,
} from "./public-giveaway-creation.js";
