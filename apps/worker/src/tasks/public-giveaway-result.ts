import { createHash } from "node:crypto";
import {
  type CandidatePolicyVersion,
  createDrawRuleVersion,
  createPublicGiveawayCandidateSnapshot,
  determinePublicGiveawayResult,
  ELIGIBILITY_RULES,
  type EligibilityRule,
  MAX_PUBLIC_GIVEAWAY_CANDIDATES,
  PUBLIC_GIVEAWAY_RESULT_CODES,
  type WinnerResultOutcome,
} from "@lucky-mastodon/domain";
import type { Locale } from "@lucky-mastodon/i18n";
import { formatPublicGiveawayWorkerMessage } from "@lucky-mastodon/i18n/worker";
import {
  buildPublicationIdempotencyKey,
  buildResultPublicationRequest,
  classifyInstanceError,
  INSTANCE_FAILURE_CODES,
  MASTODON_DEFAULT_PAGE_LIMIT,
  type MastodonPublicationRequest,
  type NormalizedMastodonAccount,
  type NormalizedMastodonAccountPage,
  type NormalizedMastodonReplyContext,
  type NormalizedMastodonStatus,
} from "@lucky-mastodon/mastodon";
import type { BotPublicationService } from "./bot-publication.js";
import type { MastodonPublicationResult } from "./public-giveaway-creation.js";

interface EventReference {
  readonly eventId: string;
  readonly publicId?: string;
  readonly targetPostId: string;
  readonly organizerAccountId: string;
  readonly winnerCount: number;
  readonly eligibilityRules?: readonly string[];
  readonly candidatePolicyVersion?: CandidatePolicyVersion | string;
  readonly boundBotAccountId?: string | null;
  readonly state: string;
  readonly latestEventPublicationId?: string | null;
  readonly failureCode?: string | null;
}

interface TargetPostReference {
  readonly targetPostId: string;
  readonly authorAccountId?: string;
  readonly visibility?: string;
  readonly canonicalStatusUri?: string | null;
  readonly url?: string;
}

interface AccountReference {
  readonly accountId: string;
  readonly acct?: string;
  readonly canonicalActorUri?: string | null;
}

interface AccountRepresentationReference {
  readonly accountId: string;
  readonly instanceConnectionId: string;
  readonly mastodonAccountId: string;
}

interface TargetPostRepresentationReference {
  readonly targetPostId: string;
  readonly instanceConnectionId: string;
  readonly mastodonStatusId: string;
}

interface SnapshotReference {
  readonly snapshotId: string;
  readonly status: string;
  readonly collectionCursor: string | null;
  readonly candidateCount?: number | null;
  readonly snapshotDigest?: string | null;
  readonly drawRuleVersion: string;
}

interface RandomnessReference {
  readonly randomnessId: string;
  readonly round: string | null;
  readonly value: string | null;
  readonly status: string;
}

interface ResultReference {
  readonly resultId: string;
  readonly outcome: WinnerResultOutcome;
  readonly winnerCount: number;
}

interface WinnerReference {
  readonly accountId: string;
  readonly winnerPosition: number;
}

interface PublicationReference {
  readonly publicationId: string;
  readonly state: string;
  readonly mastodonStatusId?: string | null;
  readonly mastodonStatusUrl?: string | null;
}

