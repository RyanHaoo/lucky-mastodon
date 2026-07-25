export const PUBLIC_GIVEAWAY_STATES = [
  "active",
  "freezing",
  "freeze_delayed",
  "awaiting_randomness",
  "drawn",
  "result_published",
  "failed",
] as const;

export const MASTODON_INSTANCE_RESULT_CODES = {
  appRegistrationFailed: "instance_app_registration_failed",
  identityMismatch: "instance_identity_mismatch",
  crossOriginRedirect: "instance_cross_origin_redirect",
  destinationUnsafe: "instance_destination_unsafe",
  denied: "instance_denied",
  metadataIncompatible: "instance_oauth_metadata_incompatible",
  networkError: "instance_network_error",
  notFound: "instance_not_found",
  oauthExchangeFailed: "instance_oauth_exchange_failed",
  oauthScopeInsufficient: "instance_oauth_scope_insufficient",
  originBlocked: "instance_origin_blocked",
  originInvalid: "instance_origin_invalid",
  pkceUnsupported: "instance_pkce_unsupported",
  rateLimited: "instance_rate_limited",
  responseInvalid: "instance_response_invalid",
  responseTooLarge: "instance_response_too_large",
  revocationUnconfirmed: "instance_revocation_unconfirmed",
  scopeUnsupported: "instance_scope_unsupported",
  serverError: "instance_server_error",
  targetMismatch: "instance_target_mismatch",
  targetUnavailable: "instance_target_unavailable",
  targetUnsupported: "instance_target_unsupported",
  timeout: "instance_timeout",
} as const;

export const BOT_PUBLICATION_STATES = [
  "pending",
  "attempting",
  "ambiguous",
  "deferred",
  "published",
  "permanent_failed",
] as const;

export type BotPublicationState = (typeof BOT_PUBLICATION_STATES)[number];

export function transitionBotPublicationState(
  current: BotPublicationState,
  next: BotPublicationState,
):
  | { readonly ok: true; readonly state: BotPublicationState }
  | {
      readonly ok: false;
      readonly code: "invalid_publication_state_transition";
    } {
  if (current === next) return { ok: true, state: current };
  const allowed: Readonly<
    Record<BotPublicationState, readonly BotPublicationState[]>
  > = {
    pending: ["attempting", "permanent_failed"],
    attempting: ["published", "ambiguous", "deferred", "permanent_failed"],
    ambiguous: ["published", "attempting", "deferred", "permanent_failed"],
    deferred: ["attempting", "permanent_failed"],
    published: [],
    permanent_failed: [],
  };
  return allowed[current].includes(next)
    ? { ok: true, state: next }
    : { ok: false, code: "invalid_publication_state_transition" };
}

export function createBotPublicationFingerprintMaterial(input: {
  readonly kind: string;
  readonly replyToStatusId: string;
  readonly visibility: string;
  readonly normalizedContent: string;
  readonly linkIdentity?: string | null;
}): string {
  return JSON.stringify([
    input.kind,
    input.replyToStatusId,
    input.visibility,
    input.normalizedContent.replace(/\r\n?/g, "\n").trim(),
    input.linkIdentity ?? null,
  ]);
}

export type MastodonInstanceResultCode =
  (typeof MASTODON_INSTANCE_RESULT_CODES)[keyof typeof MASTODON_INSTANCE_RESULT_CODES];

const mastodonInstanceResultCodes = new Set<unknown>(
  Object.values(MASTODON_INSTANCE_RESULT_CODES),
);

export function isMastodonInstanceResultCode(
  value: unknown,
): value is MastodonInstanceResultCode {
  return mastodonInstanceResultCodes.has(value);
}

const retryableMastodonInstanceResultCodes =
  new Set<MastodonInstanceResultCode>([
    MASTODON_INSTANCE_RESULT_CODES.networkError,
    MASTODON_INSTANCE_RESULT_CODES.rateLimited,
    MASTODON_INSTANCE_RESULT_CODES.serverError,
    MASTODON_INSTANCE_RESULT_CODES.timeout,
  ]);

export function isRetryableMastodonInstanceResultCode(
  code: MastodonInstanceResultCode,
): boolean {
  return retryableMastodonInstanceResultCodes.has(code);
}

