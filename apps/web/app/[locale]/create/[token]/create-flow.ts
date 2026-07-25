import { createHash, randomBytes, randomUUID } from "node:crypto";

import {
  type ConfirmationDraftValuesV2,
  createSessionReference as createOpaqueSessionReference,
  digestCreationToken,
  digestSessionReference,
  encryptCredential,
} from "@lucky-mastodon/db";
import {
  ELIGIBILITY_RULES,
  type EligibilityRule,
  type EligibilityRuleSet,
  isEligibilityRule,
  parseEligibilityRuleSet,
  validateWinnerCount,
} from "@lucky-mastodon/domain";
import type { Locale } from "@lucky-mastodon/i18n";
import {
  classifyInstanceError,
  INSTANCE_FAILURE_CODES,
} from "@lucky-mastodon/mastodon";
import sanitizeHtml from "sanitize-html";
import {
  type FilteredModelProposalResult,
  filterModelProposal,
  type ModelFailureCode,
  type ModelProposal,
  requestModelProposal,
} from "@/lib/model-service";
import type { ModelServiceConfiguration } from "@/lib/model-service-config";
import { isSupportedTimezone, validateDeadline } from "@/lib/timezones";

export const WEB_SESSION_COOKIE = "lucky_mastodon_session";
export const OAUTH_ATTEMPT_COOKIE = "lucky_mastodon_oauth_attempt";
const OAUTH_ATTEMPT_TTL_MS = 10 * 60 * 1_000;
const PENDING_GRANT_TTL_MS = 30 * 60 * 1_000;
export const WEB_SESSION_TTL_MS = 30 * 60 * 1_000;

interface CreationLinkView {
  creationLinkId: string;
  targetPostId: string;
  organizerAccountId: string;
  instanceConnectionId: string;
  deliveredAt?: Date | null;
  validitySecondsApplied?: number | null;
  expiresAt: Date | null;
  usedAt: Date | null;
  aiAssistanceAttemptCount: number;
  boundBotAccountId?: string | null;
}

interface TargetPostView {
  targetPostId: string;
  url: string;
  authorAccountId: string;
  contentSnapshot: string;
  contentWarningSnapshot: string;
  publishedAt: Date | null;
  visibility: string;
  canonicalStatusUri?: string | null;
}

interface AccountView {
  accountId: string;
  acct: string;
  canonicalActorUri?: string | null;
}

interface WebSessionView {
  organizerAccountId: string;
}

interface ConfirmationDraftView extends ConfirmationDraftValuesV2 {
  creationLinkId: string;
  organizerAccountId: string;
  schemaVersion: number;
  expiresAt: Date;
}

interface AccountRepresentationView {
  account: { accountId: string };
  representation: { mastodonAccountId: string };
}

interface TargetPostRepresentationView {
  targetPost: { targetPostId: string };
  representation: { mastodonStatusId: string };
}

export interface CreationFlowRepository {
  findValidCreationLink(
    tokenDigest: string,
    now: Date,
  ): Promise<CreationLinkView | null>;
  findCreationLinkByTokenDigest(
    tokenDigest: string,
  ): Promise<CreationLinkView | null>;
  findTargetPost(targetPostId: string): Promise<TargetPostView | null>;
  findAccount(accountId: string): Promise<AccountView | null>;
  findAccountRepresentation(input: {
    instanceConnectionId: string;
    mastodonAccountId: string;
  }): Promise<AccountRepresentationView | null>;
  findAccountRepresentationForConnection(input: {
    accountId: string;
    instanceConnectionId: string;
  }): Promise<AccountRepresentationView | null>;
  findTargetPostRepresentation(input: {
    instanceConnectionId: string;
    mastodonStatusId: string;
  }): Promise<TargetPostRepresentationView | null>;
  findTargetPostRepresentationForConnection(input: {
    targetPostId: string;
    instanceConnectionId: string;
  }): Promise<TargetPostRepresentationView | null>;
  findWebSession(
    sessionDigest: string,
    now: Date,
  ): Promise<WebSessionView | null>;
  createWebSession(input: {
    sessionDigest: string;
    organizerAccountId: string;
    createdAt: Date;
    expiresAt: Date;
    lastSeenAt: Date;
  }): Promise<unknown>;
  upsertConfirmationDraft(input: {
    creationLinkId: string;
    organizerAccountId: string;
    values: ConfirmationDraftValuesV2;
    now: Date;
  }): Promise<ConfirmationDraftView>;
  findConfirmationDraft(input: {
    creationLinkId: string;
    organizerAccountId: string;
    now: Date;
  }): Promise<ConfirmationDraftView | null>;
  deleteConfirmationDraft(input: {
    creationLinkId: string;
    organizerAccountId: string;
  }): Promise<boolean>;
  bindResolvedInstanceRepresentations(input: {
    instanceConnectionId: string;
    account: {
      accountId: string;
      mastodonAccountId: string;
      canonicalActorUri?: string | null;
      acct: string;
      url: string | null;
    };
    targetPost: {
      targetPostId: string;
      mastodonStatusId: string;
      canonicalStatusUri?: string | null;
    };
    observedAt?: Date;
  }): Promise<{ kind: "resolved" } | { kind: "identity_conflict" }>;
  upsertAccountIdentity(input: {
    instanceConnectionId: string;
    mastodonAccountId: string;
    canonicalActorUri?: string | null;
    acct: string;
    url?: string | null;
    observedAt?: Date;
  }): Promise<
    | { kind: "resolved"; account: { accountId: string } }
    | { kind: "identity_conflict" }
  >;
  createEventWithAuthorization(input: {
    creationLinkId: string;
    publicId: string;
    title?: string | null;
    deadlineAt: Date;
    displayTimezone: string;
    winnerCount: number;
    eligibilityRules: EligibilityRuleSet;
    scopeSet: string[];
    encryptedCredential: string;
    instanceConnectionId: string;
    authorizationCheckLeadTimeMs: number;
    closeTaskIdempotencyKey: string;
    eventPublicationTaskIdempotencyKey: string;
    now: Date;
  }): Promise<{
    kind: "created" | "already_created";
    event: { eventId: string; publicId: string };
  }>;
  reserveAiAssistanceAttempt(
    tokenDigest: string,
    now: Date,
    maximum: number,
  ): Promise<
    | {
        kind: "reserved";
        creationLinkId: string;
        targetPostId: string;
        attemptNumber: number;
        attemptsRemaining: number;
      }
    | { kind: "limit_reached" }
    | { kind: "invalid_link" }
  >;
  findAuthorizationRenewalContextByTokenDigest(tokenDigest: string): Promise<{
    link: {
      renewalLinkId: string;
      eventId: string;
      organizerAccountId: string;
      instanceConnectionId: string;
      expiresAt: Date;
      usedAt: Date | null;
    };
    event: { state: string; deadlineAt: Date };
    authorization: {
      instanceConnectionId: string;
      credentialState: string;
    };
    organizer: AccountView;
    connection: {
      instanceConnectionId: string;
      instanceOrigin: string;
      status: string;
    };
  } | null>;
  replaceEventAuthorizationFromRenewal(input: {
    tokenDigest: string;
    organizerAccountId: string;
    instanceConnectionId: string;
    encryptedCredential: string;
    scopeSet: string[];
    now: Date;
  }): Promise<boolean>;
}