export interface PublicGiveawayResultRepository {
  findEvent(eventId: string): Promise<EventReference | null>;
  findTargetPost(targetPostId: string): Promise<TargetPostReference | null>;
  findAccount(accountId: string): Promise<AccountReference | null>;
  findEventAuthorization(eventId: string): Promise<{
    encryptedCredential: string | null;
    instanceConnectionId: string;
  } | null>;
  findAccountRepresentationForConnection(input: {
    accountId: string;
    instanceConnectionId: string;
  }): Promise<{
    account: AccountReference;
    representation: AccountRepresentationReference;
  } | null>;
  findTargetPostRepresentationForConnection(input: {
    targetPostId: string;
    instanceConnectionId: string;
  }): Promise<{
    targetPost: TargetPostReference;
    representation: TargetPostRepresentationReference;
  } | null>;
  findCandidateSnapshot(eventId: string): Promise<SnapshotReference | null>;
  startCandidateFreeze(input: {
    eventId: string;
    drawRuleVersion: string;
    initialCursor: string;
    now: Date;
  }): Promise<SnapshotReference>;
  persistFreezePage(input: {
    snapshotId: string;
    expectedCursor: string;
    nextCursor: string;
    blockedAccountIds: string[];
    candidateAccountIds: string[];
    now: Date;
  }): Promise<{
    applied: boolean;
    observationCount: number;
    eligibleCount?: number;
  }>;
  listEligibleCandidateInputs(snapshotId: string): Promise<
    {
      accountId: string;
      canonicalMaterial: string;
      displayAcct: string;
    }[]
  >;
  completeCandidateSnapshot(input: {
    eventId: string;
    snapshotId: string;
    expectedCursor: string;
    candidates: {
      accountId: string;
      canonicalPosition: number;
      canonicalMaterial: string;
      displayAcct: string;
    }[];
    snapshotDigest: string;
    completedAt: Date;
  }): Promise<SnapshotReference>;
  failCandidateFreeze(input: {
    eventId: string;
    failureCode: string;
    now?: Date;
  }): Promise<unknown>;
  deferCandidateFreeze(input: {
    eventId: string;
    instanceConnectionId: string;
    failureCode: string;
    recoveryWindowSeconds: number;
    retryAfterAt?: Date | null;
    now: Date;
  }): Promise<
    | {
        kind: "deferred";
        recoveryId: string;
        freezeRecoveryExpiresAt: Date;
      }
    | { kind: "expired" | "no_op" }
  >;
  listDelayedCandidateFreezes(instanceConnectionId: string): Promise<
    {
      eventId: string;
      snapshotId: string;
      freezeRecoveryExpiresAt: Date;
    }[]
  >;
  resumeCandidateFreeze(input: {
    eventId: string;
    now: Date;
    enqueueJob?: boolean;
  }): Promise<"resumed" | "expired" | "no_op">;
  failEvent(eventId: string, failureCode: string): Promise<unknown>;
  upsertAccountIdentity(input: {
    instanceConnectionId: string;
    mastodonAccountId: string;
    acct: string;
    url?: string | null;
    canonicalActorUri?: string | null;
    observedAt?: Date;
  }): Promise<
    | { kind: "resolved"; account: AccountReference }
    | { kind: "identity_conflict"; reason: string }
  >;
  findRandomnessRecord(eventId: string): Promise<RandomnessReference | null>;
  lockPublicRandomness(input: {
    eventId: string;
    provider: string;
    round: string;
    lockedAt: Date;
    availableAt?: Date;
  }): Promise<RandomnessReference>;
  listCandidates(snapshotId: string): Promise<
    {
      accountId: string;
      canonicalPosition: number;
      canonicalMaterial: string;
    }[]
  >;
  findWinnerResult(eventId: string): Promise<ResultReference | null>;
  recordWinnerResult(input: {
    eventId: string;
    snapshotId: string;
    randomnessId?: string;
    randomnessRound?: string;
    randomnessValue?: string;
    outcome: WinnerResultOutcome;
    winners: WinnerReference[];
    determinedAt: Date;
  }): Promise<ResultReference>;
  listWinners(resultId: string): Promise<WinnerReference[]>;
  createPublication(input: {
    eventId: string;
    kind: "result_notification" | "failure_feedback";
    visibility: "public" | "unlisted";
    replyToStatusId: string;
    messageKey: string;
    idempotencyKey: string;
  }): Promise<PublicationReference>;
  findPublication(publicationId: string): Promise<PublicationReference | null>;
  markPublicationPublished(input: {
    publicationId: string;
    mastodonStatusId: string;
    mastodonStatusUrl: string | null;
  }): Promise<unknown>;
  markPublicationFailed(input: {
    publicationId: string;
    errorCode: string;
  }): Promise<unknown>;
  markResultPublication(
    eventId: string,
    publicationId: string,
  ): Promise<unknown>;
  markResultPublicationFailed(
    eventId: string,
    publicationId: string,
  ): Promise<unknown>;
}

