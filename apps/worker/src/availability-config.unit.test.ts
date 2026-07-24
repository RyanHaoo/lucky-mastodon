import { describe, expect, it } from "vitest";
import {
  CREATION_LINK_VALIDITY_SECONDS_DEFAULT,
  FREEZE_RECOVERY_WINDOW_SECONDS_DEFAULT,
  parseAvailabilityConfig,
} from "./availability-config.js";

const variables = [
  {
    defaultValue: CREATION_LINK_VALIDITY_SECONDS_DEFAULT,
    name: "CREATION_LINK_VALIDITY_SECONDS",
    read: (environment: Readonly<Record<string, string | undefined>>) =>
      parseAvailabilityConfig(environment).creationLinkValiditySeconds,
  },
  {
    defaultValue: FREEZE_RECOVERY_WINDOW_SECONDS_DEFAULT,
    name: "FREEZE_RECOVERY_WINDOW_SECONDS",
    read: (environment: Readonly<Record<string, string | undefined>>) =>
      parseAvailabilityConfig(environment).freezeRecoveryWindowSeconds,
  },
] as const;

describe("parseAvailabilityConfig", () => {
  it("uses the documented defaults only when values are absent", () => {
    expect(parseAvailabilityConfig({})).toEqual({
      creationLinkValiditySeconds: 172_800,
      freezeRecoveryWindowSeconds: 86_400,
    });
  });

  for (const variable of variables) {
    it(`parses ASCII whitespace and a valid ${variable.name} override`, () => {
      expect(variable.read({ [variable.name]: " \t172801\r\n" })).toBe(172_801);
    });

    it(`accepts the signed PostgreSQL integer ceiling for ${variable.name}`, () => {
      expect(variable.read({ [variable.name]: "2147483647" })).toBe(
        2_147_483_647,
      );
    });

    it.each(["", " ", "\t\r\n"])(
      `rejects an explicitly empty ${variable.name} value %#`,
      (value) => {
        expect(() => variable.read({ [variable.name]: value })).toThrow(
          `${variable.name} must not be empty.`,
        );
      },
    );

    it.each(["-1", "+1", "1.5", "1e3", "1_000", "１２", "1\u00a0"])(
      `rejects non-decimal syntax for ${variable.name}: case %#`,
      (value) => {
        expect(() => variable.read({ [variable.name]: value })).toThrow(
          `${variable.name} must contain base-10 digits only.`,
        );
      },
    );

    it(`rejects zero for ${variable.name}`, () => {
      expect(() => variable.read({ [variable.name]: "0" })).toThrow(
        `${variable.name} must be greater than zero.`,
      );
    });

    it(`rejects overflow for ${variable.name}`, () => {
      expect(() => variable.read({ [variable.name]: "2147483648" })).toThrow(
        `${variable.name} must not exceed 2147483647.`,
      );
    });

    it(`does not include the invalid ${variable.name} value in its error`, () => {
      const invalidValue = "do-not-log-this-value";

      expect(() =>
        variable.read({ [variable.name]: invalidValue }),
      ).toThrowError(
        new Error(`${variable.name} must contain base-10 digits only.`),
      );
    });

    it(`retains the ${variable.name} default when only the other value is configured`, () => {
      const otherName =
        variable.name === "CREATION_LINK_VALIDITY_SECONDS"
          ? "FREEZE_RECOVERY_WINDOW_SECONDS"
          : "CREATION_LINK_VALIDITY_SECONDS";

      expect(variable.read({ [otherName]: "1" })).toBe(variable.defaultValue);
    });
  }
});
