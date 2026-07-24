import { describe, expect, it } from "vitest";
import { calculateRecoveryProbeAt } from "./public-giveaway-repositories.js";

const now = new Date("2026-07-18T04:00:00.000Z");

describe("PublicGiveawayRepository recovery policy", () => {
  it("uses a 30-to-120 second full-jitter recovery window without a retry limit", () => {
    expect(
      calculateRecoveryProbeAt({
        now,
        failureCount: 1,
        random: () => 0,
      }),
    ).toEqual(new Date("2026-07-18T04:00:30.000Z"));
    expect(
      calculateRecoveryProbeAt({
        now,
        failureCount: 200,
        random: () => 0.999_999,
      }).getTime(),
    ).toBeLessThanOrEqual(now.getTime() + 120_000);
  });

  it("honors a later server retry boundary", () => {
    const retryAfterAt = new Date("2026-07-18T04:05:00.000Z");
    expect(
      calculateRecoveryProbeAt({
        now,
        failureCount: 2,
        retryAfterAt,
        random: () => 0,
      }),
    ).toEqual(retryAfterAt);
  });
});
