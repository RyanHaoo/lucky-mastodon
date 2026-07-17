import * as mastodon from "@lucky-mastodon/mastodon";
import { describe, expect, it } from "vitest";

describe("Mastodon package scaffold", () => {
  it("provides a resolvable public module without invented contracts", () => {
    expect(Object.keys(mastodon)).toEqual([]);
  });
});
