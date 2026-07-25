import * as mastodon from "@lucky-mastodon/mastodon";
import { describe, expect, it } from "vitest";

describe("Mastodon package scaffold", () => {
  it("exports the public giveaway Mastodon boundary", () => {
    expect(mastodon.normalizeMastodonAccount).toBeTypeOf("function");
    expect(mastodon.classifyPublicGiveawayMention).toBeTypeOf("function");
    expect(mastodon.buildCreationLinkPublicationRequest).toBeTypeOf("function");
    expect(mastodon.MASTODON_EVENT_BASE_SCOPES).toEqual([
      "read:accounts",
      "read:blocks",
      "read:statuses",
    ]);
    expect(mastodon.MASTODON_EVENT_RESOLUTION_SCOPES).toEqual([
      "read:accounts",
      "read:blocks",
      "read:search",
      "read:statuses",
    ]);
  });
});
