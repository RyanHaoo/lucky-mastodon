import { describe, expect, it } from "vitest";
import * as database from "./index.js";

describe("@lucky-mastodon/db", () => {
  it("exports the public giveaway schema and repository boundary", () => {
    expect(database.accounts).toBeDefined();
    expect(database.publicGiveaways).toBeDefined();
    expect(database.PublicGiveawayRepository).toBeTypeOf("function");
  });
});