export interface MastodonOAuthClient {
  readonly origin: string;
  readonly requiredScopes: readonly string[];
  readonly statusResolutionScopes: readonly string[];
  createAuthorizationUrl(input: {
    state: string;
    codeChallenge: string;
    codeChallengeMethod: "S256";
    scopes: readonly string[];
  }): string;
  exchangeCode(input: {
    code: string;
    codeVerifier: string;
    requiredScopes: readonly string[];
  }): Promise<{ accessToken: string; scopes: readonly string[] }>;
  verifyCredentials(
    accessToken: string,
    canonicalActorUri?: string | null,
  ): Promise<{ id: string; canonicalActorUri?: string | null }>;
  resolveStatus(
    accessToken: string,
    binding: {
      canonicalStatusUri?: string | null;
      statusUrl: string;
      canonicalActorUri?: string | null;
      sourceMastodonStatusId?: string | null;
      sourceMastodonAccountId: string;
      visibility: "public" | "unlisted";
    },
  ): Promise<{
    sourceMastodonStatusId: string;
    sourceMastodonAccountId: string;
    canonicalStatusUri?: string | null;
    canonicalActorUri?: string | null;
    acct: string;
    url: string | null;
    mentions?: readonly {
      mastodonAccountId: string;
      acct: string;
      url: string | null;
    }[];
  }>;
  revoke(accessToken: string): Promise<void>;
}

interface OAuthAttemptBase {
  state: string;
  codeVerifier: string;
  creationToken: string;
  locale: Locale;
  browserNonceDigest: string;
  oauthClient: MastodonOAuthClient;
  requiredScopes: readonly string[];
  origin: string;
  instanceConnectionId: string;
  organizerAccountId: string;
  canonicalActorUri: string | null;
  expiresAt: Date;
}

export type OAuthAttempt = OAuthAttemptBase &
  (
    | {
        purpose: "creation";
        creationLinkId: string;
        targetPostId: string;
        expectedSourceMastodonAccountId: string | null;
        expectedSourceMastodonStatusId: string | null;
        statusUrl: string;
        canonicalStatusUri: string | null;
      }
    | {
        purpose: "renewal";
        renewalLinkId: string;
        eventId: string;
        expectedSourceMastodonAccountId: string;
      }
  );

export interface OAuthAttemptStore {
  set(attempt: OAuthAttempt): void;
  consume(
    state: string,
    browserNonce: string | undefined,
    now: Date,
  ):
    | { kind: "ok"; attempt: OAuthAttempt }
    | { kind: "invalid_state" }
    | { kind: "browser_binding_mismatch" };
}

export interface PendingOAuthGrant {
  creationLinkId: string;
  organizerAccountId: string;
  targetPostId: string;
  instanceConnectionId: string;
  credential: string;
  scopes: readonly string[];
  origin: string;
  canonicalActorUri: string | null;
  canonicalStatusUri: string | null;
  statusUrl: string;
  sourceMastodonAccountId: string;
  sourceMastodonStatusId: string;
  expiresAt: Date;
}

export interface PendingGrantStore {
  set(sessionReference: string, grant: PendingOAuthGrant): void;
  get(sessionReference: string, now: Date): PendingOAuthGrant | null;
  delete(sessionReference: string): void;
}

export function createMemoryOAuthAttemptStore(): OAuthAttemptStore {
  const attempts = new Map<string, OAuthAttempt>();

  return {
    set(attempt) {
      attempts.set(attempt.state, attempt);
    },
    consume(state, browserNonce, now) {
      const attempt = attempts.get(state);
      attempts.delete(state);
      if (!attempt || attempt.expiresAt.getTime() <= now.getTime()) {
        return { kind: "invalid_state" };
      }
      if (
        !browserNonce ||
        digestBrowserNonce(browserNonce) !== attempt.browserNonceDigest
      ) {
        return { kind: "browser_binding_mismatch" };
      }
      return { kind: "ok", attempt };
    },
  };
}

export function createMemoryPendingGrantStore(): PendingGrantStore {
  const grants = new Map<string, PendingOAuthGrant>();

  return {
    set(sessionReference, grant) {
      grants.set(sessionReference, grant);
    },
    get(sessionReference, now) {
      const grant = grants.get(sessionReference);
      if (!grant || grant.expiresAt.getTime() <= now.getTime()) {
        grants.delete(sessionReference);
        return null;
      }
      return grant;
    },
    delete(sessionReference) {
      grants.delete(sessionReference);
    },
  };
}

export type CreationFlowState =
  | { status: "invalid_link" }
  | { status: "pending_delivery" }
  | { status: "expired_link" }
  | {
      status: "authorization_required";
      targetPost: TargetPostView;
      organizer: AccountView;
    }
  | {
      status: "confirmation";
      targetPost: TargetPostView;
      organizer: AccountView;
      aiAssistanceAttemptCount: number;
      creationLinkUsed: boolean;
      initialValues: ConfirmationValues | null;
    };

export async function loadCreationFlow(input: {
  token: string;
  sessionReference?: string;
  now: Date;
  repository: CreationFlowRepository;
  pendingGrants: PendingGrantStore;
}): Promise<CreationFlowState> {
  const link = await findCreationLinkIncludingUsed(
    input.token,
    input.repository,
  );
  if (!link) {
    return { status: "invalid_link" };
  }
  const availability = getCreationLinkAvailability(link, input.now);
  if (availability === "pending_delivery") {
    return { status: "pending_delivery" };
  }
  if (availability === "expired") {
    await input.repository
      .deleteConfirmationDraft({
        creationLinkId: link.creationLinkId,
        organizerAccountId: link.organizerAccountId,
      })
      .catch(() => undefined);
    return { status: "expired_link" };
  }

  const [targetPost, organizer] = await Promise.all([
    input.repository.findTargetPost(link.targetPostId),
    input.repository.findAccount(link.organizerAccountId),
  ]);
  if (
    !targetPost ||
    !organizer ||
    targetPost.authorAccountId !== link.organizerAccountId
  ) {
    return { status: "invalid_link" };
  }

  if (!input.sessionReference) {
    if (link.usedAt) return { status: "invalid_link" };
    return { status: "authorization_required", targetPost, organizer };
  }

  const session = await input.repository.findWebSession(
    digestSessionReference(input.sessionReference),
    input.now,
  );
  if (!session || session.organizerAccountId !== link.organizerAccountId) {
    return link.usedAt
      ? { status: "invalid_link" }
      : { status: "authorization_required", targetPost, organizer };
  }

  if (link.usedAt) {
    return {
      status: "confirmation",
      targetPost,
      organizer,
      aiAssistanceAttemptCount: link.aiAssistanceAttemptCount,
      creationLinkUsed: true,
      initialValues: null,
    };
  }

  const grant = input.pendingGrants.get(input.sessionReference, input.now);
  if (
    !grant ||
    grant.organizerAccountId !== link.organizerAccountId ||
    grant.creationLinkId !== link.creationLinkId ||
    grant.targetPostId !== link.targetPostId ||
    grant.instanceConnectionId !== link.instanceConnectionId
  ) {
    return { status: "authorization_required", targetPost, organizer };
  }

  return {
    status: "confirmation",
    targetPost,
    organizer,
    aiAssistanceAttemptCount: link.aiAssistanceAttemptCount,
    creationLinkUsed: false,
    initialValues: confirmationValuesFromDraft(
      await input.repository.findConfirmationDraft({
        creationLinkId: link.creationLinkId,
        organizerAccountId: link.organizerAccountId,
        now: input.now,
      }),
    ),
  };
}

export type DraftProvenance = "empty" | "automatic" | "ai" | "organizer";

export interface AssistanceFieldSnapshot {
  readonly revision: number;
  readonly provenance: DraftProvenance;
}

export interface AssistanceMergeSnapshot {
  readonly selectedTimezone: string;
  readonly fields: {
    readonly title: AssistanceFieldSnapshot;
    readonly deadline: AssistanceFieldSnapshot;
    readonly winnerCount: AssistanceFieldSnapshot;
    readonly displayTimezone: AssistanceFieldSnapshot;
    readonly eligibilityRules: AssistanceFieldSnapshot;
  };
}

