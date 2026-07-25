import { and, asc, eq, inArray } from "drizzle-orm";
import type { PublicGiveawayDatabase } from "./public-giveaway-repositories.js";
import {
  type PersistedEligibilityRuleSet,
  parsePersistedEligibilityRuleSet,
} from "./public-giveaway-security.js";
import * as schema from "./schema.js";

export interface PublicGiveawayTimelineCandidate {
  position: number;
  acct: string;
}

export interface PublicGiveawayTimelineWinner {
  position: number;
  acct: string;
}

export interface PublicGiveawayTimelineRandomness {
  round: string;
  value: string;
}

export interface PublicGiveawayEventStartTimelineEntry {
  kind: "event-start";
  occurredAt: Date;
  title: string | null;
  targetAuthorAcct: string;
  targetPostUrl: string;
  targetPostContentHtml: string;
  deadlineAt: Date;
  displayTimezone: string;
  winnerCount: number;
  eligibilityRules: PersistedEligibilityRuleSet;
  visibility: "public" | "unlisted";
}

export interface PublicGiveawayEventUpdateTimelineEntry {
  kind: "event-update";
  occurredAt: Date;
  actorAcct: string;
  changes: Readonly<
    Record<string, { previousValue: string | null; value: string | null }>
  >;
}

export interface PublicGiveawayOngoingTimelineEntry {
  kind: "ongoing";
  occurredAt: Date;
}

export interface PublicGiveawayDrawingTimelineEntry {
  kind: "drawing";
  occurredAt: Date;
  collectionStartedAt: Date;
}

export interface PublicGiveawayDrawingDelayedTimelineEntry {
  kind: "drawing-delayed";
  occurredAt: Date;
  collectionStartedAt: Date;
  freezeBlockedAt: Date;
  freezeRecoveryExpiresAt: Date;
}

export interface PublicGiveawayFrozenTimelineEntry {
  kind: "frozen";
  occurredAt: Date;
  collectionStartedAt: Date;
  collectionCompletedAt: Date;
  candidateCount: number;
  snapshotDigest: string;
  candidates: readonly PublicGiveawayTimelineCandidate[];
}

export interface PublicGiveawayResultTimelineEntry {
  kind: "result";
  occurredAt: Date;
  outcome: "no_winner" | "everyone_wins" | "selected_winners";
  winners: readonly PublicGiveawayTimelineWinner[];
  drawRuleVersion: string;
  randomness: PublicGiveawayTimelineRandomness | null;
}

export interface PublicGiveawayPublishedTimelineEntry {
  kind: "published";
  occurredAt: Date;
  resultTootUrl: string;
}

export interface PublicGiveawayPublicationFailedTimelineEntry {
  kind: "publication-failed";
  occurredAt: Date;
}

export interface PublicGiveawayFailedTimelineEntry {
  kind: "failed";
  occurredAt: Date;
  reason: "event_processing_failed" | "freeze_instance_unavailable";
}

export interface PublicGiveawayCanceledTimelineEntry {
  kind: "canceled";
  occurredAt: Date;
}

export type PublicGiveawayTimelineEntry =
  | PublicGiveawayEventStartTimelineEntry
  | PublicGiveawayEventUpdateTimelineEntry
  | PublicGiveawayOngoingTimelineEntry
  | PublicGiveawayDrawingTimelineEntry
  | PublicGiveawayDrawingDelayedTimelineEntry
  | PublicGiveawayFrozenTimelineEntry
  | PublicGiveawayResultTimelineEntry
  | PublicGiveawayPublishedTimelineEntry
  | PublicGiveawayPublicationFailedTimelineEntry
  | PublicGiveawayFailedTimelineEntry
  | PublicGiveawayCanceledTimelineEntry;

export interface PublicGiveawayTimeline {
  publicId: string;
  title: string | null;
  targetPostUrl: string;
  eligibilityRules: PersistedEligibilityRuleSet;
  entries: readonly PublicGiveawayTimelineEntry[];
}

