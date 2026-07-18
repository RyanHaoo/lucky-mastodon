import { createHash, randomBytes, randomUUID } from "node:crypto";

import {
  createSessionReference as createOpaqueSessionReference,
  digestCreationToken,
  digestSessionReference,
  encryptCredential,
} from "@lucky-mastodon/db";
import {
  PUBLIC_GIVEAWAY_RESULT_CODES,
  validatePublicGiveawayDeadline,
  validateWinnerCount,
} from "@lucky-mastodon/domain";
import type { Locale } from "@lucky-mastodon/i18n";

export const WEB_SESSION_COOKIE = "lucky_mastodon_session";
export const REQUIRED_OAUTH_SCOPES = [
  "read:accounts",
  "read:statuses",
  "read:favourites",
  "read:blocks",
] as const;

const OAUTH_ATTEMPT_TTL_MS = 10 * 60 * 1_000;
const PENDING_GRANT_TTL_MS = 30 * 60 * 1_000;
export const WEB_SESSION_TTL_MS = 30 * 60 * 1_000;

interface CreationLinkView {
  creationLinkId: string;
  targetPostId: string;
  organizerAccountId: string;
  expiresAt: Date;
  usedAt: Date | null;
}

interface TargetPostView {
  targetPostId: string;
  instanceOrigin: string;
  mastodonStatusId: string;
  url: string;
  authorAccountId: string;
  contentSnapshot: string;
  visibility: string;
}

interface AccountView {
  accountId: string;
  instanceOrigin: string;
  mastodonAccountId: string;
  acct: string;
}

interface WebSessionView {
  organizerAccountId: string;
}

export interface CreationFlowRepository {
  findValidCreationLink(
    tokenDigest: string,
    now: Date,
  ): Promise<CreationLinkView | null>;
  findTargetPost(targetPostId: string): Promise<TargetPostView | null>;
  findAccount(accountId: string): Promise<AccountView | null>;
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
  createEventWithAuthorization(input: {
    creationLinkId: string;
    publicId: string;
    title?: string | null;
    deadlineAt: Date;
    displayTimezone: string;
    winnerCount: number;
    scopeSet: string[];
    encryptedCredential: string;
    closeTaskIdempotencyKey: string;
    eventPublicationTaskIdempotencyKey: string;
    now: Date;
  }): Promise<{ eventId: string; publicId: string }>;
}

export interface MastodonOAuthClient {
  createAuthorizationUrl(input: {
    state: string;
    codeChallenge: string;
    codeChallengeMethod: "S256";
    scopes: readonly string[];
  }): string;
  exchangeCode(input: {
    code: string;
    codeVerifier: string;
  }): Promise<{ accessToken: string; scopes: readonly string[] }>;
  verifyCredentials(accessToken: string): Promise<{ id: string }>;
}

interface OAuthAttempt {
  state: string;
  codeVerifier: string;
  creationToken: string;
  creationLinkId: string;
  locale: Locale;
  expiresAt: Date;
}

export interface OAuthAttemptStore {
  set(attempt: OAuthAttempt): void;
  consume(state: string, now: Date): OAuthAttempt | null;
}