export interface AssistanceRequestInput extends AssistanceMergeSnapshot {
  readonly requestId: number;
  readonly disclosureAccepted: boolean;
}

export type AssistanceUnavailableCode =
  | "invalid_request"
  | "unauthorized"
  | "not_configured"
  | "invalid_configuration";

type AssistanceResultBase = {
  readonly requestId: number;
};

type ReservedAssistanceResultBase = AssistanceResultBase & {
  readonly snapshot: AssistanceMergeSnapshot;
  readonly attemptsRemaining: number;
};

export type AssistanceActionResult =
  | (ReservedAssistanceResultBase & FilteredModelProposalResult)
  | (ReservedAssistanceResultBase & {
      readonly kind: "failed";
      readonly code: ModelFailureCode;
    })
  | (AssistanceResultBase & {
      readonly kind: "limit_reached";
      readonly attemptsRemaining: 0;
      readonly snapshot: AssistanceMergeSnapshot;
    })
  | (AssistanceResultBase & {
      readonly kind: "no_source_content" | "invalid_link";
      readonly snapshot?: AssistanceMergeSnapshot;
    })
  | (AssistanceResultBase & {
      readonly kind: "unavailable";
      readonly code: AssistanceUnavailableCode;
      readonly snapshot?: AssistanceMergeSnapshot;
    });

export async function requestGiveawayAssistanceWithDependencies(
  input: {
    readonly token: string;
    readonly sessionReference?: string;
    readonly request: unknown;
    readonly now: Date;
  },
  dependencies: {
    readonly repository: CreationFlowRepository;
    readonly pendingGrants: PendingGrantStore;
    readonly modelConfiguration: ModelServiceConfiguration;
    readonly requestProposal?: typeof requestModelProposal;
  },
): Promise<AssistanceActionResult> {
  const parsedRequest = parseAssistanceRequest(input.request);
  const requestId =
    parsedRequest?.requestId ?? readSafeRequestId(input.request);
  if (!parsedRequest) {
    return { kind: "unavailable", code: "invalid_request", requestId };
  }
  const snapshot = createMergeSnapshot(parsedRequest);
  if (!parsedRequest.disclosureAccepted) {
    return {
      kind: "unavailable",
      code: "invalid_request",
      requestId,
      snapshot,
    };
  }
  if (dependencies.modelConfiguration.state !== "enabled") {
    return {
      kind: "unavailable",
      code: dependencies.modelConfiguration.state,
      requestId,
      snapshot,
    };
  }
  if (!isSupportedTimezone(parsedRequest.selectedTimezone)) {
    return {
      kind: "unavailable",
      code: "invalid_request",
      requestId,
      snapshot,
    };
  }
  if (!input.sessionReference) {
    return { kind: "unavailable", code: "unauthorized", requestId, snapshot };
  }

  const link = await findCreationLink(
    input.token,
    input.now,
    dependencies.repository,
  );
  if (!link) return { kind: "invalid_link", requestId, snapshot };

  const [session, targetPost] = await Promise.all([
    dependencies.repository.findWebSession(
      digestSessionReference(input.sessionReference),
      input.now,
    ),
    dependencies.repository.findTargetPost(link.targetPostId),
  ]);
  const grant = dependencies.pendingGrants.get(
    input.sessionReference,
    input.now,
  );
  if (
    !session ||
    session.organizerAccountId !== link.organizerAccountId ||
    !grant ||
    grant.creationLinkId !== link.creationLinkId ||
    grant.organizerAccountId !== link.organizerAccountId ||
    grant.targetPostId !== link.targetPostId ||
    grant.instanceConnectionId !== link.instanceConnectionId
  ) {
    return { kind: "unavailable", code: "unauthorized", requestId, snapshot };
  }
  if (
    !targetPost ||
    targetPost.authorAccountId !== link.organizerAccountId ||
    (targetPost.visibility !== "public" && targetPost.visibility !== "unlisted")
  ) {
    return { kind: "invalid_link", requestId, snapshot };
  }

  const source = {
    contentWarning: normalizeStoredSourceText(
      targetPost.contentWarningSnapshot,
    ),
    visibleBody: normalizeStoredSourceText(targetPost.contentSnapshot),
  };
  if (!source.contentWarning && !source.visibleBody) {
    return { kind: "no_source_content", requestId, snapshot };
  }

  const reservation = await dependencies.repository.reserveAiAssistanceAttempt(
    digestCreationToken(input.token),
    input.now,
    dependencies.modelConfiguration.maxRequestsPerCreationLink,
  );
  if (reservation.kind === "limit_reached") {
    return {
      kind: "limit_reached",
      requestId,
      attemptsRemaining: 0,
      snapshot,
    };
  }
  if (
    reservation.kind === "invalid_link" ||
    reservation.creationLinkId !== link.creationLinkId ||
    reservation.targetPostId !== targetPost.targetPostId
  ) {
    return { kind: "invalid_link", requestId, snapshot };
  }

  const requestProposal = dependencies.requestProposal ?? requestModelProposal;
  const proposalResult = await requestProposal(
    {
      baseUrl: dependencies.modelConfiguration.baseUrl,
      token: dependencies.modelConfiguration.token,
      model: dependencies.modelConfiguration.model,
      timeoutMs: dependencies.modelConfiguration.timeoutMs,
    },
    source,
    {
      publicationInstant: targetPost.publishedAt,
      selectedTimezone: parsedRequest.selectedTimezone,
      timezoneLocked:
        snapshot.fields.displayTimezone.provenance === "organizer" ||
        snapshot.fields.deadline.provenance === "organizer",
    },
  );
  if (proposalResult.kind === "failed") {
    return {
      kind: "failed",
      code: proposalResult.code,
      requestId,
      attemptsRemaining: reservation.attemptsRemaining,
      snapshot,
    };
  }

  const filtered = filterModelProposal(
    applyOrganizerMergeEligibility(proposalResult.proposal, snapshot),
    {
      selectedTimezone: parsedRequest.selectedTimezone,
      now: input.now,
      source,
    },
  );
  return {
    ...filtered,
    requestId,
    attemptsRemaining: reservation.attemptsRemaining,
    snapshot,
  };
}

function readSafeRequestId(value: unknown): number {
  if (
    typeof value === "object" &&
    value !== null &&
    "requestId" in value &&
    Number.isSafeInteger(value.requestId) &&
    (value.requestId as number) >= 1
  ) {
    return value.requestId as number;
  }
  return 0;
}

export type OAuthFailureCode =
  | "invalid_link"
  | "instance_incompatible"
  | "instance_origin_invalid"
  | "instance_destination_unsafe"
  | "instance_redirect_rejected"
  | "instance_unreachable"
  | "instance_rate_limited"
  | "instance_response_invalid"
  | "instance_target_unsupported"
  | "instance_temporarily_unavailable"
  | "authorization_temporarily_unavailable"
  | "invalid_state"
  | "oauth_denied"
  | "oauth_exchange_failed"
  | "insufficient_scope"
  | "identity_mismatch"
  | "browser_binding_mismatch"
  | "instance_origin_blocked"
  | "target_mismatch"
  | "renewal_not_available"
  | "renewal_expired"
  | "renewal_already_used"
  | "renewal_failed";

export type OAuthStartResult =
  | {
      ok: true;
      authorizationUrl: string;
      state: string;
      browserNonce: string;
      expiresAt: Date;
    }
  | { ok: false; code: OAuthFailureCode; redirectPath: string };

interface BoundOAuthAttemptBaseInput {
  subjectToken: string;
  locale: Locale;
  now: Date;
  oauthClient: MastodonOAuthClient;
  origin: string;
  instanceConnectionId: string;
  organizerAccountId: string;
  canonicalActorUri: string | null;
  attempts: OAuthAttemptStore;
}

