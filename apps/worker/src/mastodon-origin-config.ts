export function assertConfiguredMastodonOriginAllowed(
  mastodonOrigin: string,
  blockedMastodonOrigins: ReadonlySet<string>,
): void {
  if (blockedMastodonOrigins.has(mastodonOrigin)) {
    throw new Error(
      "MASTODON_ORIGIN must not be blocked by MASTODON_BLOCKED_ORIGINS.",
    );
  }
}
