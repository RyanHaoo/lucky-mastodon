import { createHash } from "node:crypto";
import {
  createBotPublicationFingerprintMaterial,
  decideBotPublicationFailure,
} from "@lucky-mastodon/domain";
import {
  InstanceOperationError,
  type MastodonPublicationRequest,
} from "@lucky-mastodon/mastodon";
import type { BotPublicationStatusPage } from "../mastodon/masto-worker-adapter.js";
import type { MastodonPublicationResult } from "./public-giveaway-creation.js";

export interface BotPublicationReference {
  readonly publicationId: string;
  readonly kind: string;
  readonly state: string;
  readonly visibility: string;
  readonly replyToStatusId: string | null;
  readonly idempotencyKey: string;
  readonly contentFingerprint: string;
  readonly firstAttemptAt: Date | null;
}

export interface BotPublicationRepository {
  findPublication(
    publicationId: string,
  ): Promise<BotPublicationReference | null>;
  prepareBotPublicationAttempt(input: {
    publicationId: string;
    contentFingerprint: string;
    now?: Date;
  }): Promise<BotPublicationReference | null>;
  markBotPublicationAmbiguous(input: {
    publicationId: string;
    errorCode: string;
    now?: Date;
  }): Promise<unknown>;
  markBotPublicationDeferred(input: {
    publicationId: string;
    errorCode: string;
    now?: Date;
  }): Promise<unknown>;
  markBotPublicationPermanentFailed(input: {
    publicationId: string;
    errorCode: string;
    now?: Date;
  }): Promise<unknown>;
  acceptBotPublication(input: {
    publicationId: string;
    mastodonStatusId: string;
    mastodonStatusUrl: string | null;
    acceptedAt: Date;
    reconciledAt?: Date | null;
    creationLinkValiditySeconds: number;
  }): Promise<unknown>;
  markBotPublicationReconciled(input: {
    publicationId: string;
    now?: Date;
  }): Promise<unknown>;
  recordInstanceRecoveryFailure(input: {
    instanceConnectionId: string;
    operationFamily: "bot_publication";
    failureCode: string;
    retryAfterAt?: Date | null;
    now?: Date;
  }): Promise<{
    readonly recoveryId: string;
    readonly nextProbeAt: Date | null;
  }>;
  markInstanceRecoveryRecovered(input: {
    instanceConnectionId: string;
    operationFamily: "bot_publication";
    now?: Date;
  }): Promise<unknown>;
  enqueueJob(input: {
    taskType: "recover_instance_operation" | "reconcile_bot_publication";
    entityId: string;
    startAfter?: Date;
  }): Promise<unknown>;
}

export type BotPublicationExecutionOutcome =
  | "published"
  | "deferred"
  | "ambiguous"
  | "permanent_failed";

export interface BotPublicationService {
  execute(input: {
    publicationId: string;
    request: MastodonPublicationRequest;
  }): Promise<BotPublicationExecutionOutcome>;
  reconcile(
    publicationId: string,
  ): Promise<"published" | "definitive_absence" | "deferred" | "uncertain">;
}

interface BotPublicationServiceDependencies {
  readonly repository: BotPublicationRepository;
  readonly botAccountId: string;
  readonly botInstanceConnectionId: string;
  readonly creationLinkValiditySeconds: number;
  readonly publish: (
    request: MastodonPublicationRequest,
  ) => Promise<MastodonPublicationResult>;
  readonly listStatusesPage: (
    cursor: string | null,
  ) => Promise<BotPublicationStatusPage>;
  readonly clock?: () => Date;
  readonly reconciliationPageLimit?: number;
}

