export const mastodonScenarioNames = [
  "supported-public",
  "supported-unlisted",
  "candidate-zero",
  "candidate-within-winner-count",
  "candidate-requires-randomness",
  "favorite-collection-failure",
  "publication-failure",
  "private-unsupported",
  "direct-unsupported",
  "actor-uri-missing",
  "status-mismatch",
  "authorization-invalid",
  "metadata-incompatible",
  "pkce-unsupported",
  "scope-unsupported",
  "oauth-denied",
  "response-malformed",
  "rate-limited",
  "outage",
  "cross-origin-redirect",
  "oauth-author-mismatch",
  "external-failure",
] as const;

export type MastodonScenarioName = (typeof mastodonScenarioNames)[number];

export const mastodonOrganizerOrigins = ["configured", "other"] as const;

export type MastodonOrganizerOrigin = (typeof mastodonOrganizerOrigins)[number];

export type MastodonVisibility = "public" | "unlisted" | "private" | "direct";

export const mastodonEngagementScenarioNames = [
  "favorite",
  "boost",
  "reply",
  "all-overlap",
  "limit-4095",
  "limit-4096",
  "reply-refresh",
  "reply-saturated",
] as const;

export type MastodonEngagementScenarioName =
  (typeof mastodonEngagementScenarioNames)[number];

export function isMastodonEngagementScenarioName(
  value: unknown,
): value is MastodonEngagementScenarioName {
  return (
    typeof value === "string" &&
    mastodonEngagementScenarioNames.some((scenario) => scenario === value)
  );
}

export const mastodonFaultPhases = [
  "stream_connect",
  "stream_active",
  "notification_list",
  "notification_read",
  "instance_metadata",
  "app_registration",
  "oauth_authorize",
  "oauth_token",
  "credential_verify",
  "target_search",
  "target_read",
  "block_page",
  "favorite_page",
  "boost_page",
  "reply_context",
  "publication",
  "publication_reconciliation",
  "token_revoke",
] as const;

export type MastodonFaultPhase = (typeof mastodonFaultPhases)[number];

export const mastodonFaultKinds = [
  "timeout",
  "connection_reset",
  "disconnect",
  "maintenance",
  "rate_limit",
  "accepted_then_lost",
  "permanent_rejection",
  "partial_page",
  "idempotency_expired",
  "oversized_response",
] as const;

export type MastodonFaultKind = (typeof mastodonFaultKinds)[number];

export const mastodonFaultFamilies = [
  "bot_notifications",
  "bot_publication",
  "organizer_setup",
  "organizer_authorization",
  "organizer_freeze",
] as const;

export type MastodonFaultFamily = (typeof mastodonFaultFamilies)[number];

export interface MastodonFaultConfiguration {
  readonly origin: MastodonOrganizerOrigin;
  readonly phase: MastodonFaultPhase;
  readonly kind: MastodonFaultKind;
  readonly remaining?: number;
  readonly delayMs?: number;
  readonly retryAfterSeconds?: number;
  readonly cursor?: string | null;
}

export interface MastodonFaultSnapshot extends MastodonFaultConfiguration {
  readonly family: MastodonFaultFamily;
  readonly hits: number;
}

export interface CapturedMastodonPublication {
  readonly id: string;
  readonly createdAt: string;
  readonly status: string;
  readonly inReplyToId: string | null;
  readonly visibility: MastodonVisibility;
  readonly idempotencyKey: string | null;
}

export interface MastodonScenarioSnapshot {
  readonly scenario: MastodonScenarioName;
  readonly engagementScenario: MastodonEngagementScenarioName;
  readonly organizerOrigin: MastodonOrganizerOrigin;
  readonly notificationEmissions: number;
  readonly favoritePageReads: number;
  readonly boostPageReads: number;
  readonly replyContextReads: number;
  readonly replyRefreshPending: boolean;
  readonly publicationAttempts: number;
  readonly publications: readonly CapturedMastodonPublication[];
  readonly registrations: number;
  readonly revocations: number;
  readonly faults: readonly MastodonFaultSnapshot[];
}

export function isMastodonOrganizerOrigin(
  value: unknown,
): value is MastodonOrganizerOrigin {
  return (
    typeof value === "string" &&
    mastodonOrganizerOrigins.some((origin) => origin === value)
  );
}