export function createPublishEventFailureHandler(dependencies: {
  repository: PublicGiveawayResultRepository;
  botPublication: BotPublicationService;
  publicWebOrigin: string;
  locale: Locale;
}) {
  return async ({ eventId }: { eventId: string }) => {
    const event = await dependencies.repository.findEvent(eventId);
    if (
      !event ||
      event.state !== "failed" ||
      event.failureCode !== "freeze_instance_unavailable" ||
      !event.latestEventPublicationId
    ) {
      return;
    }
    const [targetPost, organizer, eventPublication] = await Promise.all([
      dependencies.repository.findTargetPost(event.targetPostId),
      dependencies.repository.findAccount(event.organizerAccountId),
      dependencies.repository.findPublication(event.latestEventPublicationId),
    ]);
    if (
      (targetPost?.visibility !== "public" &&
        targetPost?.visibility !== "unlisted") ||
      !organizer?.acct ||
      !eventPublication?.mastodonStatusId
    ) {
      return;
    }
    const detailsUrl = createPublicUrl(dependencies.publicWebOrigin, [
      dependencies.locale,
      "giveaways",
      event.publicId ?? eventId,
    ]);
    const message = formatPublicGiveawayWorkerMessage(
      dependencies.locale,
      "freezeFailure",
      {
        mention: `@${organizer.acct.replace(/^@+/, "")}`,
        detailsUrl,
      },
    );
    const request: MastodonPublicationRequest = {
      kind: "failure_feedback",
      status: message,
      visibility: targetPost.visibility,
      inReplyToStatusId: eventPublication.mastodonStatusId,
      idempotencyKey: buildPublicationIdempotencyKey(
        "failure_feedback",
        eventId,
      ),
    };
    const publication = await dependencies.repository.createPublication({
      eventId,
      kind: "failure_feedback",
      visibility: targetPost.visibility,
      replyToStatusId: eventPublication.mastodonStatusId,
      messageKey: "PublicGiveaway.freezeFailure",
      idempotencyKey: request.idempotencyKey,
    });
    if (
      publication.state === "published" ||
      publication.state === "permanent_failed"
    ) {
      return;
    }
    await dependencies.botPublication.execute({
      publicationId: publication.publicationId,
      request,
    });
  };
}

export interface PublicGiveawayMastodonReader {
  readTargetStatus(input: {
    targetStatusId: string;
  }): Promise<NormalizedMastodonStatus>;
  listOrganizerBlocks(input: {
    cursor: string | null;
    limit: number;
  }): Promise<NormalizedMastodonAccountPage>;
  listFavoriteAccounts(input: {
    targetStatusId: string;
    cursor: string | null;
    limit: number;
  }): Promise<NormalizedMastodonAccountPage>;
  listBoostAccounts?(input: {
    targetStatusId: string;
    cursor: string | null;
    limit: number;
  }): Promise<NormalizedMastodonAccountPage>;
  readReplyContext?(input: {
    targetStatusId: string;
  }): Promise<NormalizedMastodonReplyContext>;
}

export const PUBLIC_GIVEAWAY_FREEZE_SOURCE_CODES = {
  blocks: "freeze_blocks_source_failed",
  favorites: "freeze_favorites_source_failed",
  boosts: "freeze_boosts_source_failed",
  replies: "freeze_replies_source_failed",
  replyRefreshPending: "reply_context_refresh_pending",
  replySaturated: "reply_context_saturated",
} as const;

export interface PublicRandomnessBoundary {
  lockFutureRound(now: Date): Promise<{ round: string; availableAt: Date }>;
  get(round: string): Promise<{ round: string; value: string }>;
}

export function createClosePublicGiveawayHandler(dependencies: {
  repository: PublicGiveawayResultRepository;
  applicationVersion: string;
  clock?: () => Date;
}) {
  return async ({ eventId }: { eventId: string }) => {
    const event = await dependencies.repository.findEvent(eventId);
    if (!event || event.state !== "active") {
      return;
    }
    await dependencies.repository.startCandidateFreeze({
      eventId,
      drawRuleVersion: createDrawRuleVersion(dependencies.applicationVersion),
      initialCursor: "blocks:",
      now: dependencies.clock?.() ?? new Date(),
    });
  };
}

