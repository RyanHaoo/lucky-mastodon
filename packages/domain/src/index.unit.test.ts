import * as domain from "@lucky-mastodon/domain";
import { describe, expect, it } from "vitest";

describe("domain package scaffold", () => {
  it("provides a resolvable public module without invented contracts", () => {
    expect(Object.keys(domain)).toEqual([]);
  });
});
