import { describe, expect, it } from "vitest";
import { parseEventAuthorizationCheckLeadTimeMs } from "./event-authorization-config";

describe("parseEventAuthorizationCheckLeadTimeMs", () => {
  it.each([undefined, ""])("uses the 24-hour default for %j", (value) => {
    expect(parseEventAuthorizationCheckLeadTimeMs(value)).toBe(
      24 * 60 * 60 * 1_000,
    );
  });

  it("converts a custom whole-second lead time to milliseconds", () => {
    expect(parseEventAuthorizationCheckLeadTimeMs("3600")).toBe(
      60 * 60 * 1_000,
    );
  });

  it.each(["0", "-1", "1.5", "not-a-number", " 3600", "3600 ", "2147483648"])(
    "rejects invalid value %j",
    (value) => {
      expect(() => parseEventAuthorizationCheckLeadTimeMs(value)).toThrow(
        "EVENT_AUTHORIZATION_CHECK_LEAD_TIME_SECONDS must be a positive signed 32-bit integer.",
      );
    },
  );
});