export interface GlobalAccountIdentityProjection {
  accountId: string;
  canonicalActorUri: string | null;
  fallbackIdentityKey: string;
  acct: string;
  url: string | null;
  representations: readonly {
    instanceConnectionId: string;
    mastodonAccountId: string;
  }[];
}

export interface GlobalTargetPostIdentityProjection {
  targetPostId: string;
  canonicalStatusUri: string | null;
  fallbackIdentityKey: string;
  url: string;
  authorAccountId: string;
  representations: readonly {
    instanceConnectionId: string;
    mastodonStatusId: string;
  }[];
}

export async function loadGlobalAccountIdentity(
  database: PublicGiveawayDatabase,
  accountId: string,
): Promise<GlobalAccountIdentityProjection | null> {
  const [account] = await database
    .select({
      accountId: schema.accounts.accountId,
      canonicalActorUri: schema.accounts.canonicalActorUri,
      fallbackIdentityKey: schema.accounts.fallbackIdentityKey,
      acct: schema.accounts.acct,
      url: schema.accounts.url,
    })
    .from(schema.accounts)
    .where(eq(schema.accounts.accountId, accountId))
    .limit(1);
  if (!account) {
    return null;
  }
  const representations = await database
    .select({
      instanceConnectionId: schema.accountRepresentations.instanceConnectionId,
      mastodonAccountId: schema.accountRepresentations.mastodonAccountId,
    })
    .from(schema.accountRepresentations)
    .where(eq(schema.accountRepresentations.accountId, accountId))
    .orderBy(asc(schema.accountRepresentations.instanceConnectionId));
  return { ...account, representations };
}

export async function loadGlobalTargetPostIdentity(
  database: PublicGiveawayDatabase,
  targetPostId: string,
): Promise<GlobalTargetPostIdentityProjection | null> {
  const [targetPost] = await database
    .select({
      targetPostId: schema.targetPosts.targetPostId,
      canonicalStatusUri: schema.targetPosts.canonicalStatusUri,
      fallbackIdentityKey: schema.targetPosts.fallbackIdentityKey,
      url: schema.targetPosts.url,
      authorAccountId: schema.targetPosts.authorAccountId,
    })
    .from(schema.targetPosts)
    .where(eq(schema.targetPosts.targetPostId, targetPostId))
    .limit(1);
  if (!targetPost) {
    return null;
  }
  const representations = await database
    .select({
      instanceConnectionId:
        schema.targetPostRepresentations.instanceConnectionId,
      mastodonStatusId: schema.targetPostRepresentations.mastodonStatusId,
    })
    .from(schema.targetPostRepresentations)
    .where(eq(schema.targetPostRepresentations.targetPostId, targetPostId))
    .orderBy(asc(schema.targetPostRepresentations.instanceConnectionId));
  return { ...targetPost, representations };
}

type PublicGiveawayState =
  | "active"
  | "freezing"
  | "freeze_delayed"
  | "awaiting_randomness"
  | "drawn"
  | "result_published"
  | "failed";

export interface PublicGiveawayTimelineProjectionInput {
  event: {
    publicId: string;
    title: string | null;
    targetAuthorAcct: string;
    targetPostUrl: string;
    targetPostContentHtml: string;
    deadlineAt: Date;
    displayTimezone: string;
    winnerCount: number;
    eligibilityRules: PersistedEligibilityRuleSet;
    visibility: "public" | "unlisted";
    state: PublicGiveawayState;
    failureCode?: string | null;
    freezeStartedAt?: Date | null;
    freezeBlockedAt?: Date | null;
    freezeRecoveryExpiresAt?: Date | null;
    freezeCompletedAt?: Date | null;
    createdAt: Date;
    updatedAt: Date;
  };
  snapshot: {
    snapshotId: string;
    status: "collecting" | "complete" | "failed";
    collectionStartedAt: Date;
    collectionCompletedAt: Date | null;
    candidateCount: number | null;
    snapshotDigest: string | null;
    drawRuleVersion: string;
  } | null;
  candidates: readonly {
    accountId: string;
    canonicalPosition: number;
    displayAcct: string;
  }[];
  result: {
    resultId: string;
    snapshotId: string;
    outcome: "no_winner" | "everyone_wins" | "selected_winners";
    determinedAt: Date;
  } | null;
  winners: readonly {
    accountId: string;
    winnerPosition: number;
  }[];
  randomness: {
    required: boolean;
    round: string | null;
    value: string | null;
  } | null;
  eventPublication: PublicGiveawayTimelinePublication | null;
  resultPublication: {
    kind:
      | "creation_link"
      | "event_notification"
      | "result_notification"
      | "unsupported_feedback"
      | "failure_feedback"
      | "authorization_renewal";
    state:
      | "pending"
      | "attempting"
      | "ambiguous"
      | "deferred"
      | "published"
      | "permanent_failed";
    mastodonStatusUrl: string | null;
    updatedAt: Date;
  } | null;
}