export type PublicGiveawayState = (typeof PUBLIC_GIVEAWAY_STATES)[number];

export const ELIGIBILITY_RULES = ["favorite", "boost", "reply"] as const;

export type EligibilityRule = (typeof ELIGIBILITY_RULES)[number];
export type EligibilityRuleSet = readonly [
  EligibilityRule,
  ...EligibilityRule[],
];

export const CANDIDATE_POLICY_VERSIONS = [
  "legacy_favorite_v1",
  "engagement_or_v1",
] as const;

export type CandidatePolicyVersion = (typeof CANDIDATE_POLICY_VERSIONS)[number];

const eligibilityRuleOrder = new Map<EligibilityRule, number>(
  ELIGIBILITY_RULES.map((rule, index) => [rule, index]),
);
const eligibilityRuleValues = new Set<unknown>(ELIGIBILITY_RULES);

export function isEligibilityRule(value: unknown): value is EligibilityRule {
  return eligibilityRuleValues.has(value);
}

export function parseEligibilityRuleSet(input: unknown): EligibilityRuleSet {
  if (!Array.isArray(input) || input.length < 1 || input.length > 3) {
    throw new TypeError(
      "Eligibility rule set must contain one to three known rules.",
    );
  }

  const seen = new Set<EligibilityRule>();
  for (const value of input) {
    if (!isEligibilityRule(value) || seen.has(value)) {
      throw new TypeError(
        "Eligibility rule set must contain unique known rules.",
      );
    }
    seen.add(value);
  }

  const rules = [...seen].sort(
    (left, right) =>
      (eligibilityRuleOrder.get(left) ?? Number.MAX_SAFE_INTEGER) -
      (eligibilityRuleOrder.get(right) ?? Number.MAX_SAFE_INTEGER),
  );
  const first = rules[0];
  if (!first) {
    throw new TypeError("Eligibility rule set must not be empty.");
  }
  return Object.freeze([first, ...rules.slice(1)]) as EligibilityRuleSet;
}

export function matchesEligibilityRuleSet(
  selectedRules: EligibilityRuleSet,
  satisfiedRules: readonly EligibilityRule[],
): boolean {
  const selected = new Set<EligibilityRule>(selectedRules);
  return satisfiedRules.some((rule) => selected.has(rule));
}

export const PUBLIC_GIVEAWAY_RESULT_CODES = {
  candidateLimitExceeded: "candidate_limit_exceeded",
  deadlineTooSoon: "deadline_too_soon",
  failureCodeNotAllowed: "failure_code_not_allowed",
  failureCodeRequired: "failure_code_required",
  invalidDeadline: "invalid_deadline",
  invalidSelectionInput: "invalid_selection_input",
  invalidStateTransition: "invalid_state_transition",
  freezeUnavailable: "freeze_instance_unavailable",
  resultAlreadyDetermined: "result_already_determined",
  winnerCountOutOfRange: "winner_count_out_of_range",
} as const;

export type PublicGiveawayResultCode =
  (typeof PUBLIC_GIVEAWAY_RESULT_CODES)[keyof typeof PUBLIC_GIVEAWAY_RESULT_CODES];

export type PublicGiveawayDomainResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: PublicGiveawayResultCode };

export type PublicGiveawayValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: PublicGiveawayResultCode };

export type PublicGiveawayFailureCode = string;

export interface PublicGiveaway {
  readonly eventId: string;
  readonly publicId: string;
  readonly targetPostId: string;
  readonly organizerAccountId: string;
  readonly title?: string;
  readonly deadlineAt: Date;
  readonly displayTimezone: string;
  readonly winnerCount: number;
  readonly eligibilityRules: EligibilityRuleSet;
  readonly candidatePolicyVersion: CandidatePolicyVersion;
  readonly boundBotAccountId?: string;
  readonly state: PublicGiveawayState;
  readonly failureCode?: PublicGiveawayFailureCode;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly latestEventNotificationId?: string;
  readonly resultNotificationId?: string;
}

