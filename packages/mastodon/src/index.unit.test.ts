import * as mastodon from "@lucky-mastodon/mastodon";
import { describe, expect, it } from "vitest";

describe("Mastodon package scaffold", () => {
  it("exports the public giveaway Mastodon boundary", () => {
    expect(mastodon.normalizeMastodonAccount).toBeTypeOf("function");
    expect(mastodon.classifyPublicGiveawayMention).toBeTypeOf("function");
    expect(mastodon.buildCreationLinkPublicationRequest).toBeTypeOf("function");
  });
});