type PublicGiveawayTimelinePublication =
  PublicGiveawayTimelineProjectionInput["resultPublication"];

export function projectPublicGiveawayTimeline(
  input: PublicGiveawayTimelineProjectionInput,
): PublicGiveawayTimeline {
  const entries: PublicGiveawayTimelineEntry[] = [
    {
      kind: "event-start",
      occurredAt: input.event.createdAt,
      title: input.event.title,
      targetAuthorAcct: input.event.targetAuthorAcct,
      targetPostUrl: input.event.targetPostUrl,
      targetPostContentHtml: input.event.targetPostContentHtml,
      deadlineAt: input.event.deadlineAt,
      displayTimezone: input.event.displayTimezone,
      winnerCount: input.event.winnerCount,
      eligibilityRules: input.event.eligibilityRules,
      visibility: input.event.visibility,
    },
  ];

  if (input.event.state === "active") {
    entries.push({ kind: "ongoing", occurredAt: input.event.createdAt });
    appendPublicationFailure(input, entries);
    return timeline(input.event, entries);
  }

  if (
    input.event.freezeBlockedAt &&
    input.event.freezeRecoveryExpiresAt &&
    input.snapshot?.status !== "complete"
  ) {
    entries.push({
      kind: "drawing-delayed",
      occurredAt: input.event.freezeBlockedAt,
      collectionStartedAt:
        input.event.freezeStartedAt ??
        input.snapshot?.collectionStartedAt ??
        input.event.updatedAt,
      freezeBlockedAt: input.event.freezeBlockedAt,
      freezeRecoveryExpiresAt: input.event.freezeRecoveryExpiresAt,
    });
    if (input.event.state === "failed") {
      entries.push({
        kind: "failed",
        occurredAt: input.event.updatedAt,
        reason:
          input.event.failureCode === "freeze_instance_unavailable"
            ? "freeze_instance_unavailable"
            : "event_processing_failed",
      });
    }
    appendPublicationFailure(input, entries);
    return timeline(input.event, entries);
  }

  if (
    input.event.state === "freezing" ||
    input.event.state === "freeze_delayed" ||
    (input.event.state === "awaiting_randomness" &&
      input.snapshot?.status !== "complete")
  ) {
    const collectionStartedAt =
      input.snapshot?.collectionStartedAt ?? input.event.updatedAt;
    entries.push({
      kind: "drawing",
      occurredAt: collectionStartedAt,
      collectionStartedAt,
    });
    appendPublicationFailure(input, entries);
    return timeline(input.event, entries);
  }

  const frozen = projectFrozenEntry(input);
  const result = frozen ? projectResultEntry(input) : null;
  const published = result ? projectPublishedEntry(input) : null;

  if (input.event.state === "failed") {
    if (frozen) {
      entries.push(frozen);
    }
    if (result) {
      entries.push(result);
    }
    if (published) {
      entries.push(published);
    }
    entries.push({
      kind: "failed",
      occurredAt: input.event.updatedAt,
      reason: "event_processing_failed",
    });
    appendPublicationFailure(input, entries);
    return timeline(input.event, entries);
  }

  if (!frozen) {
    const collectionStartedAt =
      input.snapshot?.collectionStartedAt ?? input.event.updatedAt;
    entries.push({
      kind: "drawing",
      occurredAt: collectionStartedAt,
      collectionStartedAt,
    });
  } else {
    entries.push(frozen);
    if (result) {
      entries.push(result);
    }
    if (published) {
      entries.push(published);
    }
  }

  appendPublicationFailure(input, entries);
  return timeline(input.event, entries);
}