type BoundOAuthAttemptInput = BoundOAuthAttemptBaseInput &
  (
    | {
        purpose: "creation";
        creationLinkId: string;
        targetPostId: string;
        expectedSourceMastodonAccountId: string | null;
        expectedSourceMastodonStatusId: string | null;
        statusUrl: string;
        canonicalStatusUri: string | null;
      }
    | {
        purpose: "renewal";
        renewalLinkId: string;
        eventId: string;
        expectedSourceMastodonAccountId: string;
      }
  );

export function beginBoundMastodonOAuthAttempt(
  input: BoundOAuthAttemptInput,
): OAuthStartResult {
  const state = randomBytes(32).toString("base64url");
  const codeVerifier = randomBytes(48).toString("base64url");
  const codeChallenge = createHash("sha256")
    .update(codeVerifier, "ascii")
    .digest("base64url");
  const browserNonce = randomBytes(32).toString("base64url");
  const expiresAt = new Date(input.now.getTime() + OAUTH_ATTEMPT_TTL_MS);
  const requiredScopes =
    input.purpose === "creation" &&
    input.expectedSourceMastodonStatusId === null
      ? input.oauthClient.statusResolutionScopes
      : input.oauthClient.requiredScopes;
  const attemptBase: OAuthAttemptBase = {
    state,
    codeVerifier,
    creationToken: input.subjectToken,
    locale: input.locale,
    browserNonceDigest: digestBrowserNonce(browserNonce),
    oauthClient: input.oauthClient,
    requiredScopes,
    origin: input.origin,
    instanceConnectionId: input.instanceConnectionId,
    organizerAccountId: input.organizerAccountId,
    canonicalActorUri: input.canonicalActorUri,
    expiresAt,
  };
  input.attempts.set(
    input.purpose === "creation"
      ? {
          ...attemptBase,
          purpose: "creation",
          creationLinkId: input.creationLinkId,
          targetPostId: input.targetPostId,
          expectedSourceMastodonAccountId:
            input.expectedSourceMastodonAccountId,
          expectedSourceMastodonStatusId: input.expectedSourceMastodonStatusId,
          statusUrl: input.statusUrl,
          canonicalStatusUri: input.canonicalStatusUri,
        }
      : {
          ...attemptBase,
          purpose: "renewal",
          renewalLinkId: input.renewalLinkId,
          eventId: input.eventId,
          expectedSourceMastodonAccountId:
            input.expectedSourceMastodonAccountId,
        },
  );
  return {
    ok: true,
    state,
    browserNonce,
    expiresAt,
    authorizationUrl: input.oauthClient.createAuthorizationUrl({
      state,
      codeChallenge,
      codeChallengeMethod: "S256",
      scopes: requiredScopes,
    }),
  };
}

export async function startMastodonOAuth(
  input: { creationToken: string; locale: Locale; now: Date },
  dependencies: {
    repository: CreationFlowRepository;
    resolveInstanceOAuthClient: (
      instanceConnectionId: string,
    ) => Promise<MastodonOAuthClient>;
    attempts: OAuthAttemptStore;
    blockedMastodonOrigins?: ReadonlySet<string>;
  },
): Promise<OAuthStartResult> {
  const redirectPath = createRedirectPath(input.locale, input.creationToken);
  const link = await findCreationLink(
    input.creationToken,
    input.now,
    dependencies.repository,
  );
  if (!link) {
    return { ok: false, code: "invalid_link", redirectPath };
  }

  const [targetPost, organizer] = await Promise.all([
    dependencies.repository.findTargetPost(link.targetPostId),
    dependencies.repository.findAccount(link.organizerAccountId),
  ]);
  if (!targetPost || !organizer) {
    return { ok: false, code: "invalid_link", redirectPath };
  }
  let oauthClient: MastodonOAuthClient;
  try {
    oauthClient = await dependencies.resolveInstanceOAuthClient(
      link.instanceConnectionId,
    );
  } catch (error) {
    return {
      ok: false,
      code: oauthStartFailureFrom(error),
      redirectPath,
    };
  }
  const origin = normalizeOrigin(oauthClient.origin);
  if (!origin) {
    return { ok: false, code: "instance_incompatible", redirectPath };
  }
  if (dependencies.blockedMastodonOrigins?.has(origin)) {
    return { ok: false, code: "instance_origin_blocked", redirectPath };
  }

  const [organizerRepresentation, targetRepresentation] = await Promise.all([
    dependencies.repository.findAccountRepresentationForConnection({
      accountId: organizer.accountId,
      instanceConnectionId: link.instanceConnectionId,
    }),
    dependencies.repository.findTargetPostRepresentationForConnection({
      targetPostId: targetPost.targetPostId,
      instanceConnectionId: link.instanceConnectionId,
    }),
  ]);
  const expectedSourceMastodonAccountId =
    organizerRepresentation?.account.accountId === organizer.accountId
      ? organizerRepresentation.representation.mastodonAccountId
      : null;
  const expectedSourceMastodonStatusId =
    targetRepresentation?.targetPost.targetPostId === targetPost.targetPostId
      ? targetRepresentation.representation.mastodonStatusId
      : null;

  return beginBoundMastodonOAuthAttempt({
    purpose: "creation",
    subjectToken: input.creationToken,
    creationLinkId: link.creationLinkId,
    locale: input.locale,
    now: input.now,
    oauthClient,
    origin,
    instanceConnectionId: link.instanceConnectionId,
    organizerAccountId: organizer.accountId,
    targetPostId: targetPost.targetPostId,
    expectedSourceMastodonAccountId,
    expectedSourceMastodonStatusId,
    statusUrl: targetPost.url,
    canonicalActorUri: organizer.canonicalActorUri ?? null,
    canonicalStatusUri: targetPost.canonicalStatusUri ?? null,
    attempts: dependencies.attempts,
  });
}

export type OAuthCallbackResult =
  | {
      ok: true;
      sessionReference: string;
      redirectPath: string;
      expiresAt: Date;
    }
  | {
      ok: true;
      redirectPath: string;
      expiresAt: Date;
    }
  | { ok: false; code: OAuthFailureCode; redirectPath: string };

