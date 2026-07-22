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

export interface CapturedMastodonPublication {
  readonly id: string;
  readonly status: string;
  readonly inReplyToId: string | null;
  readonly visibility: MastodonVisibility;
  readonly idempotencyKey: string | null;
}

export interface MastodonScenarioSnapshot {
  readonly scenario: MastodonScenarioName;
  readonly organizerOrigin: MastodonOrganizerOrigin;
  readonly notificationEmissions: number;
  readonly publicationAttempts: number;
  readonly publications: readonly CapturedMastodonPublication[];
  readonly registrations: number;
  readonly revocations: number;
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