export interface CandidateSnapshot {
  readonly snapshotId: string;
  readonly eventId: string;
  readonly collectionStartedAt: Date;
  readonly collectionCompletedAt?: Date;
  readonly candidateCount: number;
  readonly snapshotDigest?: string;
  readonly drawRuleVersion: string;
  readonly status: "complete" | "failed";
  readonly failureCode?: PublicGiveawayFailureCode;
}

export interface CandidateInput {
  readonly accountId: string;
  readonly canonicalMaterial: string;
}

export interface MastodonAccountDrawIdentity {
  readonly canonicalActorUri?: string | null;
  readonly instanceOrigin: string;
  readonly mastodonAccountId: string;
}

export function createMastodonAccountDrawMaterial(
  identity: MastodonAccountDrawIdentity,
): string {
  if (identity.canonicalActorUri) {
    return identity.canonicalActorUri;
  }
  if (!identity.instanceOrigin || !identity.mastodonAccountId) {
    throw new TypeError("Fallback Mastodon account identity must be complete");
  }
  return `mastodon-account:${identity.instanceOrigin}:${identity.mastodonAccountId}`;
}

export interface CanonicalCandidate extends CandidateInput {
  readonly canonicalPosition: number;
}

export interface PublicRandomnessRecord {
  readonly randomnessId: string;
  readonly eventId: string;
  readonly required: boolean;
  readonly round?: string;
  readonly value?: string;
  readonly lockedAt?: Date;
  readonly receivedAt?: Date;
  readonly status:
    | "not_required"
    | "locked"
    | "available"
    | "retry_pending"
    | "failed";
}

export type WinnerResultOutcome =
  | "no_winner"
  | "everyone_wins"
  | "selected_winners";

export interface WinnerResult {
  readonly resultId: string;
  readonly eventId: string;
  readonly snapshotId: string;
  readonly randomnessId?: string;
  readonly outcome: WinnerResultOutcome;
  readonly winnerCount: number;
  readonly determinedAt: Date;
}

export interface Winner {
  readonly accountId: string;
  readonly winnerPosition: number;
}

export type DomainHashFunction = (canonicalMaterial: string) => string;

export const MAX_PUBLIC_GIVEAWAY_CANDIDATES = 4_095;

export interface PublicGiveawayStateTransition {
  readonly state: PublicGiveawayState;
  readonly failureCode?: PublicGiveawayFailureCode;
}

const FIVE_MINUTES_IN_MILLISECONDS = 5 * 60 * 1_000;

const allowedStateTransitions: Readonly<
  Record<PublicGiveawayState, readonly PublicGiveawayState[]>
> = {
  active: ["freezing", "failed"],
  freezing: ["freeze_delayed", "awaiting_randomness", "drawn", "failed"],
  freeze_delayed: ["freezing", "failed"],
  awaiting_randomness: ["drawn", "failed"],
  drawn: ["result_published", "failed"],
  result_published: [],
  failed: [],
};

export interface FreezeRecoveryBoundary {
  readonly freezeBlockedAt: Date;
  readonly freezeRecoverySecondsApplied: number;
  readonly freezeRecoveryExpiresAt: Date;
}

export function captureFreezeRecoveryBoundary(input: {
  readonly blockedAt: Date;
  readonly recoveryWindowSeconds: number;
}): FreezeRecoveryBoundary {
  const blockedAtMs = input.blockedAt.getTime();
  if (
    !Number.isFinite(blockedAtMs) ||
    !Number.isSafeInteger(input.recoveryWindowSeconds) ||
    input.recoveryWindowSeconds <= 0
  ) {
    throw new RangeError("Freeze recovery boundary input is invalid.");
  }
  return Object.freeze({
    freezeBlockedAt: new Date(blockedAtMs),
    freezeRecoverySecondsApplied: input.recoveryWindowSeconds,
    freezeRecoveryExpiresAt: new Date(
      blockedAtMs + input.recoveryWindowSeconds * 1_000,
    ),
  });
}

export function decideFreezeRecovery(input: {
  readonly now: Date;
  readonly freezeRecoveryExpiresAt: Date;
  readonly eventState: PublicGiveawayState;
  readonly snapshotState: "collecting" | "complete" | "failed";
}): "resume" | "expire" | "no_op" {
  if (
    input.snapshotState !== "collecting" ||
    input.eventState === "failed" ||
    input.eventState === "drawn" ||
    input.eventState === "result_published"
  ) {
    return "no_op";
  }
  return input.now.getTime() < input.freezeRecoveryExpiresAt.getTime()
    ? "resume"
    : "expire";
}