export async function completeMastodonOAuth(
  input: {
    state?: string;
    code?: string;
    error?: string;
    browserNonce?: string;
    now: Date;
  },
  dependencies: {
    repository: CreationFlowRepository;
    // Accepted for isolated callers that retain a direct test double; the
    // callback always uses the client captured by the bound attempt.
    oauthClient?: MastodonOAuthClient;
    attempts: OAuthAttemptStore;
    pendingGrants: PendingGrantStore;
    credentialEncryptionKey?: string;
    blockedMastodonOrigins?: ReadonlySet<string>;
    createSessionReference?: () => string;
  },
): Promise<OAuthCallbackResult> {
  const consumed = input.state
    ? dependencies.attempts.consume(input.state, input.browserNonce, input.now)
    : ({ kind: "invalid_state" } as const);
  if (consumed.kind !== "ok") {
    return {
      ok: false,
      code: consumed.kind,
      redirectPath: "/zh-CN/create/invalid",
    };
  }
  const { attempt } = consumed;

  const redirectPath = createRedirectPath(
    attempt.locale,
    attempt.creationToken,
  );
  const purposeRedirectPath =
    attempt.purpose === "renewal"
      ? `/${attempt.locale}/renew/${encodeURIComponent(attempt.creationToken)}`
      : redirectPath;
  if (input.error) {
    return {
      ok: false,
      code: "oauth_denied",
      redirectPath: purposeRedirectPath,
    };
  }
  if (!input.code) {
    return {
      ok: false,
      code: "oauth_exchange_failed",
      redirectPath: purposeRedirectPath,
    };
  }

  if (attempt.purpose === "renewal") {
    return completeRenewalOAuth(
      { attempt, code: input.code, now: input.now },
      dependencies,
    );
  }

  const link = await findCreationLink(
    attempt.creationToken,
    input.now,
    dependencies.repository,
  );
  if (
    !link ||
    link.creationLinkId !== attempt.creationLinkId ||
    link.instanceConnectionId !== attempt.instanceConnectionId ||
    link.organizerAccountId !== attempt.organizerAccountId ||
    link.targetPostId !== attempt.targetPostId
  ) {
    return { ok: false, code: "invalid_link", redirectPath };
  }

  let grant: Awaited<ReturnType<MastodonOAuthClient["exchangeCode"]>>;
  try {
    grant = await attempt.oauthClient.exchangeCode({
      code: input.code,
      codeVerifier: attempt.codeVerifier,
      requiredScopes: attempt.requiredScopes,
    });
  } catch (error) {
    return {
      ok: false,
      code: oauthCallbackFailureFrom(error, "oauth_exchange_failed"),
      redirectPath,
    };
  }

  let identity: Awaited<ReturnType<MastodonOAuthClient["verifyCredentials"]>>;
  try {
    identity = await attempt.oauthClient.verifyCredentials(
      grant.accessToken,
      attempt.canonicalActorUri,
    );
  } catch (error) {
    await revokeIssuedToken(attempt.oauthClient, grant.accessToken);
    return {
      ok: false,
      code: oauthCallbackFailureFrom(error, "oauth_exchange_failed"),
      redirectPath,
    };
  }

  if (!hasRequiredScopes(grant.scopes, attempt.requiredScopes)) {
    await revokeIssuedToken(attempt.oauthClient, grant.accessToken);
    return { ok: false, code: "insufficient_scope", redirectPath };
  }

  const organizer = await dependencies.repository.findAccount(
    link.organizerAccountId,
  );
  if (!organizer) {
    await revokeIssuedToken(attempt.oauthClient, grant.accessToken);
    return { ok: false, code: "identity_mismatch", redirectPath };
  }

  const canonicalIdentityMatches =
    attempt.canonicalActorUri !== null &&
    identity.canonicalActorUri != null &&
    identity.canonicalActorUri === attempt.canonicalActorUri;
  const canonicalIdentityConflicts =
    attempt.canonicalActorUri !== null &&
    identity.canonicalActorUri != null &&
    identity.canonicalActorUri !== attempt.canonicalActorUri;
  const sourceRepresentation = canonicalIdentityMatches
    ? null
    : await dependencies.repository.findAccountRepresentation({
        instanceConnectionId: attempt.instanceConnectionId,
        mastodonAccountId: identity.id,
      });
  const canEstablishFirstAuthoritativeRepresentation =
    attempt.canonicalActorUri === null &&
    attempt.expectedSourceMastodonAccountId === null &&
    sourceRepresentation === null;
  if (
    canonicalIdentityConflicts ||
    (!canonicalIdentityMatches &&
      !canEstablishFirstAuthoritativeRepresentation &&
      sourceRepresentation?.account.accountId !== organizer.accountId)
  ) {
    await revokeIssuedToken(attempt.oauthClient, grant.accessToken);
    return { ok: false, code: "identity_mismatch", redirectPath };
  }

  const targetPost = await dependencies.repository.findTargetPost(
    link.targetPostId,
  );
  if (
    !targetPost ||
    targetPost.targetPostId !== attempt.targetPostId ||
    (targetPost.visibility !== "public" &&
      targetPost.visibility !== "unlisted") ||
    !attempt.statusUrl
  ) {
    await revokeIssuedToken(attempt.oauthClient, grant.accessToken);
    return { ok: false, code: "target_mismatch", redirectPath };
  }

  let resolved: Awaited<
    ReturnType<NonNullable<MastodonOAuthClient["resolveStatus"]>>
  >;
  try {
    resolved = await attempt.oauthClient.resolveStatus(grant.accessToken, {
      canonicalStatusUri: attempt.canonicalStatusUri,
      statusUrl: attempt.statusUrl,
      canonicalActorUri: attempt.canonicalActorUri,
      sourceMastodonStatusId: attempt.expectedSourceMastodonStatusId,
      sourceMastodonAccountId: identity.id,
      visibility: targetPost.visibility,
    });
    if (resolved.sourceMastodonAccountId !== identity.id) {
      throw new Error("Resolved target author differs from OAuth identity");
    }
    const binding =
      await dependencies.repository.bindResolvedInstanceRepresentations({
        instanceConnectionId: attempt.instanceConnectionId,
        account: {
          accountId: organizer.accountId,
          mastodonAccountId: resolved.sourceMastodonAccountId,
          canonicalActorUri:
            resolved.canonicalActorUri ?? identity.canonicalActorUri ?? null,
          acct: resolved.acct,
          url: resolved.url,
        },
        targetPost: {
          targetPostId: targetPost.targetPostId,
          mastodonStatusId: resolved.sourceMastodonStatusId,
          canonicalStatusUri:
            resolved.canonicalStatusUri ?? attempt.canonicalStatusUri,
        },
        observedAt: input.now,
      });
    if (!binding || binding.kind !== "resolved") {
      throw new Error("Resolved identity binding conflicts");
    }
    if (
      link.boundBotAccountId !== undefined &&
      link.boundBotAccountId !== null
    ) {
      const boundBot = await dependencies.repository.findAccount(
        link.boundBotAccountId,
      );
      const botMention = resolved.mentions?.find(
        (mention) =>
          boundBot !== null &&
          mention.acct.toLowerCase() === boundBot.acct.toLowerCase(),
      );
      if (!boundBot?.canonicalActorUri || !botMention) {
        throw new Error("Resolved Bot representation is unavailable");
      }
      const botBinding = await dependencies.repository.upsertAccountIdentity({
        instanceConnectionId: attempt.instanceConnectionId,
        mastodonAccountId: botMention.mastodonAccountId,
        canonicalActorUri: boundBot.canonicalActorUri,
        acct: botMention.acct,
        url: botMention.url,
        observedAt: input.now,
      });
      if (
        botBinding.kind !== "resolved" ||
        botBinding.account.accountId !== link.boundBotAccountId
      ) {
        throw new Error("Resolved Bot identity binding conflicts");
      }
    }
  } catch (error) {
    await revokeIssuedToken(attempt.oauthClient, grant.accessToken);
    return {
      ok: false,
      code: oauthCallbackFailureFrom(error, "target_mismatch"),
      redirectPath,
    };
  }

  const sessionReference =
    dependencies.createSessionReference?.() ?? createOpaqueSessionReference();
  const expiresAt = new Date(input.now.getTime() + WEB_SESSION_TTL_MS);
  await dependencies.repository.createWebSession({
    sessionDigest: digestSessionReference(sessionReference),
    organizerAccountId: organizer.accountId,
    createdAt: input.now,
    expiresAt,
    lastSeenAt: input.now,
  });

  dependencies.pendingGrants.set(sessionReference, {
    creationLinkId: link.creationLinkId,
    organizerAccountId: organizer.accountId,
    targetPostId: targetPost.targetPostId,
    instanceConnectionId: attempt.instanceConnectionId,
    credential: grant.accessToken,
    scopes: [...grant.scopes],
    origin: attempt.origin,
    canonicalActorUri: attempt.canonicalActorUri,
    canonicalStatusUri: attempt.canonicalStatusUri,
    statusUrl: attempt.statusUrl,
    sourceMastodonAccountId: resolved.sourceMastodonAccountId,
    sourceMastodonStatusId: resolved.sourceMastodonStatusId,
    expiresAt: new Date(input.now.getTime() + PENDING_GRANT_TTL_MS),
  });

  return { ok: true, sessionReference, redirectPath, expiresAt };
}