export function createFreezeFavoriteCandidatesHandler(dependencies: {
  repository: PublicGiveawayResultRepository;
  decryptCredential: (encryptedCredential: string) => string;
  createReader: (
    accessToken: string,
    context: {
      instanceConnectionId: string;
      targetPost: TargetPostReference;
      targetRepresentation: TargetPostRepresentationReference;
      organizer: AccountReference;
      organizerRepresentation: AccountRepresentationReference;
    },
  ) => PublicGiveawayMastodonReader | Promise<PublicGiveawayMastodonReader>;
  freezeRecoveryWindowSeconds?: number;
  clock?: () => Date;
}) {
  return async ({
    eventId,
    snapshotId,
  }: {
    eventId: string;
    snapshotId: string;
  }) => {
    const now = dependencies.clock?.() ?? new Date();
    const [event, snapshot, authorization] = await Promise.all([
      dependencies.repository.findEvent(eventId),
      dependencies.repository.findCandidateSnapshot(eventId),
      dependencies.repository.findEventAuthorization(eventId),
    ]);
    if (
      !event ||
      event.state !== "freezing" ||
      !snapshot ||
      snapshot.snapshotId !== snapshotId ||
      snapshot.status !== "collecting" ||
      !snapshot.collectionCursor ||
      !authorization?.encryptedCredential
    ) {
      return;
    }

    const [
      targetPost,
      organizer,
      targetRepresentation,
      organizerRepresentation,
    ] = await Promise.all([
      dependencies.repository.findTargetPost(event.targetPostId),
      dependencies.repository.findAccount(event.organizerAccountId),
      dependencies.repository.findTargetPostRepresentationForConnection({
        targetPostId: event.targetPostId,
        instanceConnectionId: authorization.instanceConnectionId,
      }),
      dependencies.repository.findAccountRepresentationForConnection({
        accountId: event.organizerAccountId,
        instanceConnectionId: authorization.instanceConnectionId,
      }),
    ]);
    if (
      !targetPost ||
      !organizer ||
      !targetRepresentation ||
      !organizerRepresentation ||
      targetPost.authorAccountId !== organizer.accountId
    ) {
      await dependencies.repository.failCandidateFreeze({
        eventId,
        failureCode: "freeze_context_missing",
        now,
      });
      return;
    }

    const cursor = parseCollectionCursor(snapshot.collectionCursor);
    const eligibilityRules = normalizeEventEligibilityRules(
      event.eligibilityRules,
    );
    try {
      const reader = await dependencies.createReader(
        dependencies.decryptCredential(authorization.encryptedCredential),
        {
          instanceConnectionId: authorization.instanceConnectionId,
          targetPost,
          targetRepresentation: targetRepresentation.representation,
          organizer,
          organizerRepresentation: organizerRepresentation.representation,
        },
      );
      if (cursor.phase === "blocks") {
        if (cursor.cursor === null) {
          const status = await reader.readTargetStatus({
            targetStatusId:
              targetRepresentation.representation.mastodonStatusId,
          });
          if (
            status.mastodonStatusId !==
              targetRepresentation.representation.mastodonStatusId ||
            status.author.mastodonAccountId !==
              organizerRepresentation.representation.mastodonAccountId
          ) {
            await dependencies.repository.failCandidateFreeze({
              eventId,
              failureCode: "target_post_access_failed",
              now,
            });
            return;
          }
        }
        const page = await reader.listOrganizerBlocks({
          cursor: cursor.cursor,
          limit: MASTODON_DEFAULT_PAGE_LIMIT,
        });
        const accounts = await Promise.all(
          page.accounts.map((account) =>
            dependencies.repository.upsertAccountIdentity({
              instanceConnectionId: authorization.instanceConnectionId,
              mastodonAccountId: account.mastodonAccountId,
              canonicalActorUri: account.canonicalActorUri,
              acct: account.acct,
              url: account.url,
              observedAt: now,
            }),
          ),
        );
        const blockedAccountIds = accounts.map((account) => {
          if (account.kind === "identity_conflict") {
            throw new Error("Mastodon account identity is inconsistent");
          }
          return account.account.accountId;
        });
        await dependencies.repository.persistFreezePage({
          snapshotId,
          expectedCursor: snapshot.collectionCursor,
          nextCursor: page.nextCursor
            ? encodeCollectionCursor("blocks", page.nextCursor)
            : encodeNextSelectedPhase(null, eligibilityRules),
          blockedAccountIds,
          candidateAccountIds: [],
          now,
        });
        return;
      }

      if (!phaseIsSelected(cursor.phase, eligibilityRules)) {
        await dependencies.repository.persistFreezePage({
          snapshotId,
          expectedCursor: snapshot.collectionCursor,
          nextCursor: encodeNextSelectedPhase(cursor.phase, eligibilityRules),
          blockedAccountIds: [],
          candidateAccountIds: [],
          now,
        });
        return;
      }

      if (cursor.phase === "replies") {
        if (!reader.readReplyContext) {
          throw new Error("Reply context capability is unavailable");
        }
        const context = await reader.readReplyContext({
          targetStatusId: targetRepresentation.representation.mastodonStatusId,
        });
        if (context.asyncRefresh.pending) {
          await dependencies.repository.deferCandidateFreeze({
            eventId,
            instanceConnectionId: authorization.instanceConnectionId,
            failureCode:
              PUBLIC_GIVEAWAY_FREEZE_SOURCE_CODES.replyRefreshPending,
            recoveryWindowSeconds:
              dependencies.freezeRecoveryWindowSeconds ?? 86_400,
            retryAfterAt:
              context.asyncRefresh.retryAfterSeconds === null
                ? null
                : new Date(
                    now.getTime() +
                      context.asyncRefresh.retryAfterSeconds * 1_000,
                  ),
            now,
          });
          return;
        }
        if (context.saturated) {
          await dependencies.repository.failCandidateFreeze({
            eventId,
            failureCode: PUBLIC_GIVEAWAY_FREEZE_SOURCE_CODES.replySaturated,
            now,
          });
          return;
        }
        const candidateAccountIds = await upsertSourceAccounts(
          context.accounts,
          authorization.instanceConnectionId,
          now,
          dependencies.repository,
        );
        const persisted = await dependencies.repository.persistFreezePage({
          snapshotId,
          expectedCursor: snapshot.collectionCursor,
          nextCursor: "ready",
          blockedAccountIds: [],
          candidateAccountIds,
          now,
        });
        if (
          (persisted.eligibleCount ?? persisted.observationCount) >
          MAX_PUBLIC_GIVEAWAY_CANDIDATES
        ) {
          await dependencies.repository.failCandidateFreeze({
            eventId,
            failureCode: PUBLIC_GIVEAWAY_RESULT_CODES.candidateLimitExceeded,
            now,
          });
        }
        return;
      }

      const page =
        cursor.phase === "favorites"
          ? await reader.listFavoriteAccounts({
              targetStatusId:
                targetRepresentation.representation.mastodonStatusId,
              cursor: cursor.cursor,
              limit: MASTODON_DEFAULT_PAGE_LIMIT,
            })
          : reader.listBoostAccounts
            ? await reader.listBoostAccounts({
                targetStatusId:
                  targetRepresentation.representation.mastodonStatusId,
                cursor: cursor.cursor,
                limit: MASTODON_DEFAULT_PAGE_LIMIT,
              })
            : (() => {
                throw new Error("Boost account capability is unavailable");
              })();
      const candidateAccountIds = await upsertSourceAccounts(
        page.accounts,
        authorization.instanceConnectionId,
        now,
        dependencies.repository,
      );
      const persisted = await dependencies.repository.persistFreezePage({
        snapshotId,
        expectedCursor: snapshot.collectionCursor,
        nextCursor: page.nextCursor
          ? encodeCollectionCursor(cursor.phase, page.nextCursor)
          : encodeNextSelectedPhase(cursor.phase, eligibilityRules),
        blockedAccountIds: [],
        candidateAccountIds,
        now,
      });
      if (
        (persisted.eligibleCount ?? persisted.observationCount) >
        MAX_PUBLIC_GIVEAWAY_CANDIDATES
      ) {
        await dependencies.repository.failCandidateFreeze({
          eventId,
          failureCode: PUBLIC_GIVEAWAY_RESULT_CODES.candidateLimitExceeded,
          now,
        });
      }
    } catch (error) {
      const outcome = classifyInstanceError(error, {
        operation: "read",
        now,
      });
      if (outcome.classification.startsWith("recoverable")) {
        await dependencies.repository.deferCandidateFreeze({
          eventId,
          instanceConnectionId: authorization.instanceConnectionId,
          failureCode: outcome.code,
          recoveryWindowSeconds:
            dependencies.freezeRecoveryWindowSeconds ?? 86_400,
          retryAfterAt: outcome.retryAfterAt,
          now,
        });
        return;
      }
      await dependencies.repository.failCandidateFreeze({
        eventId,
        failureCode:
          outcome.code === INSTANCE_FAILURE_CODES.unknown
            ? cursor.phase === "blocks"
              ? PUBLIC_GIVEAWAY_FREEZE_SOURCE_CODES.blocks
              : PUBLIC_GIVEAWAY_FREEZE_SOURCE_CODES[cursor.phase]
            : outcome.code,
        now,
      });
    }
  };
}