export async function loadPublicGiveawayTimeline(
  database: PublicGiveawayDatabase,
  publicId: string,
): Promise<PublicGiveawayTimeline | null> {
  const event = await loadEvent(database, publicId);
  if (
    !event ||
    (event.visibility !== "public" && event.visibility !== "unlisted")
  ) {
    return null;
  }

  const snapshot = await loadSnapshot(database, event.eventId);
  const canExposeCompletedRecords =
    event.state === "awaiting_randomness" ||
    event.state === "drawn" ||
    event.state === "result_published" ||
    event.state === "failed";
  const candidates =
    canExposeCompletedRecords && snapshot?.status === "complete"
      ? await loadCandidates(database, snapshot.snapshotId)
      : [];
  const result = canExposeCompletedRecords
    ? await loadResult(database, event.eventId)
    : null;
  const winners = result ? await loadWinners(database, result.resultId) : [];
  const randomness = result
    ? await loadRandomness(database, event.eventId)
    : null;
  const [eventPublication, resultPublication] = await Promise.all([
    event.latestEventPublicationId
      ? loadEventPublication(
          database,
          event.eventId,
          event.latestEventPublicationId,
        )
      : null,
    event.resultPublicationId
      ? loadEventPublication(database, event.eventId, event.resultPublicationId)
      : null,
  ]);

  return projectPublicGiveawayTimeline({
    event: {
      publicId: event.publicId,
      title: event.title,
      targetAuthorAcct: event.targetAuthorAcct,
      targetPostUrl: event.targetPostUrl,
      targetPostContentHtml: event.targetPostContentHtml,
      deadlineAt: event.deadlineAt,
      displayTimezone: event.displayTimezone,
      winnerCount: event.winnerCount,
      eligibilityRules: parsePersistedEligibilityRuleSet(
        event.eligibilityRules,
      ),
      visibility: event.visibility,
      state: event.state,
      failureCode: event.failureCode,
      freezeStartedAt: event.freezeStartedAt,
      freezeBlockedAt: event.freezeBlockedAt,
      freezeRecoveryExpiresAt: event.freezeRecoveryExpiresAt,
      freezeCompletedAt: event.freezeCompletedAt,
      createdAt: event.createdAt,
      updatedAt: event.updatedAt,
    },
    snapshot,
    candidates,
    result,
    winners,
    randomness,
    eventPublication,
    resultPublication,
  });
}

function timeline(
  event: PublicGiveawayTimelineProjectionInput["event"],
  entries: readonly PublicGiveawayTimelineEntry[],
): PublicGiveawayTimeline {
  return {
    publicId: event.publicId,
    title: event.title,
    targetPostUrl: event.targetPostUrl,
    eligibilityRules: event.eligibilityRules,
    entries,
  };
}

function projectFrozenEntry(
  input: PublicGiveawayTimelineProjectionInput,
): PublicGiveawayFrozenTimelineEntry | null {
  const snapshot = input.snapshot;
  if (
    !snapshot ||
    snapshot.status !== "complete" ||
    !snapshot.collectionCompletedAt ||
    snapshot.candidateCount === null ||
    snapshot.snapshotDigest === null
  ) {
    return null;
  }

  return {
    kind: "frozen",
    occurredAt: snapshot.collectionCompletedAt,
    collectionStartedAt: snapshot.collectionStartedAt,
    collectionCompletedAt: snapshot.collectionCompletedAt,
    candidateCount: snapshot.candidateCount,
    snapshotDigest: snapshot.snapshotDigest,
    candidates: [...input.candidates]
      .sort((left, right) => left.canonicalPosition - right.canonicalPosition)
      .map((candidate) => ({
        position: candidate.canonicalPosition,
        acct: candidate.displayAcct,
      })),
  };
}