async function completeRenewalOAuth(
  input: {
    attempt: Extract<OAuthAttempt, { purpose: "renewal" }>;
    code: string;
    now: Date;
  },
  dependencies: {
    repository: CreationFlowRepository;
    credentialEncryptionKey?: string;
    blockedMastodonOrigins?: ReadonlySet<string>;
  },
): Promise<OAuthCallbackResult> {
  const { attempt } = input;
  const redirectPath = `/${attempt.locale}/renew/${encodeURIComponent(
    attempt.creationToken,
  )}`;
  if (!dependencies.credentialEncryptionKey) {
    return { ok: false, code: "renewal_failed", redirectPath };
  }
  const context =
    await dependencies.repository.findAuthorizationRenewalContextByTokenDigest(
      digestCreationToken(attempt.creationToken),
    );
  if (
    !context ||
    context.link.renewalLinkId !== attempt.renewalLinkId ||
    context.link.eventId !== attempt.eventId ||
    context.link.organizerAccountId !== context.organizer.accountId ||
    context.link.instanceConnectionId !== attempt.instanceConnectionId ||
    context.authorization.instanceConnectionId !==
      attempt.instanceConnectionId ||
    context.connection.instanceConnectionId !== attempt.instanceConnectionId ||
    context.connection.instanceOrigin !== attempt.origin ||
    context.connection.status !== "active" ||
    context.event.state !== "active" ||
    context.authorization.credentialState !== "active"
  ) {
    return { ok: false, code: "renewal_not_available", redirectPath };
  }
  const boundRepresentation =
    await dependencies.repository.findAccountRepresentationForConnection({
      accountId: context.organizer.accountId,
      instanceConnectionId: attempt.instanceConnectionId,
    });
  if (
    !boundRepresentation ||
    boundRepresentation.account.accountId !== context.organizer.accountId ||
    boundRepresentation.representation.mastodonAccountId !==
      attempt.expectedSourceMastodonAccountId
  ) {
    return { ok: false, code: "renewal_not_available", redirectPath };
  }
  if (context.link.usedAt) {
    return { ok: false, code: "renewal_already_used", redirectPath };
  }
  if (
    !context.link.expiresAt ||
    context.link.expiresAt.getTime() <= input.now.getTime() ||
    context.event.deadlineAt.getTime() <= input.now.getTime()
  ) {
    return { ok: false, code: "renewal_expired", redirectPath };
  }
  if (dependencies.blockedMastodonOrigins?.has(attempt.origin)) {
    return { ok: false, code: "instance_origin_blocked", redirectPath };
  }

  let grant: Awaited<ReturnType<MastodonOAuthClient["exchangeCode"]>>;
  try {
    grant = await attempt.oauthClient.exchangeCode({
      code: input.code,
      codeVerifier: attempt.codeVerifier,
      requiredScopes: attempt.requiredScopes,
    });
  } catch {
    return { ok: false, code: "oauth_exchange_failed", redirectPath };
  }
  try {
    const identity = await attempt.oauthClient.verifyCredentials(
      grant.accessToken,
      attempt.canonicalActorUri,
    );
    const canonicalIdentityConflicts =
      attempt.canonicalActorUri !== null &&
      identity.canonicalActorUri != null &&
      identity.canonicalActorUri !== attempt.canonicalActorUri;
    if (
      canonicalIdentityConflicts ||
      identity.id !== attempt.expectedSourceMastodonAccountId ||
      !hasRequiredScopes(grant.scopes, attempt.requiredScopes)
    ) {
      await revokeIssuedToken(attempt.oauthClient, grant.accessToken);
      return { ok: false, code: "identity_mismatch", redirectPath };
    }
    const replaced =
      await dependencies.repository.replaceEventAuthorizationFromRenewal({
        tokenDigest: digestCreationToken(attempt.creationToken),
        organizerAccountId: context.organizer.accountId,
        instanceConnectionId: attempt.instanceConnectionId,
        encryptedCredential: JSON.stringify(
          encryptCredential(
            grant.accessToken,
            dependencies.credentialEncryptionKey,
          ),
        ),
        scopeSet: [...grant.scopes].sort(),
        now: input.now,
      });
    if (!replaced) {
      await revokeIssuedToken(attempt.oauthClient, grant.accessToken);
      return { ok: false, code: "renewal_already_used", redirectPath };
    }
    return {
      ok: true,
      redirectPath: `${redirectPath}?renewalSuccess=1`,
      expiresAt: input.now,
    };
  } catch {
    await revokeIssuedToken(attempt.oauthClient, grant.accessToken);
    return { ok: false, code: "renewal_failed", redirectPath };
  }
}

export interface ConfirmationValues {
  title: string;
  deadline: string;
  displayTimezone: string;
  winnerCount: string;
  eligibilityRules: EligibilityRule[];
}

export type ConfirmationErrorCode =
  | "title_too_long"
  | "deadline_required"
  | "timezone_required"
  | "invalid_timezone"
  | "winner_count_required"
  | "eligibility_required"
  | "eligibility_invalid"
  | "eligibility_rule_unavailable"
  | "deadline_too_soon"
  | "invalid_deadline"
  | "winner_count_out_of_range"
  | "unauthorized"
  | "invalid_link"
  | "integrity_failure"
  | "authorization_invalid"
  | "confirmation_temporarily_unavailable"
  | "reauthorization_required"
  | "unsupported_input"
  | "submission_failed";

export type ConfirmationActionState =
  | { status: "idle"; values: ConfirmationValues }
  | {
      status: "error";
      code: ConfirmationErrorCode;
      values: ConfirmationValues;
      fieldErrors?: Partial<
        Record<keyof ConfirmationValues, ConfirmationErrorCode>
      >;
    }
  | {
      status: "success";
      kind: "created" | "already_created";
      publicId: string;
      publicUrl: string;
    };