export interface PendingOAuthGrant {
  creationLinkId: string;
  organizerAccountId: string;
  credential: string;
  scopes: readonly string[];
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
    consume(state, now) {
      const attempt = attempts.get(state);
      attempts.delete(state);
      if (!attempt || attempt.expiresAt.getTime() <= now.getTime()) {
        return null;
      }
      return attempt;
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
  | {
      status: "authorization_required";
      targetPost: TargetPostView;
      organizer: AccountView;
    }
  | {
      status: "confirmation";
      targetPost: TargetPostView;
      organizer: AccountView;
    };

export async function loadCreationFlow(input: {
  token: string;
  sessionReference?: string;
  now: Date;
  repository: CreationFlowRepository;
  pendingGrants: PendingGrantStore;
}): Promise<CreationFlowState> {
  const link = await findCreationLink(input.token, input.now, input.repository);
  if (!link) {
    return { status: "invalid_link" };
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
    return { status: "authorization_required", targetPost, organizer };
  }

  const session = await input.repository.findWebSession(
    digestSessionReference(input.sessionReference),
    input.now,
  );
  const grant = input.pendingGrants.get(input.sessionReference, input.now);
  if (
    !session ||
    !grant ||
    session.organizerAccountId !== link.organizerAccountId ||
    grant.organizerAccountId !== link.organizerAccountId ||
    grant.creationLinkId !== link.creationLinkId
  ) {
    return { status: "authorization_required", targetPost, organizer };
  }

  return { status: "confirmation", targetPost, organizer };
}

export type OAuthFailureCode =
  | "invalid_link"
  | "remote_organizer"
  | "invalid_state"
  | "oauth_denied"
  | "oauth_exchange_failed"
  | "insufficient_scope"
  | "author_mismatch";

export type OAuthStartResult =
  | { ok: true; authorizationUrl: string; state: string }
  | { ok: false; code: OAuthFailureCode; redirectPath: string };

export async function startMastodonOAuth(
  input: { creationToken: string; locale: Locale; now: Date },
  dependencies: {
    repository: CreationFlowRepository;
    oauthClient: MastodonOAuthClient;
    attempts: OAuthAttemptStore;
    mastodonOrigin: string;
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

  const targetPost = await dependencies.repository.findTargetPost(
    link.targetPostId,
  );
  if (
    !targetPost ||
    normalizeOrigin(targetPost.instanceOrigin) !==
      normalizeOrigin(dependencies.mastodonOrigin)
  ) {
    return { ok: false, code: "remote_organizer", redirectPath };
  }

  const state = randomBytes(32).toString("base64url");
  const codeVerifier = randomBytes(48).toString("base64url");
  const codeChallenge = createHash("sha256")
    .update(codeVerifier, "ascii")
    .digest("base64url");

  dependencies.attempts.set({
    state,
    codeVerifier,
    creationToken: input.creationToken,
    creationLinkId: link.creationLinkId,
    locale: input.locale,
    expiresAt: new Date(input.now.getTime() + OAUTH_ATTEMPT_TTL_MS),
  });

  return {
    ok: true,
    state,
    authorizationUrl: dependencies.oauthClient.createAuthorizationUrl({
      state,
      codeChallenge,
      codeChallengeMethod: "S256",
      scopes: REQUIRED_OAUTH_SCOPES,
    }),
  };
}

export type OAuthCallbackResult =
  | {
      ok: true;
      sessionReference: string;
      redirectPath: string;
      expiresAt: Date;
    }
  | { ok: false; code: OAuthFailureCode; redirectPath: string };

export async function completeMastodonOAuth(
  input: {
    state?: string;
    code?: string;
    error?: string;
    now: Date;
  },
  dependencies: {
    repository: CreationFlowRepository;
    oauthClient: MastodonOAuthClient;
    attempts: OAuthAttemptStore;
    pendingGrants: PendingGrantStore;
    createSessionReference?: () => string;
  },
): Promise<OAuthCallbackResult> {
  const attempt = input.state
    ? dependencies.attempts.consume(input.state, input.now)
    : null;
  if (!attempt) {
    return {
      ok: false,
      code: "invalid_state",
      redirectPath: "/zh-CN/create/invalid",
    };
  }

  const redirectPath = createRedirectPath(
    attempt.locale,
    attempt.creationToken,
  );
  if (input.error) {
    return { ok: false, code: "oauth_denied", redirectPath };
  }
  if (!input.code) {
    return { ok: false, code: "oauth_exchange_failed", redirectPath };
  }

  const link = await findCreationLink(
    attempt.creationToken,
    input.now,
    dependencies.repository,
  );
  if (!link || link.creationLinkId !== attempt.creationLinkId) {
    return { ok: false, code: "invalid_link", redirectPath };
  }

  let grant: Awaited<ReturnType<MastodonOAuthClient["exchangeCode"]>>;
  let identity: Awaited<ReturnType<MastodonOAuthClient["verifyCredentials"]>>;
  try {
    grant = await dependencies.oauthClient.exchangeCode({
      code: input.code,
      codeVerifier: attempt.codeVerifier,
    });
    identity = await dependencies.oauthClient.verifyCredentials(
      grant.accessToken,
    );
  } catch {
    return { ok: false, code: "oauth_exchange_failed", redirectPath };
  }

  if (!hasRequiredScopes(grant.scopes)) {
    return { ok: false, code: "insufficient_scope", redirectPath };
  }

  const organizer = await dependencies.repository.findAccount(
    link.organizerAccountId,
  );
  if (!organizer || identity.id !== organizer.mastodonAccountId) {
    return { ok: false, code: "author_mismatch", redirectPath };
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
    credential: grant.accessToken,
    scopes: [...grant.scopes],
    expiresAt: new Date(input.now.getTime() + PENDING_GRANT_TTL_MS),
  });

  return { ok: true, sessionReference, redirectPath, expiresAt };
}

export interface ConfirmationValues {
  title: string;
  deadline: string;
  displayTimezone: string;
  winnerCount: string;
}

export type ConfirmationErrorCode =
  | "deadline_too_soon"
  | "invalid_deadline"
  | "winner_count_out_of_range"
  | "unauthorized"
  | "invalid_link"
  | "unsupported_input"
  | "submission_failed";

export type ConfirmationActionState =
  | { status: "idle"; values: ConfirmationValues }
  | {
      status: "error";
      code: ConfirmationErrorCode;
      values: ConfirmationValues;
    }
  | { status: "success"; publicId: string };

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
    credentialEncryptionKey: string;
    defaultTitle?: string;
    createPublicId?: () => string;
  },
): Promise<ConfirmationActionState> {
  const values = readConfirmationValues(input.formData);
  const unsupportedInput = [...input.formData.keys()].some(
    (key) =>
      !key.startsWith("$ACTION_") &&
      ![
        "title",
        "deadline",
        "displayTimezone",
        "winnerCount",
        "eligibilityRule",
      ].includes(key),
  );
  if (
    unsupportedInput ||
    input.formData.get("eligibilityRule") !== "favorite_only"
  ) {
    return { status: "error", code: "unsupported_input", values };
  }

  const winnerCount = Number(values.winnerCount);
  const winnerCountValidation = validateWinnerCount(winnerCount);
  if (!winnerCountValidation.ok) {
    return {
      status: "error",
      code: "winner_count_out_of_range",
      values,
    };
  }

  const deadlineAt = parseZonedDateTime(
    values.deadline,
    values.displayTimezone,
  );
  if (!deadlineAt) {
    return { status: "error", code: "invalid_deadline", values };
  }
  const deadlineValidation = validatePublicGiveawayDeadline(
    deadlineAt,
    input.now,
  );
  if (!deadlineValidation.ok) {
    return {
      status: "error",
      code:
        deadlineValidation.code === PUBLIC_GIVEAWAY_RESULT_CODES.deadlineTooSoon
          ? "deadline_too_soon"
          : "invalid_deadline",
      values,
    };
  }

  if (!input.sessionReference) {
    return { status: "error", code: "unauthorized", values };
  }
  const link = await findCreationLink(
    input.token,
    input.now,
    dependencies.repository,
  );
  if (!link) {
    return { status: "error", code: "invalid_link", values };
  }
  const session = await dependencies.repository.findWebSession(
    digestSessionReference(input.sessionReference),
    input.now,
  );
  const grant = dependencies.pendingGrants.get(
    input.sessionReference,
    input.now,
  );
  if (
    !session ||
    !grant ||
    session.organizerAccountId !== link.organizerAccountId ||
    grant.organizerAccountId !== link.organizerAccountId ||
    grant.creationLinkId !== link.creationLinkId
  ) {
    return { status: "error", code: "unauthorized", values };
  }

  const encryptedCredential = JSON.stringify(
    encryptCredential(grant.credential, dependencies.credentialEncryptionKey),
  );
  const publicId = dependencies.createPublicId?.() ?? randomUUID();

  try {
    await dependencies.repository.createEventWithAuthorization({
      creationLinkId: link.creationLinkId,
      publicId,
      title: values.title.trim() || dependencies.defaultTitle || null,
      deadlineAt,
      displayTimezone: values.displayTimezone,
      winnerCount,
      scopeSet: [...grant.scopes],
      encryptedCredential,
      closeTaskIdempotencyKey: `close_public_giveaway:${link.creationLinkId}`,
      eventPublicationTaskIdempotencyKey: `publish_event_notification:${link.creationLinkId}`,
      now: input.now,
    });
  } catch (error) {
    return {
      status: "error",
      code:
        error instanceof Error && error.message === "CREATION_LINK_INVALID"
          ? "invalid_link"
          : "submission_failed",
      values,
    };
  }

  dependencies.pendingGrants.delete(input.sessionReference);
  return { status: "success", publicId };
}