function projectResultEntry(
  input: PublicGiveawayTimelineProjectionInput,
): PublicGiveawayResultTimelineEntry | null {
  const { result, snapshot } = input;
  if (!result || !snapshot || result.snapshotId !== snapshot.snapshotId) {
    return null;
  }

  const candidateAccts = new Map(
    input.candidates.map((candidate) => [
      candidate.accountId,
      candidate.displayAcct,
    ]),
  );
  const winners = [...input.winners]
    .sort((left, right) => left.winnerPosition - right.winnerPosition)
    .map((winner) => {
      const acct = candidateAccts.get(winner.accountId);
      if (!acct) {
        throw new Error(
          "Winner is not present in the frozen candidate snapshot.",
        );
      }
      return { position: winner.winnerPosition, acct };
    });

  return {
    kind: "result",
    occurredAt: result.determinedAt,
    outcome: result.outcome,
    winners,
    drawRuleVersion: snapshot.drawRuleVersion,
    randomness: projectRandomness(input.randomness),
  };
}

function projectRandomness(
  randomness: PublicGiveawayTimelineProjectionInput["randomness"],
): PublicGiveawayTimelineRandomness | null {
  if (!randomness?.required) {
    return null;
  }
  if (!randomness.round || !randomness.value) {
    throw new Error("Required public randomness is incomplete.");
  }
  return { round: randomness.round, value: randomness.value };
}

function projectPublishedEntry(
  input: PublicGiveawayTimelineProjectionInput,
): PublicGiveawayPublishedTimelineEntry | null {
  const publication = input.resultPublication;
  if (
    !publication ||
    publication.kind !== "result_notification" ||
    publication.state !== "published" ||
    !publication.mastodonStatusUrl
  ) {
    return null;
  }
  return {
    kind: "published",
    occurredAt: publication.updatedAt,
    resultTootUrl: publication.mastodonStatusUrl,
  };
}

function appendPublicationFailure(
  input: PublicGiveawayTimelineProjectionInput,
  entries: PublicGiveawayTimelineEntry[],
): void {
  const permanentlyFailed = [input.eventPublication, input.resultPublication]
    .filter(
      (
        publication,
      ): publication is NonNullable<PublicGiveawayTimelinePublication> =>
        publication?.state === "permanent_failed",
    )
    .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime())
    .at(0);
  if (!permanentlyFailed) return;
  entries.push({
    kind: "publication-failed",
    occurredAt: permanentlyFailed.updatedAt,
  });
}

async function loadEvent(database: PublicGiveawayDatabase, publicId: string) {
  const [event] = await database
    .select({
      eventId: schema.publicGiveaways.eventId,
      publicId: schema.publicGiveaways.publicId,
      title: schema.publicGiveaways.title,
      deadlineAt: schema.publicGiveaways.deadlineAt,
      displayTimezone: schema.publicGiveaways.displayTimezone,
      winnerCount: schema.publicGiveaways.winnerCount,
      eligibilityRules: schema.publicGiveaways.eligibilityRules,
      state: schema.publicGiveaways.state,
      failureCode: schema.publicGiveaways.failureCode,
      freezeStartedAt: schema.publicGiveaways.freezeStartedAt,
      freezeBlockedAt: schema.publicGiveaways.freezeBlockedAt,
      freezeRecoveryExpiresAt: schema.publicGiveaways.freezeRecoveryExpiresAt,
      freezeCompletedAt: schema.publicGiveaways.freezeCompletedAt,
      latestEventPublicationId: schema.publicGiveaways.latestEventPublicationId,
      resultPublicationId: schema.publicGiveaways.resultPublicationId,
      createdAt: schema.publicGiveaways.createdAt,
      updatedAt: schema.publicGiveaways.updatedAt,
      targetAuthorAcct: schema.accounts.acct,
      targetPostUrl: schema.targetPosts.url,
      targetPostContentHtml: schema.targetPosts.contentSnapshot,
      visibility: schema.targetPosts.visibility,
    })
    .from(schema.publicGiveaways)
    .innerJoin(
      schema.targetPosts,
      eq(schema.publicGiveaways.targetPostId, schema.targetPosts.targetPostId),
    )
    .innerJoin(
      schema.accounts,
      eq(schema.targetPosts.authorAccountId, schema.accounts.accountId),
    )
    .where(
      and(
        eq(schema.publicGiveaways.publicId, publicId),
        inArray(schema.targetPosts.visibility, ["public", "unlisted"]),
      ),
    )
    .limit(1);
  return event ?? null;
}