export async function confirmPublicGiveawayWithDependencies(
  input: {
    token: string;
    sessionReference?: string;
    formData: FormData;
    now: Date;
  },
  dependencies: {
    repository: CreationFlowRepository;
    pendingGrants: PendingGrantStore;
    authorizationCheckLeadTimeMs: number;
    credentialEncryptionKey: string;
    defaultTitle?: string;
    createPublicId?: () => string;
    createPublicUrl?: (publicId: string) => string;
    revalidatePendingGrant: (input: {
      grant: PendingOAuthGrant;
      visibility: "public" | "unlisted";
    }) => Promise<void>;
    discardPendingGrant: (grant: PendingOAuthGrant) => Promise<void>;
  },
): Promise<ConfirmationActionState> {
  const eligibilitySelection = readEligibilityRuleSelection(input.formData);
  const values = readConfirmationValues(
    input.formData,
    eligibilitySelection.rules,
  );
  if (!input.sessionReference) {
    return { status: "error", code: "unauthorized", values };
  }
  const link = await findCreationLinkIncludingUsed(
    input.token,
    dependencies.repository,
  );
  if (!link) {
    return { status: "error", code: "invalid_link", values };
  }
  const session = await dependencies.repository.findWebSession(
    digestSessionReference(input.sessionReference),
    input.now,
  );
  if (!session || session.organizerAccountId !== link.organizerAccountId) {
    return { status: "error", code: "unauthorized", values };
  }

  if (
    getCreationLinkAvailability(link, input.now) === "expired" ||
    getCreationLinkAvailability(link, input.now) === "pending_delivery"
  ) {
    await dependencies.repository
      .deleteConfirmationDraft({
        creationLinkId: link.creationLinkId,
        organizerAccountId: link.organizerAccountId,
      })
      .catch(() => undefined);
    return { status: "error", code: "invalid_link", values };
  }

  const publicId = dependencies.createPublicId?.() ?? randomUUID();
  if (link.usedAt) {
    try {
      const recovered =
        await dependencies.repository.createEventWithAuthorization({
          creationLinkId: link.creationLinkId,
          publicId,
          title: null,
          deadlineAt: input.now,
          displayTimezone: "Asia/Shanghai",
          winnerCount: 1,
          eligibilityRules: ["favorite"],
          scopeSet: [],
          encryptedCredential: "",
          instanceConnectionId: link.instanceConnectionId,
          authorizationCheckLeadTimeMs:
            dependencies.authorizationCheckLeadTimeMs,
          closeTaskIdempotencyKey: `close_public_giveaway:${link.creationLinkId}`,
          eventPublicationTaskIdempotencyKey: `publish_event_notification:${link.creationLinkId}`,
          now: input.now,
        });
      return confirmationSuccess(recovered, dependencies.createPublicUrl);
    } catch (error) {
      return {
        status: "error",
        code: confirmationErrorFrom(error),
        values,
      };
    }
  }

  try {
    await dependencies.repository.upsertConfirmationDraft({
      creationLinkId: link.creationLinkId,
      organizerAccountId: link.organizerAccountId,
      values,
      now: input.now,
    });
  } catch (error) {
    return {
      status: "error",
      code: confirmationErrorFrom(error),
      values,
    };
  }

  const unsupportedInput = [...input.formData.keys()].some(
    (key) =>
      !key.startsWith("$ACTION_") &&
      ![
        "title",
        "deadline",
        "displayTimezone",
        "winnerCount",
        "eligibilityRules",
      ].includes(key),
  );
  if (unsupportedInput) {
    return { status: "error", code: "unsupported_input", values };
  }

  const fieldErrors: Partial<
    Record<keyof ConfirmationValues, ConfirmationErrorCode>
  > = {};
  if (values.title.trim().length > 200) {
    fieldErrors.title = "title_too_long";
  }

  if (!values.deadline) fieldErrors.deadline = "deadline_required";
  if (!values.displayTimezone) {
    fieldErrors.displayTimezone = "timezone_required";
  } else if (!isSupportedTimezone(values.displayTimezone)) {
    fieldErrors.displayTimezone = "invalid_timezone";
  }

  if (!values.winnerCount) {
    fieldErrors.winnerCount = "winner_count_required";
  }
  const winnerCount = Number(values.winnerCount);
  const winnerCountValidation = validateWinnerCount(winnerCount);
  if (values.winnerCount && !winnerCountValidation.ok) {
    fieldErrors.winnerCount = "winner_count_out_of_range";
  }

  if (eligibilitySelection.error) {
    fieldErrors.eligibilityRules = eligibilitySelection.error;
  }

  let deadlineAt: Date | null = null;
  if (!fieldErrors.deadline && !fieldErrors.displayTimezone) {
    const deadlineValidation = validateDeadline(
      values.deadline,
      values.displayTimezone,
      input.now,
    );
    if (!deadlineValidation.ok) {
      fieldErrors.deadline =
        deadlineValidation.reason === "too_soon"
          ? "deadline_too_soon"
          : "invalid_deadline";
    } else {
      deadlineAt = deadlineValidation.instant;
    }
  }

  const firstFieldError = Object.values(fieldErrors)[0];
  if (firstFieldError || !deadlineAt || !winnerCountValidation.ok) {
    return {
      status: "error",
      code: firstFieldError ?? "invalid_deadline",
      values,
      fieldErrors,
    };
  }

  const grant = dependencies.pendingGrants.get(
    input.sessionReference,
    input.now,
  );
  if (
    !grant ||
    grant.organizerAccountId !== link.organizerAccountId ||
    grant.creationLinkId !== link.creationLinkId ||
    grant.targetPostId !== link.targetPostId ||
    grant.instanceConnectionId !== link.instanceConnectionId
  ) {
    return { status: "error", code: "reauthorization_required", values };
  }
  if (!grant.scopes.includes("read:statuses")) {
    return {
      status: "error",
      code: "eligibility_rule_unavailable",
      values,
      fieldErrors: { eligibilityRules: "eligibility_rule_unavailable" },
    };
  }
  if (link.boundBotAccountId === null) {
    return {
      status: "error",
      code: "confirmation_temporarily_unavailable",
      values,
    };
  }

  const targetPost = await dependencies.repository.findTargetPost(
    link.targetPostId,
  );
  if (
    !targetPost ||
    (targetPost.visibility !== "public" && targetPost.visibility !== "unlisted")
  ) {
    return { status: "error", code: "invalid_link", values };
  }
  try {
    await dependencies.revalidatePendingGrant({
      grant,
      visibility: targetPost.visibility,
    });
  } catch (error) {
    if (isRecoverableInstanceFailure(error)) {
      return {
        status: "error",
        code: "confirmation_temporarily_unavailable",
        values,
      };
    }
    dependencies.pendingGrants.delete(input.sessionReference);
    await dependencies.discardPendingGrant(grant).catch(() => undefined);
    return { status: "error", code: "reauthorization_required", values };
  }

  const encryptedCredential = JSON.stringify(
    encryptCredential(grant.credential, dependencies.credentialEncryptionKey),
  );
  let creationResult: Awaited<
    ReturnType<CreationFlowRepository["createEventWithAuthorization"]>
  >;
  try {
    creationResult = await dependencies.repository.createEventWithAuthorization(
      {
        creationLinkId: link.creationLinkId,
        publicId,
        title: values.title.trim() || dependencies.defaultTitle || null,
        deadlineAt,
        displayTimezone: values.displayTimezone,
        winnerCount,
        eligibilityRules: eligibilitySelection.ruleSet,
        scopeSet: [...grant.scopes],
        encryptedCredential,
        instanceConnectionId: grant.instanceConnectionId,
        authorizationCheckLeadTimeMs: dependencies.authorizationCheckLeadTimeMs,
        closeTaskIdempotencyKey: `close_public_giveaway:${link.creationLinkId}`,
        eventPublicationTaskIdempotencyKey: `publish_event_notification:${link.creationLinkId}`,
        now: input.now,
      },
    );
  } catch (error) {
    return {
      status: "error",
      code: confirmationErrorFrom(error),
      values,
    };
  }

  dependencies.pendingGrants.delete(input.sessionReference);
  return confirmationSuccess(creationResult, dependencies.createPublicUrl);
}

function confirmationErrorFrom(error: unknown): ConfirmationErrorCode {
  if (!(error instanceof Error)) return "submission_failed";
  if (error.message === "CREATION_LINK_INVALID") return "invalid_link";
  if (error.message === "CREATION_LINK_INTEGRITY_ERROR") {
    return "integrity_failure";
  }
  if (error.message === "CREATION_AUTHORIZATION_REQUIRED") {
    return "unauthorized";
  }
  if (error.message === "CREATION_AUTHORIZATION_BINDING_INVALID") {
    return "authorization_invalid";
  }
  if (error.message === "CREATION_LINK_BOT_BINDING_UNAVAILABLE") {
    return "confirmation_temporarily_unavailable";
  }
  return "submission_failed";
}

function confirmationValuesFromDraft(
  draft: ConfirmationDraftView | null,
): ConfirmationValues | null {
  if (!draft || draft.schemaVersion !== 2) return null;
  return {
    title: draft.title,
    deadline: draft.deadline,
    displayTimezone: draft.displayTimezone,
    winnerCount: draft.winnerCount,
    eligibilityRules: [...draft.eligibilityRules],
  };
}

function isRecoverableInstanceFailure(error: unknown): boolean {
  const outcome = classifyInstanceError(error, { operation: "read" });
  return outcome.classification.startsWith("recoverable");
}