export function isMastodonScenarioName(
  value: unknown,
): value is MastodonScenarioName {
  return (
    typeof value === "string" &&
    mastodonScenarioNames.some((scenario) => scenario === value)
  );
}

export function isMastodonFaultPhase(
  value: unknown,
): value is MastodonFaultPhase {
  return (
    typeof value === "string" &&
    mastodonFaultPhases.some((phase) => phase === value)
  );
}

export function isMastodonFaultKind(
  value: unknown,
): value is MastodonFaultKind {
  return (
    typeof value === "string" &&
    mastodonFaultKinds.some((kind) => kind === value)
  );
}

export function isMastodonFaultConfiguration(
  value: unknown,
): value is MastodonFaultConfiguration {
  if (typeof value !== "object" || value === null) return false;
  const input = value as Record<string, unknown>;
  if (
    !isMastodonOrganizerOrigin(input.origin) ||
    !isMastodonFaultPhase(input.phase) ||
    !isMastodonFaultKind(input.kind) ||
    (input.remaining !== undefined &&
      (!Number.isSafeInteger(input.remaining) ||
        (input.remaining as number) <= 0)) ||
    (input.delayMs !== undefined &&
      (!Number.isSafeInteger(input.delayMs) ||
        (input.delayMs as number) < 0 ||
        (input.delayMs as number) > 60_000)) ||
    (input.retryAfterSeconds !== undefined &&
      (!Number.isSafeInteger(input.retryAfterSeconds) ||
        (input.retryAfterSeconds as number) <= 0)) ||
    (input.cursor !== undefined &&
      input.cursor !== null &&
      typeof input.cursor !== "string")
  ) {
    return false;
  }
  if (input.delayMs !== undefined && input.kind !== "timeout") return false;
  if (input.retryAfterSeconds !== undefined && input.kind !== "rate_limit") {
    return false;
  }
  if (
    (input.kind === "accepted_then_lost" ||
      input.kind === "idempotency_expired") &&
    input.phase !== "publication"
  ) {
    return false;
  }
  if (
    input.kind === "disconnect" &&
    input.phase !== "stream_connect" &&
    input.phase !== "stream_active"
  ) {
    return false;
  }
  if (
    input.kind === "oversized_response" &&
    input.phase !== "boost_page" &&
    input.phase !== "reply_context"
  ) {
    return false;
  }
  const pagedPhases: readonly MastodonFaultPhase[] = [
    "notification_list",
    "block_page",
    "favorite_page",
    "boost_page",
    "publication_reconciliation",
  ];
  if (
    (input.kind === "partial_page" || input.cursor !== undefined) &&
    !pagedPhases.includes(input.phase)
  ) {
    return false;
  }
  return true;
}

export function mastodonFaultFamilyForPhase(
  phase: MastodonFaultPhase,
): MastodonFaultFamily {
  switch (phase) {
    case "stream_connect":
    case "stream_active":
    case "notification_list":
    case "notification_read":
      return "bot_notifications";
    case "publication":
    case "publication_reconciliation":
      return "bot_publication";
    case "instance_metadata":
    case "app_registration":
      return "organizer_setup";
    case "oauth_authorize":
    case "oauth_token":
    case "credential_verify":
    case "target_search":
    case "token_revoke":
      return "organizer_authorization";
    case "target_read":
    case "block_page":
    case "favorite_page":
    case "boost_page":
    case "reply_context":
      return "organizer_freeze";
  }
}

export const modelScenarioNames = [
  "complete",
  "partial",
  "empty",
  "malformed",
  "auth-failure",
  "rate-limited",
  "rejected",
  "server-failure",
  "delayed",
] as const;

export type ModelScenarioName = (typeof modelScenarioNames)[number];

export interface ModelScenarioSnapshot {
  readonly scenario: ModelScenarioName;
  readonly delayMs: number;
  readonly requestCount: number;
  readonly invalidEnvelopeCount: number;
}

export function isModelScenarioName(
  value: unknown,
): value is ModelScenarioName {
  return (
    typeof value === "string" &&
    modelScenarioNames.some((scenario) => scenario === value)
  );
}
