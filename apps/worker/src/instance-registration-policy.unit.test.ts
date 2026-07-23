import { describe, expect, it } from "vitest";
import {
  CONFIGURED_INSTANCE_REGISTRATION_VERSION,
  createInstanceRegistrationKey,
  DYNAMIC_INSTANCE_REGISTRATION_VERSION,
} from "./instance-registration-policy.js";

describe("instance registration policy", () => {
  it("advances only the configured policy version", () => {
    expect(CONFIGURED_INSTANCE_REGISTRATION_VERSION).toBe(
      "instance-connection-v2",
    );
    expect(DYNAMIC_INSTANCE_REGISTRATION_VERSION).toBe(
      "instance-connection-v1",
    );
  });

  it("binds registration keys to version and scopes", () => {
    const base = {
      origin: "https://social.example",
      credentialSource: "configured" as const,
      redirectUri: "https://app.example/api/auth/mastodon/callback",
      scopes: ["read:accounts", "read:statuses"],
    };

    expect(
      createInstanceRegistrationKey({
        ...base,
        registrationVersion: CONFIGURED_INSTANCE_REGISTRATION_VERSION,
      }),
    ).not.toBe(
      createInstanceRegistrationKey({
        ...base,
        registrationVersion: DYNAMIC_INSTANCE_REGISTRATION_VERSION,
      }),
    );
    expect(
      createInstanceRegistrationKey({
        ...base,
        registrationVersion: CONFIGURED_INSTANCE_REGISTRATION_VERSION,
      }),
    ).not.toBe(
      createInstanceRegistrationKey({
        ...base,
        scopes: [...base.scopes, "read:search"],
        registrationVersion: CONFIGURED_INSTANCE_REGISTRATION_VERSION,
      }),
    );
  });
});
