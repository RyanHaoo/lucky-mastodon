import { describe, expect, it } from "vitest";
import { createSystemTestRemoteMastodonFetch } from "./system-test-remote-transport.js";

const validOptions = {
  enabled: true,
  appOrigin: "http://127.0.0.1:3000",
  botOrigin: "http://[::1]:3000",
  botApiOrigin: "http://localhost:4000",
  remoteOrigin: "https://organizer.other.test",
  transportOrigin: "http://localhost:4000",
} as const;

describe("system-test Mastodon transport guard", () => {
  it("stays disabled when no mapping is configured", () => {
    expect(
      createSystemTestRemoteMastodonFetch({
        ...validOptions,
        remoteOrigin: undefined,
        transportOrigin: undefined,
      }),
    ).toBeUndefined();
  });

  it("requires explicit test mode", () => {
    expect(() =>
      createSystemTestRemoteMastodonFetch({
        ...validOptions,
        enabled: false,
      }),
    ).toThrow("requires explicit test mode");
  });

  it.each([
    { remoteOrigin: undefined, transportOrigin: validOptions.transportOrigin },
    { remoteOrigin: validOptions.remoteOrigin, transportOrigin: undefined },
  ])("rejects an incomplete mapping: %o", (mapping) => {
    expect(() =>
      createSystemTestRemoteMastodonFetch({
        ...validOptions,
        ...mapping,
      }),
    ).toThrow("mapping is incomplete");
  });

  it.each([
    { appOrigin: "https://app.example" },
    { botOrigin: "https://bot.example" },
    { transportOrigin: "http://localhost:4001" },
  ])("rejects an unsafe harness binding: %o", (override) => {
    expect(() =>
      createSystemTestRemoteMastodonFetch({
        ...validOptions,
        ...override,
      }),
    ).toThrow("harness binding is invalid");
  });

  it("rejects requests for an origin other than the bound instance", async () => {
    const fetch = createSystemTestRemoteMastodonFetch(validOptions);

    await expect(
      fetch?.("https://different.example/api/v1/accounts/verify_credentials"),
    ).rejects.toThrow("origin mismatch");
  });
});