async function upsertSourceAccounts(
  accounts: readonly NormalizedMastodonAccount[],
  instanceConnectionId: string,
  observedAt: Date,
  repository: PublicGiveawayResultRepository,
): Promise<string[]> {
  const identities = await Promise.all(
    accounts.map((account) =>
      repository.upsertAccountIdentity({
        instanceConnectionId,
        mastodonAccountId: account.mastodonAccountId,
        canonicalActorUri: account.canonicalActorUri,
        acct: account.acct,
        url: account.url,
        observedAt,
      }),
    ),
  );
  return identities.map((identity) => {
    if (identity.kind === "identity_conflict") {
      throw new Error("Mastodon account identity is inconsistent");
    }
    return identity.account.accountId;
  });
}

export function createFinalizePublicGiveawaySnapshotHandler(dependencies: {
  repository: PublicGiveawayResultRepository;
  randomness: PublicRandomnessBoundary;
  applicationVersion: string;
  clock?: () => Date;
}) {
  return async ({
    eventId,
    snapshotId,
  }: {
    eventId: string;
    snapshotId: string;
  }) => {
    const now = dependencies.clock?.() ?? new Date();
    const [event, storedSnapshot] = await Promise.all([
      dependencies.repository.findEvent(eventId),
      dependencies.repository.findCandidateSnapshot(eventId),
    ]);
    if (
      !event ||
      event.state !== "freezing" ||
      !storedSnapshot ||
      storedSnapshot.snapshotId !== snapshotId ||
      storedSnapshot.status !== "collecting" ||
      storedSnapshot.collectionCursor !== "ready"
    ) {
      return;
    }
    const candidateInputs =
      await dependencies.repository.listEligibleCandidateInputs(snapshotId);

    const snapshotResult = createPublicGiveawayCandidateSnapshot({
      candidateInputs,
      blockedAccountIds: [],
      applicationVersion: dependencies.applicationVersion,
      hash: sha256,
    });
    if (!snapshotResult.ok) {
      await dependencies.repository.failCandidateFreeze({
        eventId,
        failureCode: snapshotResult.code,
        now,
      });
      return;
    }
    const snapshot = snapshotResult.value;
    const displayAcctByAccountId = new Map(
      candidateInputs.map((candidate) => [
        candidate.accountId,
        candidate.displayAcct,
      ]),
    );
    await dependencies.repository.completeCandidateSnapshot({
      eventId,
      snapshotId,
      expectedCursor: "ready",
      candidates: snapshot.candidates.map((candidate) => {
        const displayAcct = displayAcctByAccountId.get(candidate.accountId);
        if (displayAcct === undefined) {
          throw new Error("Candidate display account snapshot is missing.");
        }
        return { ...candidate, displayAcct };
      }),
      snapshotDigest: snapshot.snapshotDigest,
      completedAt: now,
    });

    const decision = determinePublicGiveawayResult({
      snapshot,
      winnerCount: event.winnerCount,
      hash: sha256,
    });
    if (!decision.ok) {
      await dependencies.repository.failEvent(eventId, decision.code);
      return;
    }
    if (decision.value.status === "determined") {
      await dependencies.repository.recordWinnerResult({
        eventId,
        snapshotId,
        outcome: decision.value.outcome,
        winners: decision.value.winners.map((winner) => ({ ...winner })),
        determinedAt: now,
      });
      return;
    }

    try {
      const locked = await dependencies.randomness.lockFutureRound(now);
      await dependencies.repository.lockPublicRandomness({
        eventId,
        provider: "drand",
        round: locked.round,
        lockedAt: now,
        availableAt: locked.availableAt,
      });
    } catch {
      await dependencies.repository.failEvent(
        eventId,
        "public_randomness_failed",
      );
    }
  };
}

