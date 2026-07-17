import { describe, expect, it } from "vitest";
import * as database from "./index.js";

describe("@lucky-mastodon/db", () => {
  it("exposes its intentionally empty schema module", () => {
    expect(Object.keys(database)).toEqual([]);
  });
});
