import { describe, expect, it } from "vitest";
import { assertConfiguredMastodonOriginAllowed } from "./mastodon-origin-config.js";

describe("assertConfiguredMastodonOriginAllowed", () => {
  it("accepts an origin absent from the blocklist", () => {
    expect(() =>
      assertConfiguredMastodonOriginAllowed(
        "https://social.example",
        new Set(["https://other.example"]),
      ),
    ).not.toThrow();
  });

  it("rejects the configured Bot origin without exposing its value", () => {
    expect(() =>
      assertConfiguredMastodonOriginAllowed(
        "https://social.example",
        new Set(["https://social.example"]),
      ),
    ).toThrow(
      "MASTODON_ORIGIN must not be blocked by MASTODON_BLOCKED_ORIGINS.",
    );
  });
});