export function transitionPublicGiveawayState(
  currentState: PublicGiveawayState,
  nextState: PublicGiveawayState,
  failureCode?: PublicGiveawayFailureCode,
): PublicGiveawayDomainResult<PublicGiveawayStateTransition> {
  if (!allowedStateTransitions[currentState].includes(nextState)) {
    return {
      ok: false,
      code: PUBLIC_GIVEAWAY_RESULT_CODES.invalidStateTransition,
    };
  }

  if (nextState === "failed") {
    if (!failureCode || failureCode.trim().length === 0) {
      return {
        ok: false,
        code: PUBLIC_GIVEAWAY_RESULT_CODES.failureCodeRequired,
      };
    }

    return { ok: true, value: { state: nextState, failureCode } };
  }

  if (failureCode !== undefined) {
    return {
      ok: false,
      code: PUBLIC_GIVEAWAY_RESULT_CODES.failureCodeNotAllowed,
    };
  }

  return { ok: true, value: { state: nextState } };
}

export function validatePublicGiveawayDeadline(
  deadlineAt: Date,
  validationTime: Date,
): PublicGiveawayValidationResult {
  const deadlineTimestamp = deadlineAt.getTime();
  const validationTimestamp = validationTime.getTime();

  if (
    !Number.isFinite(deadlineTimestamp) ||
    !Number.isFinite(validationTimestamp)
  ) {
    return {
      ok: false,
      code: PUBLIC_GIVEAWAY_RESULT_CODES.invalidDeadline,
    };
  }

  if (deadlineTimestamp - validationTimestamp < FIVE_MINUTES_IN_MILLISECONDS) {
    return {
      ok: false,
      code: PUBLIC_GIVEAWAY_RESULT_CODES.deadlineTooSoon,
    };
  }

  return { ok: true };
}

export function validateWinnerCount(
  winnerCount: number,
): PublicGiveawayValidationResult {
  if (!Number.isInteger(winnerCount) || winnerCount < 1 || winnerCount > 20) {
    return {
      ok: false,
      code: PUBLIC_GIVEAWAY_RESULT_CODES.winnerCountOutOfRange,
    };
  }

  return { ok: true };
}

function compareCanonicalText(left: string, right: string): number {
  if (left < right) {
    return -1;
  }

  if (left > right) {
    return 1;
  }

  return 0;
}

export function canonicalizeCandidates(
  candidates: readonly CandidateInput[],
): readonly CanonicalCandidate[] {
  const candidatesByAccountId = new Map<string, CandidateInput>();

  for (const candidate of candidates) {
    const existingCandidate = candidatesByAccountId.get(candidate.accountId);

    if (
      existingCandidate === undefined ||
      compareCanonicalText(
        candidate.canonicalMaterial,
        existingCandidate.canonicalMaterial,
      ) < 0
    ) {
      candidatesByAccountId.set(candidate.accountId, {
        accountId: candidate.accountId,
        canonicalMaterial: candidate.canonicalMaterial,
      });
    }
  }

  const orderedCandidates = [...candidatesByAccountId.values()].sort(
    (left, right) =>
      compareCanonicalText(left.canonicalMaterial, right.canonicalMaterial) ||
      compareCanonicalText(left.accountId, right.accountId),
  );

  return Object.freeze(
    orderedCandidates.map((candidate, index) =>
      Object.freeze({ ...candidate, canonicalPosition: index + 1 }),
    ),
  );
}

function orderCanonicalCandidates(
  candidates: readonly CanonicalCandidate[],
): readonly CanonicalCandidate[] {
  return [...candidates].sort(
    (left, right) =>
      left.canonicalPosition - right.canonicalPosition ||
      compareCanonicalText(left.canonicalMaterial, right.canonicalMaterial) ||
      compareCanonicalText(left.accountId, right.accountId),
  );
}