export function createWaitPublicRandomnessHandler(dependencies: {
  repository: PublicGiveawayResultRepository;
  randomness: PublicRandomnessBoundary;
  clock?: () => Date;
}) {
  return async ({ eventId }: { eventId: string }) => {
    const now = dependencies.clock?.() ?? new Date();
    const [event, snapshot, randomness, existingResult] = await Promise.all([
      dependencies.repository.findEvent(eventId),
      dependencies.repository.findCandidateSnapshot(eventId),
      dependencies.repository.findRandomnessRecord(eventId),
      dependencies.repository.findWinnerResult(eventId),
    ]);
    if (
      existingResult ||
      event?.state === "drawn" ||
      event?.state === "result_published"
    ) {
      return;
    }
    if (
      !event ||
      event.state !== "awaiting_randomness" ||
      !snapshot ||
      snapshot.status !== "complete" ||
      !snapshot.snapshotDigest ||
      snapshot.candidateCount === null ||
      snapshot.candidateCount === undefined ||
      !randomness?.round
    ) {
      return;
    }

    try {
      const beacon = await dependencies.randomness.get(randomness.round);
      if (beacon.round !== randomness.round) {
        throw new Error("Randomness round mismatch");
      }
      const candidates = await dependencies.repository.listCandidates(
        snapshot.snapshotId,
      );
      const decision = determinePublicGiveawayResult({
        snapshot: {
          candidates,
          candidateCount: snapshot.candidateCount,
          snapshotMaterial: "",
          snapshotDigest: snapshot.snapshotDigest,
          drawRuleVersion: snapshot.drawRuleVersion,
        },
        winnerCount: event.winnerCount,
        randomnessValue: beacon.value,
        hash: sha256,
      });
      if (!decision.ok || decision.value.status !== "determined") {
        throw new Error("Winner determination failed");
      }
      await dependencies.repository.recordWinnerResult({
        eventId,
        snapshotId: snapshot.snapshotId,
        randomnessId: randomness.randomnessId,
        randomnessRound: randomness.round,
        randomnessValue: beacon.value,
        outcome: decision.value.outcome,
        winners: decision.value.winners.map((winner) => ({ ...winner })),
        determinedAt: now,
      });
    } catch {
      await dependencies.repository.failEvent(
        eventId,
        "public_randomness_failed",
      );
    }
  };
}

