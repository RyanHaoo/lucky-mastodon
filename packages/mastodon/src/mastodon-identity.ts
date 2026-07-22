import { normalizeCanonicalMastodonUri } from "./public-giveaway-core.js";
import { normalizeMastodonInstanceOrigin } from "./remote-origin-policy.js";

export type MastodonIdentityKind = "account" | "status";

export interface MastodonIdentityBinding {
  readonly canonicalUri: string | null;
  readonly fallbackIdentityKey: string;
}

function requireIdentityPart(value: string, fieldName: string): string {
  const normalized = value.trim();
  if (normalized.length === 0) {
    throw new TypeError(`${fieldName} must not be empty`);
  }
  if (/\s/.test(normalized)) {
    throw new TypeError(`${fieldName} must not contain whitespace`);
  }
  return normalized;
}

export function buildMastodonFallbackIdentityKey(
  kind: MastodonIdentityKind,
  instanceOrigin: string,
  mastodonId: string,
): string {
  return `mastodon-${kind}:${normalizeMastodonInstanceOrigin(instanceOrigin)}:${requireIdentityPart(
    mastodonId,
    `Mastodon ${kind} id`,
  )}`;
}

export function buildMastodonAccountFallbackIdentityKey(
  instanceOrigin: string,
  mastodonAccountId: string,
): string {
  return buildMastodonFallbackIdentityKey(
    "account",
    instanceOrigin,
    mastodonAccountId,
  );
}

export function buildMastodonStatusFallbackIdentityKey(
  instanceOrigin: string,
  mastodonStatusId: string,
): string {
  return buildMastodonFallbackIdentityKey(
    "status",
    instanceOrigin,
    mastodonStatusId,
  );
}

export function canonicalOrFallbackMastodonIdentity(
  binding: MastodonIdentityBinding,
): string {
  return binding.canonicalUri === null
    ? requireIdentityPart(binding.fallbackIdentityKey, "Fallback identity key")
    : normalizeCanonicalMastodonUri(binding.canonicalUri);
}

export function attachCanonicalMastodonIdentity(
  existingCanonicalUri: string | null,
  observedCanonicalUri: string | null,
  fieldName: string = "Canonical Mastodon URI",
): string | null {
  const existing =
    existingCanonicalUri === null
      ? null
      : normalizeCanonicalMastodonUri(existingCanonicalUri, fieldName);
  const observed =
    observedCanonicalUri === null
      ? null
      : normalizeCanonicalMastodonUri(observedCanonicalUri, fieldName);

  if (existing !== null && observed !== null && existing !== observed) {
    throw new TypeError(`${fieldName} cannot be rebound`);
  }
  return existing ?? observed;
}