export function buildCandidateSnapshotMaterial(
  candidates: readonly CanonicalCandidate[],
): string {
  return JSON.stringify({
    format: "lucky-mastodon-candidate-snapshot-v1",
    candidates: orderCanonicalCandidates(candidates).map((candidate) => ({
      accountId: candidate.accountId,
      canonicalMaterial: candidate.canonicalMaterial,
    })),
  });
}

export interface CandidateSnapshotDigest {
  readonly material: string;
  readonly digest: string;
}

export interface PublicGiveawayCandidateSnapshot {
  readonly candidates: readonly CanonicalCandidate[];
  readonly candidateCount: number;
  readonly snapshotMaterial: string;
  readonly snapshotDigest: string;
  readonly drawRuleVersion: string;
}

export interface CreatePublicGiveawayCandidateSnapshotInput {
  readonly favoriteCandidates: readonly CandidateInput[];
  readonly blockedAccountIds: readonly string[];
  readonly applicationVersion: string;
  readonly hash: DomainHashFunction;
}

export function createPublicGiveawayCandidateSnapshot(
  input: CreatePublicGiveawayCandidateSnapshotInput,
): PublicGiveawayDomainResult<PublicGiveawayCandidateSnapshot> {
  const blockedAccountIds = new Set(input.blockedAccountIds);
  const candidates = canonicalizeCandidates(
    input.favoriteCandidates.filter(
      (candidate) => !blockedAccountIds.has(candidate.accountId),
    ),
  );

  if (candidates.length > MAX_PUBLIC_GIVEAWAY_CANDIDATES) {
    return {
      ok: false,
      code: PUBLIC_GIVEAWAY_RESULT_CODES.candidateLimitExceeded,
    };
  }

  const snapshot = createCandidateSnapshotDigest(candidates, input.hash);

  return {
    ok: true,
    value: Object.freeze({
      candidates,
      candidateCount: candidates.length,
      snapshotMaterial: snapshot.material,
      snapshotDigest: snapshot.digest,
      drawRuleVersion: createDrawRuleVersion(input.applicationVersion),
    }),
  };
}

export function createCandidateSnapshotDigest(
  candidates: readonly CanonicalCandidate[],
  hash: DomainHashFunction,
): CandidateSnapshotDigest {
  const material = buildCandidateSnapshotMaterial(candidates);
  return Object.freeze({ material, digest: hash(material) });
}

export function createDrawRuleVersion(applicationVersion: string): string {
  if (applicationVersion.trim().length === 0) {
    throw new TypeError("Application version must not be empty");
  }

  return `${applicationVersion}/canonical-actor-v2`;
}

export interface WinnerSelectionMaterialInput {
  readonly candidate: CanonicalCandidate;
  readonly snapshotDigest: string;
  readonly randomnessValue: string;
  readonly drawRuleVersion: string;
}

export function buildWinnerSelectionMaterial(
  input: WinnerSelectionMaterialInput,
): string {
  return JSON.stringify({
    format: "lucky-mastodon-winner-selection-v1",
    drawRuleVersion: input.drawRuleVersion,
    snapshotDigest: input.snapshotDigest,
    randomnessValue: input.randomnessValue,
    accountId: input.candidate.accountId,
    canonicalPosition: input.candidate.canonicalPosition,
    canonicalMaterial: input.candidate.canonicalMaterial,
  });
}

export interface DeterministicWinnerSelectionInput {
  readonly candidates: readonly CanonicalCandidate[];
  readonly winnerCount: number;
  readonly snapshotDigest: string;
  readonly randomnessValue: string;
  readonly drawRuleVersion: string;
  readonly resultAlreadyDetermined?: boolean;
  readonly hash: DomainHashFunction;
}

interface RankedCandidate {
  readonly candidate: CanonicalCandidate;
  readonly hashRank: string;
}