export function createPublishResultNotificationHandler(dependencies: {
  repository: PublicGiveawayResultRepository;
  botPublication?: Pick<BotPublicationService, "execute">;
  publish?: (
    request: MastodonPublicationRequest,
  ) => Promise<MastodonPublicationResult>;
  publicWebOrigin: string;
  locale: Locale;
}) {
  return async ({ eventId }: { eventId: string }) => {
    const [event, result] = await Promise.all([
      dependencies.repository.findEvent(eventId),
      dependencies.repository.findWinnerResult(eventId),
    ]);
    if (!event || !result || event.state === "failed") {
      return;
    }
    if (event.state === "result_published") {
      return;
    }
    const [targetPost, eventPublication, winners, organizer] =
      await Promise.all([
        dependencies.repository.findTargetPost(event.targetPostId),
        event.latestEventPublicationId
          ? dependencies.repository.findPublication(
              event.latestEventPublicationId,
            )
          : Promise.resolve(null),
        dependencies.repository.listWinners(result.resultId),
        dependencies.repository.findAccount(event.organizerAccountId),
      ]);
    if (
      (targetPost?.visibility !== "public" &&
        targetPost?.visibility !== "unlisted") ||
      !eventPublication?.mastodonStatusId ||
      !organizer?.acct
    ) {
      await dependencies.repository.failEvent(
        eventId,
        "result_publication_context_missing",
      );
      return;
    }

    const winnerAccounts = await Promise.all(
      winners.map((winner) =>
        dependencies.repository.findAccount(winner.accountId),
      ),
    );
    const organizerMention = `@${organizer.acct.replace(/^@+/, "")}`;
    const winnerMentions = winnerAccounts
      .flatMap((account) =>
        account?.acct ? [`@${account.acct.replace(/^@+/, "")}`] : [],
      )
      .join(" ");
    const detailsUrl = createPublicUrl(dependencies.publicWebOrigin, [
      dependencies.locale,
      "giveaways",
      event.publicId ?? eventId,
    ]);
    const messageKey =
      result.outcome === "no_winner"
        ? "resultNoWinner"
        : result.outcome === "everyone_wins"
          ? "resultEveryoneWins"
          : "resultSelectedWinners";
    const message = formatPublicGiveawayWorkerMessage(
      dependencies.locale,
      messageKey,
      {
        mentions: organizerMention,
        winnerMentions,
        organizerMention,
        detailsUrl,
      },
    );
    const request = buildResultPublicationRequest({
      eventId,
      eventNotificationStatusId: eventPublication.mastodonStatusId,
      targetVisibility: targetPost.visibility,
      message,
    });
    const publication = await dependencies.repository.createPublication({
      eventId,
      kind: "result_notification",
      visibility: targetPost.visibility,
      replyToStatusId: eventPublication.mastodonStatusId,
      messageKey: `PublicGiveaway.${messageKey}`,
      idempotencyKey: request.idempotencyKey,
    });
    if (publication.state === "published") {
      requireCanonicalPublishedStatusUrl(publication.mastodonStatusUrl);
      await dependencies.repository.markResultPublication(
        eventId,
        publication.publicationId,
      );
      return;
    }
    if (publication.state === "permanent_failed") {
      await dependencies.repository.markResultPublicationFailed(
        eventId,
        publication.publicationId,
      );
      return;
    }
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
        const mastodonStatusUrl = requireCanonicalPublishedStatusUrl(
          published.url,
        );
        await dependencies.repository.markPublicationPublished({
          publicationId: publication.publicationId,
          mastodonStatusId: published.statusId,
          mastodonStatusUrl,
        });
        outcome = "published";
      } catch (error) {
        await dependencies.repository.markPublicationFailed({
          publicationId: publication.publicationId,
          errorCode: "mastodon_publication_failed",
        });
        await dependencies.repository.failEvent(
          eventId,
          "result_notification_publication_failed",
        );
        throw error;
      }
    }
    if (outcome === "published") {
      if (dependencies.botPublication) {
        const accepted = await dependencies.repository.findPublication(
          publication.publicationId,
        );
        requireCanonicalPublishedStatusUrl(accepted?.mastodonStatusUrl);
      }
      await dependencies.repository.markResultPublication(
        eventId,
        publication.publicationId,
      );
    } else if (outcome === "permanent_failed") {
      await dependencies.repository.markResultPublicationFailed(
        eventId,
        publication.publicationId,
      );
    }
  };
}