function readConfirmationValues(formData: FormData): ConfirmationValues {
  return {
    title: readString(formData, "title"),
    deadline: readString(formData, "deadline"),
    displayTimezone: readString(formData, "displayTimezone"),
    winnerCount: readString(formData, "winnerCount"),
  };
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

function hasRequiredScopes(scopes: readonly string[]): boolean {
  const granted = new Set(
    scopes.flatMap((scope) => scope.split(/\s+/)).filter(Boolean),
  );
  return REQUIRED_OAUTH_SCOPES.every((scope) => granted.has(scope));
}

function parseZonedDateTime(value: string, timeZone: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match || !timeZone) return null;

  const parts = match.slice(1).map(Number);
  const [year, month, day, hour, minute] = parts;
  if (
    year === undefined ||
    month === undefined ||
    day === undefined ||
    hour === undefined ||
    minute === undefined
  ) {
    return null;
  }

  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    return null;
  }

  const wallTimeAsUtc = Date.UTC(year, month - 1, day, hour, minute);
  let candidate = wallTimeAsUtc;
  for (let iteration = 0; iteration < 2; iteration += 1) {
    const displayed = dateTimeParts(formatter, new Date(candidate));
    if (!displayed) return null;
    const displayedAsUtc = Date.UTC(
      displayed.year,
      displayed.month - 1,
      displayed.day,
      displayed.hour,
      displayed.minute,
    );
    candidate -= displayedAsUtc - wallTimeAsUtc;
  }

  const result = new Date(candidate);
  const verified = dateTimeParts(formatter, result);
  if (
    !verified ||
    verified.year !== year ||
    verified.month !== month ||
    verified.day !== day ||
    verified.hour !== hour ||
    verified.minute !== minute
  ) {
    return null;
  }
  return result;
}

function dateTimeParts(
  formatter: Intl.DateTimeFormat,
  value: Date,
): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
} | null {
  const parts = Object.fromEntries(
    formatter
      .formatToParts(value)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)]),
  );
  if (
    !Number.isInteger(parts.year) ||
    !Number.isInteger(parts.month) ||
    !Number.isInteger(parts.day) ||
    !Number.isInteger(parts.hour) ||
    !Number.isInteger(parts.minute)
  ) {
    return null;
  }
  return parts as {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
  };
}