function oauthStartFailureFrom(error: unknown): OAuthFailureCode {
  const outcome = classifyInstanceError(error, { operation: "read" });
  if (outcome.classification.startsWith("recoverable")) {
    return outcome.code === INSTANCE_FAILURE_CODES.rateLimited
      ? "instance_rate_limited"
      : "instance_temporarily_unavailable";
  }
  return "instance_incompatible";
}

function oauthCallbackFailureFrom(
  error: unknown,
  permanentFallback: OAuthFailureCode,
): OAuthFailureCode {
  return isRecoverableInstanceFailure(error)
    ? "authorization_temporarily_unavailable"
    : permanentFallback;
}

function confirmationSuccess(
  result: Awaited<
    ReturnType<CreationFlowRepository["createEventWithAuthorization"]>
  >,
  createPublicUrl?: (publicId: string) => string,
): ConfirmationActionState {
  const publicId = result.event.publicId;
  return {
    status: "success",
    kind: result.kind,
    publicId,
    publicUrl:
      createPublicUrl?.(publicId) ??
      `/giveaways/${encodeURIComponent(publicId)}`,
  };
}

function readConfirmationValues(
  formData: FormData,
  eligibilityRules: EligibilityRule[],
): ConfirmationValues {
  return {
    title: readString(formData, "title"),
    deadline: readString(formData, "deadline"),
    displayTimezone: readString(formData, "displayTimezone"),
    winnerCount: readString(formData, "winnerCount"),
    eligibilityRules,
  };
}

function readEligibilityRuleSelection(formData: FormData): {
  readonly rules: EligibilityRule[];
  readonly ruleSet: EligibilityRuleSet;
  readonly error?: "eligibility_required" | "eligibility_invalid";
} {
  const rawRules = formData.getAll("eligibilityRules");
  if (rawRules.length === 0) {
    return {
      rules: [],
      ruleSet: ["favorite"],
      error: "eligibility_required",
    };
  }
  try {
    const ruleSet = parseEligibilityRuleSet(rawRules);
    return { rules: [...ruleSet], ruleSet };
  } catch {
    const submittedKnownRules = new Set(rawRules.filter(isEligibilityRule));
    return {
      rules: ELIGIBILITY_RULES.filter((rule) => submittedKnownRules.has(rule)),
      ruleSet: ["favorite"],
      error: "eligibility_invalid",
    };
  }
}

function readString(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

async function findCreationLink(
  token: string,
  now: Date,
  repository: CreationFlowRepository,
): Promise<CreationLinkView | null> {
  if (!token) return null;
  try {
    return await repository.findValidCreationLink(
      digestCreationToken(token),
      now,
    );
  } catch {
    return null;
  }
}

async function findCreationLinkIncludingUsed(
  token: string,
  repository: CreationFlowRepository,
): Promise<CreationLinkView | null> {
  if (!token) return null;
  try {
    const link = await repository.findCreationLinkByTokenDigest(
      digestCreationToken(token),
    );
    if (!link) return null;
    return link;
  } catch {
    return null;
  }
}

export function getCreationLinkAvailability(
  link: Pick<
    CreationLinkView,
    "deliveredAt" | "expiresAt" | "usedAt" | "validitySecondsApplied"
  >,
  now: Date,
): "pending_delivery" | "valid" | "expired" | "used" {
  if (link.usedAt) return "used";
  if (
    link.deliveredAt === undefined &&
    link.validitySecondsApplied === undefined &&
    link.expiresAt
  ) {
    return now >= link.expiresAt ? "expired" : "valid";
  }
  if (!link.deliveredAt || !link.expiresAt || !link.validitySecondsApplied) {
    return "pending_delivery";
  }
  return now >= link.expiresAt ? "expired" : "valid";
}

function createRedirectPath(locale: Locale, creationToken: string): string {
  return `/${locale}/create/${encodeURIComponent(creationToken)}`;
}

function normalizeOrigin(origin: string): string | null {
  try {
    return new URL(origin).origin;
  } catch {
    return null;
  }
}

function hasRequiredScopes(
  scopes: readonly string[],
  requiredScopes: readonly string[],
): boolean {
  const granted = new Set(
    scopes.flatMap((scope) => scope.split(/\s+/)).filter(Boolean),
  );
  return requiredScopes.every((scope) => granted.has(scope));
}

function digestBrowserNonce(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("base64url");
}

async function revokeIssuedToken(
  oauthClient: MastodonOAuthClient,
  accessToken: string,
): Promise<void> {
  try {
    await oauthClient.revoke(accessToken);
  } catch {
    // Local disposal is mandatory even when server-side revocation is unconfirmed.
  }
}

const assistanceFieldNames = [
  "title",
  "deadline",
  "winnerCount",
  "displayTimezone",
  "eligibilityRules",
] as const;
const draftProvenances = new Set<DraftProvenance>([
  "empty",
  "automatic",
  "ai",
  "organizer",
]);

function parseAssistanceRequest(value: unknown): AssistanceRequestInput | null {
  if (
    !isExactRecord(value, [
      "requestId",
      "selectedTimezone",
      "disclosureAccepted",
      "fields",
    ])
  ) {
    return null;
  }
  if (
    !Number.isSafeInteger(value.requestId) ||
    (value.requestId as number) < 1 ||
    typeof value.selectedTimezone !== "string" ||
    value.disclosureAccepted !== true ||
    !isExactRecord(value.fields, assistanceFieldNames)
  ) {
    return null;
  }

  const parsedFields: Partial<
    Record<(typeof assistanceFieldNames)[number], AssistanceFieldSnapshot>
  > = {};
  for (const field of assistanceFieldNames) {
    const candidate = value.fields[field];
    if (
      !isExactRecord(candidate, ["revision", "provenance"]) ||
      !Number.isSafeInteger(candidate.revision) ||
      (candidate.revision as number) < 0 ||
      typeof candidate.provenance !== "string" ||
      !draftProvenances.has(candidate.provenance as DraftProvenance)
    ) {
      return null;
    }
    parsedFields[field] = {
      revision: candidate.revision as number,
      provenance: candidate.provenance as DraftProvenance,
    };
  }

  return {
    requestId: value.requestId as number,
    selectedTimezone: value.selectedTimezone,
    disclosureAccepted: true,
    fields: parsedFields as AssistanceRequestInput["fields"],
  };
}

function isExactRecord(
  value: unknown,
  keys: readonly string[],
): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

function createMergeSnapshot(
  request: AssistanceRequestInput,
): AssistanceMergeSnapshot {
  return {
    selectedTimezone: request.selectedTimezone,
    fields: {
      title: { ...request.fields.title },
      deadline: { ...request.fields.deadline },
      winnerCount: { ...request.fields.winnerCount },
      displayTimezone: { ...request.fields.displayTimezone },
      eligibilityRules: { ...request.fields.eligibilityRules },
    },
  };
}

function normalizeStoredSourceText(value: string): string {
  return sanitizeHtml(value, {
    allowedTags: [],
    allowedAttributes: {},
  })
    .replace(/\s+/gu, " ")
    .trim();
}

function applyOrganizerMergeEligibility(
  proposal: ModelProposal,
  snapshot: AssistanceMergeSnapshot,
): ModelProposal {
  const timezoneEligible =
    snapshot.fields.displayTimezone.provenance !== "organizer" &&
    snapshot.fields.deadline.provenance !== "organizer";
  const eligibilityEligible =
    snapshot.fields.eligibilityRules.provenance !== "organizer";
  return {
    ...proposal,
    ...(timezoneEligible
      ? {}
      : { timezone: { disposition: "absent" as const, value: null } }),
    ...(eligibilityEligible
      ? {}
      : { eligibilityRules: { disposition: "absent" as const, value: null } }),
  };
}