export function selectDeterministicWinners(
  input: DeterministicWinnerSelectionInput,
): PublicGiveawayDomainResult<readonly Winner[]> {
  if (input.resultAlreadyDetermined === true) {
    return {
      ok: false,
      code: PUBLIC_GIVEAWAY_RESULT_CODES.resultAlreadyDetermined,
    };
  }

  if (
    !validateWinnerCount(input.winnerCount).ok ||
    input.winnerCount >= input.candidates.length ||
    input.snapshotDigest.length === 0 ||
    input.randomnessValue.length === 0 ||
    input.drawRuleVersion.length === 0
  ) {
    return {
      ok: false,
      code: PUBLIC_GIVEAWAY_RESULT_CODES.invalidSelectionInput,
    };
  }

  const rankedCandidates: RankedCandidate[] = orderCanonicalCandidates(
    input.candidates,
  ).map((candidate) => ({
    candidate,
    hashRank: input.hash(
      buildWinnerSelectionMaterial({
        candidate,
        snapshotDigest: input.snapshotDigest,
        randomnessValue: input.randomnessValue,
        drawRuleVersion: input.drawRuleVersion,
      }),
    ),
  }));

  rankedCandidates.sort(
    (left, right) =>
      compareCanonicalText(left.hashRank, right.hashRank) ||
      left.candidate.canonicalPosition - right.candidate.canonicalPosition,
  );

  const winners = rankedCandidates
    .slice(0, input.winnerCount)
    .map((rankedCandidate, index) =>
      Object.freeze({
        accountId: rankedCandidate.candidate.accountId,
        winnerPosition: index + 1,
      }),
    );

  return { ok: true, value: Object.freeze(winners) };
}

export interface DeterminePublicGiveawayResultInput {
  readonly snapshot: PublicGiveawayCandidateSnapshot;
  readonly winnerCount: number;
  readonly randomnessValue?: string;
  readonly resultAlreadyDetermined?: boolean;
  readonly hash: DomainHashFunction;
}

export interface PublicGiveawayRandomnessRequiredDecision {
  readonly status: "randomness_required";
  readonly candidateCount: number;
  readonly winnerCount: number;
  readonly snapshotDigest: string;
  readonly drawRuleVersion: string;
}

export interface PublicGiveawayDeterminedDecision {
  readonly status: "determined";
  readonly outcome: WinnerResultOutcome;
  readonly randomnessRequired: boolean;
  readonly winners: readonly Winner[];
}

export type PublicGiveawayResultDecision =
  | PublicGiveawayRandomnessRequiredDecision
  | PublicGiveawayDeterminedDecision;

export function determinePublicGiveawayResult(
  input: DeterminePublicGiveawayResultInput,
): PublicGiveawayDomainResult<PublicGiveawayResultDecision> {
  if (input.resultAlreadyDetermined === true) {
    return {
      ok: false,
      code: PUBLIC_GIVEAWAY_RESULT_CODES.resultAlreadyDetermined,
    };
  }

  const winnerCountValidation = validateWinnerCount(input.winnerCount);
  if (!winnerCountValidation.ok) {
    return winnerCountValidation;
  }

  if (input.snapshot.candidateCount === 0) {
    return {
      ok: true,
      value: Object.freeze({
        status: "determined",
        outcome: "no_winner",
        randomnessRequired: false,
        winners: Object.freeze([]),
      }),
    };
  }

  if (input.snapshot.candidateCount <= input.winnerCount) {
    const winners = input.snapshot.candidates.map((candidate, index) =>
      Object.freeze({
        accountId: candidate.accountId,
        winnerPosition: index + 1,
      }),
    );

    return {
      ok: true,
      value: Object.freeze({
        status: "determined",
        outcome: "everyone_wins",
        randomnessRequired: false,
        winners: Object.freeze(winners),
      }),
    };
  }

  if (input.randomnessValue === undefined) {
    return {
      ok: true,
      value: Object.freeze({
        status: "randomness_required",
        candidateCount: input.snapshot.candidateCount,
        winnerCount: input.winnerCount,
        snapshotDigest: input.snapshot.snapshotDigest,
        drawRuleVersion: input.snapshot.drawRuleVersion,
      }),
    };
  }

  const selection = selectDeterministicWinners({
    candidates: input.snapshot.candidates,
    winnerCount: input.winnerCount,
    snapshotDigest: input.snapshot.snapshotDigest,
    randomnessValue: input.randomnessValue,
    drawRuleVersion: input.snapshot.drawRuleVersion,
    hash: input.hash,
  });

  if (!selection.ok) {
    return selection;
  }

  return {
    ok: true,
    value: Object.freeze({
      status: "determined",
      outcome: "selected_winners",
      randomnessRequired: true,
      winners: selection.value,
    }),
  };
}