async function loadSnapshot(database: PublicGiveawayDatabase, eventId: string) {
  const [snapshot] = await database
    .select({
      snapshotId: schema.candidateSnapshots.snapshotId,
      status: schema.candidateSnapshots.status,
      collectionStartedAt: schema.candidateSnapshots.collectionStartedAt,
      collectionCompletedAt: schema.candidateSnapshots.collectionCompletedAt,
      candidateCount: schema.candidateSnapshots.candidateCount,
      snapshotDigest: schema.candidateSnapshots.snapshotDigest,
      drawRuleVersion: schema.candidateSnapshots.drawRuleVersion,
    })
    .from(schema.candidateSnapshots)
    .where(eq(schema.candidateSnapshots.eventId, eventId))
    .limit(1);
  return snapshot ?? null;
}

function loadCandidates(database: PublicGiveawayDatabase, snapshotId: string) {
  return database
    .select({
      accountId: schema.candidates.accountId,
      canonicalPosition: schema.candidates.canonicalPosition,
      displayAcct: schema.candidates.displayAcct,
    })
    .from(schema.candidates)
    .where(eq(schema.candidates.snapshotId, snapshotId))
    .orderBy(asc(schema.candidates.canonicalPosition));
}

async function loadResult(database: PublicGiveawayDatabase, eventId: string) {
  const [result] = await database
    .select({
      resultId: schema.winnerResults.resultId,
      snapshotId: schema.winnerResults.snapshotId,
      outcome: schema.winnerResults.outcome,
      determinedAt: schema.winnerResults.determinedAt,
    })
    .from(schema.winnerResults)
    .where(eq(schema.winnerResults.eventId, eventId))
    .limit(1);
  return result ?? null;
}

function loadWinners(database: PublicGiveawayDatabase, resultId: string) {
  return database
    .select({
      accountId: schema.winners.accountId,
      winnerPosition: schema.winners.winnerPosition,
    })
    .from(schema.winners)
    .where(eq(schema.winners.resultId, resultId))
    .orderBy(asc(schema.winners.winnerPosition));
}

async function loadRandomness(
  database: PublicGiveawayDatabase,
  eventId: string,
) {
  const [randomness] = await database
    .select({
      required: schema.randomnessRecords.required,
      round: schema.randomnessRecords.round,
      value: schema.randomnessRecords.value,
    })
    .from(schema.randomnessRecords)
    .where(eq(schema.randomnessRecords.eventId, eventId))
    .limit(1);
  return randomness ?? null;
}

async function loadEventPublication(
  database: PublicGiveawayDatabase,
  eventId: string,
  publicationId: string,
) {
  const [publication] = await database
    .select({
      kind: schema.botPublications.kind,
      state: schema.botPublications.state,
      mastodonStatusUrl: schema.botPublications.mastodonStatusUrl,
      updatedAt: schema.botPublications.updatedAt,
    })
    .from(schema.botPublications)
    .where(
      and(
        eq(schema.botPublications.publicationId, publicationId),
        eq(schema.botPublications.eventId, eventId),
      ),
    )
    .limit(1);
  return publication ?? null;
}
