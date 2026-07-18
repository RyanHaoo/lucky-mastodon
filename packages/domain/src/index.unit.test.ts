import * as domain from "@lucky-mastodon/domain";
import { describe, expect, it } from "vitest";

describe("domain package", () => {
  it("exports public giveaway rules through the package boundary", () => {
    expect(domain.PUBLIC_GIVEAWAY_STATES).toContain("active");
    expect(domain.validateWinnerCount).toBeTypeOf("function");
  });
});