export function createBotPublicationService(
  dependencies: BotPublicationServiceDependencies,
): BotPublicationService {
  return {
    async execute(input) {
      const now = dependencies.clock?.() ?? new Date();
      const existing = await requiredPublication(
        dependencies.repository,
        input.publicationId,
      );
      if (existing.state === "published") {
        await closePublicationRecovery(dependencies, now);
        return "published";
      }
      if (existing.state === "permanent_failed") return "permanent_failed";
      if (existing.state === "ambiguous") {
        await dependencies.repository.enqueueJob({
          taskType: "reconcile_bot_publication",
          entityId: existing.publicationId,
        });
        return "ambiguous";
      }
      assertPublicationBinding(existing, input.request);
      const contentFingerprint = fingerprint(existing, input.request.status);
      const attempting =
        await dependencies.repository.prepareBotPublicationAttempt({
          publicationId: input.publicationId,
          contentFingerprint,
          now,
        });
      if (!attempting) throw new Error("PUBLICATION_NOT_FOUND");
      if (attempting.state === "published") {
        await closePublicationRecovery(dependencies, now);
        return "published";
      }
      if (attempting.state === "permanent_failed") return "permanent_failed";

      try {
        const result = await dependencies.publish(input.request);
        await dependencies.repository.acceptBotPublication({
          publicationId: input.publicationId,
          mastodonStatusId: result.statusId,
          mastodonStatusUrl: result.url,
          acceptedAt: result.acceptedAt,
          creationLinkValiditySeconds: dependencies.creationLinkValiditySeconds,
        });
        await closePublicationRecovery(dependencies, now);
        return "published";
      } catch (error) {
        if (!(error instanceof InstanceOperationError)) throw error;
        if (error.instanceOutcome.classification === "success") throw error;
        const decision = decideBotPublicationFailure(
          error.instanceOutcome.classification,
        );
        if (decision === "reject") {
          await dependencies.repository.markBotPublicationPermanentFailed({
            publicationId: input.publicationId,
            errorCode: error.instanceOutcome.code,
            now,
          });
          return "permanent_failed";
        }
        if (decision === "reconcile") {
          await dependencies.repository.markBotPublicationAmbiguous({
            publicationId: input.publicationId,
            errorCode: error.instanceOutcome.code,
            now,
          });
          await dependencies.repository.enqueueJob({
            taskType: "reconcile_bot_publication",
            entityId: input.publicationId,
          });
          return "ambiguous";
        }
        await dependencies.repository.markBotPublicationDeferred({
          publicationId: input.publicationId,
          errorCode: error.instanceOutcome.code,
          now,
        });
        const recovery =
          await dependencies.repository.recordInstanceRecoveryFailure({
            instanceConnectionId: dependencies.botInstanceConnectionId,
            operationFamily: "bot_publication",
            failureCode: error.instanceOutcome.code,
            retryAfterAt: error.instanceOutcome.retryAfterAt,
            now,
          });
        await dependencies.repository.enqueueJob({
          taskType: "recover_instance_operation",
          entityId: recovery.recoveryId,
          startAfter: recovery.nextProbeAt ?? undefined,
        });
        return "deferred";
      }
    },

    async reconcile(publicationId) {
      const publication = await requiredPublication(
        dependencies.repository,
        publicationId,
      );
      if (publication.state === "published") return "published";
      if (
        publication.state !== "ambiguous" ||
        !publication.firstAttemptAt ||
        !publication.contentFingerprint
      ) {
        throw new Error("PUBLICATION_RECONCILIATION_INVALID");
      }

      const now = dependencies.clock?.() ?? new Date();
      const matches = [];
      let cursor: string | null = null;
      let searchComplete = false;
      try {
        for (
          let pageNumber = 0;
          pageNumber < (dependencies.reconciliationPageLimit ?? 10);
          pageNumber += 1
        ) {
          const page = await dependencies.listStatusesPage(cursor);
          let reachedBoundary = false;
          for (const status of page.statuses) {
            if (status.acceptedAt < publication.firstAttemptAt) {
              reachedBoundary = true;
              continue;
            }
            if (
              fingerprint(publication, status.normalizedContent) ===
                publication.contentFingerprint &&
              status.replyToStatusId === publication.replyToStatusId &&
              status.visibility === publication.visibility
            ) {
              matches.push(status);
            }
          }
          if (reachedBoundary || !page.nextCursor) {
            searchComplete = true;
            break;
          }
          cursor = page.nextCursor;
        }
      } catch (error) {
        if (!(error instanceof InstanceOperationError)) throw error;
        await dependencies.repository.markBotPublicationDeferred({
          publicationId,
          errorCode: error.instanceOutcome.code,
          now,
        });
        return "deferred";
      }

      if (matches.length === 1) {
        const [match] = matches;
        if (!match) throw new Error("PUBLICATION_RECONCILIATION_INVALID");
        await dependencies.repository.acceptBotPublication({
          publicationId,
          mastodonStatusId: match.statusId,
          mastodonStatusUrl: match.url,
          acceptedAt: match.acceptedAt,
          reconciledAt: now,
          creationLinkValiditySeconds: dependencies.creationLinkValiditySeconds,
        });
        await closePublicationRecovery(dependencies, now);
        return "published";
      }
      await dependencies.repository.markBotPublicationReconciled({
        publicationId,
        now,
      });
      if (!searchComplete && matches.length === 0) {
        await dependencies.repository.markBotPublicationAmbiguous({
          publicationId,
          errorCode: "publication_search_bound_exhausted",
          now,
        });
        return "uncertain";
      }
      if (matches.length > 1) {
        await dependencies.repository.markBotPublicationAmbiguous({
          publicationId,
          errorCode: "publication_multiple_matches",
          now,
        });
        return "uncertain";
      }
      await dependencies.repository.markBotPublicationDeferred({
        publicationId,
        errorCode: "publication_definitively_absent",
        now,
      });
      return "definitive_absence";
    },
  };
}

function closePublicationRecovery(
  dependencies: BotPublicationServiceDependencies,
  now: Date,
): Promise<unknown> {
  return dependencies.repository.markInstanceRecoveryRecovered({
    instanceConnectionId: dependencies.botInstanceConnectionId,
    operationFamily: "bot_publication",
    now,
  });
}

function fingerprint(
  publication: Pick<
    BotPublicationReference,
    "kind" | "replyToStatusId" | "visibility" | "idempotencyKey"
  >,
  normalizedContent: string,
): string {
  return createHash("sha256")
    .update(
      createBotPublicationFingerprintMaterial({
        kind: publication.kind,
        replyToStatusId: publication.replyToStatusId ?? "",
        visibility: publication.visibility,
        normalizedContent,
        linkIdentity: publication.idempotencyKey,
      }),
    )
    .digest("hex");
}

function assertPublicationBinding(
  publication: BotPublicationReference,
  request: MastodonPublicationRequest,
): void {
  if (
    publication.kind !== request.kind ||
    publication.visibility !== request.visibility ||
    publication.replyToStatusId !== request.inReplyToStatusId ||
    publication.idempotencyKey !== request.idempotencyKey
  ) {
    throw new Error("PUBLICATION_BINDING_MISMATCH");
  }
}

async function requiredPublication(
  repository: BotPublicationRepository,
  publicationId: string,
): Promise<BotPublicationReference> {
  const publication = await repository.findPublication(publicationId);
  if (!publication) throw new Error("PUBLICATION_NOT_FOUND");
  return publication;
}