function requireCanonicalPublishedStatusUrl(value: string | null | undefined) {
  if (!value) {
    throw new Error("Published Mastodon status URL is missing.");
  }
  const url = new URL(value);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Published Mastodon status URL must use HTTP or HTTPS.");
  }
  return url.toString();
}

type InteractionCollectionPhase = "favorites" | "boosts" | "replies";
type CollectionPhase = "blocks" | InteractionCollectionPhase;

const COLLECTION_PHASES: readonly {
  readonly phase: InteractionCollectionPhase;
  readonly rule: EligibilityRule;
}[] = [
  { phase: "favorites", rule: "favorite" },
  { phase: "boosts", rule: "boost" },
  { phase: "replies", rule: "reply" },
];

function encodeCollectionCursor(
  phase: CollectionPhase,
  cursor: string | null,
): string {
  return `${phase}:${cursor ?? ""}`;
}

function parseCollectionCursor(value: string): {
  phase: CollectionPhase;
  cursor: string | null;
} {
  for (const phase of ["blocks", "favorites", "boosts", "replies"] as const) {
    const prefix = `${phase}:`;
    if (value.startsWith(prefix)) {
      return { phase, cursor: value.slice(prefix.length) || null };
    }
  }
  throw new Error("Invalid freeze cursor");
}

function phaseIsSelected(
  phase: CollectionPhase,
  eligibilityRules: readonly EligibilityRule[],
): boolean {
  const entry = COLLECTION_PHASES.find(
    (candidate) => candidate.phase === phase,
  );
  return entry !== undefined && eligibilityRules.includes(entry.rule);
}

function normalizeEventEligibilityRules(
  rules: readonly string[] | undefined,
): readonly EligibilityRule[] {
  if (rules === undefined) return ["favorite"];
  const selected = new Set(rules);
  const normalized = ELIGIBILITY_RULES.filter((rule) => selected.has(rule));
  if (normalized.length !== selected.size || normalized.length === 0) {
    throw new Error("Event eligibility rules are invalid");
  }
  return normalized;
}

function encodeNextSelectedPhase(
  currentPhase: InteractionCollectionPhase | null,
  eligibilityRules: readonly EligibilityRule[],
): string {
  const currentIndex =
    currentPhase === null
      ? -1
      : COLLECTION_PHASES.findIndex(
          (candidate) => candidate.phase === currentPhase,
        );
  const next = COLLECTION_PHASES.slice(currentIndex + 1).find((candidate) =>
    eligibilityRules.includes(candidate.rule),
  );
  return next ? encodeCollectionCursor(next.phase, null) : "ready";
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function createPublicUrl(origin: string, segments: readonly string[]): string {
  const url = new URL(origin);
  url.pathname = segments.map(encodeURIComponent).join("/");
  return url.toString();
}
