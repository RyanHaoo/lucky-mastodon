import type { Fetch } from "@atproto-labs/fetch-node";
import { describe, expect, it, vi } from "vitest";
import {
  assertConfiguredMastodonOriginAllowed,
  assertSameOriginRemoteRedirect,
  createSafeRemoteMastodonFetch,
  isRemoteIpHostnameAllowed,
  normalizeMastodonInstanceOrigin,
  normalizeRemoteMastodonOrigin,
  normalizeUniqueMastodonInstanceOrigins,
  parseBlockedMastodonOrigins,
  REMOTE_MASTODON_ORIGIN_ERROR_CODES,
  RemoteMastodonOriginError,
} from "./remote-origin-policy.js";

type FetchResponse = Awaited<ReturnType<Fetch>>;
const PlatformResponse = (
  globalThis as unknown as {
    readonly Response: new (
      body?: string,
      init?: { readonly headers?: Readonly<Record<string, string>> },
    ) => FetchResponse;
  }
).Response;

describe("remote Mastodon origin policy", () => {
  it("normalizes case, IDNA, a trailing dot, and the implicit HTTPS port", () => {
    expect(normalizeRemoteMastodonOrigin("https://SOCIAL.Example.:443/")).toBe(
      "https://social.example",
    );
    expect(normalizeRemoteMastodonOrigin("https://例子.测试")).toBe(
      "https://xn--fsqu00a.xn--0zwm56d",
    );
  });

  it.each([
    "http://social.example",
    "https://user@social.example",
    "https://social.example:8443",
    "https://social.example/path",
    "https://social.example?query=1",
    "https://social.example#fragment",
    "https://127.0.0.1",
    "https://[::1]",
  ])("rejects invalid origin %s", (origin) => {
    expect(() => normalizeRemoteMastodonOrigin(origin)).toThrow(
      RemoteMastodonOriginError,
    );
  });

  it("parses an open default and rejects normalized duplicates", () => {
    expect(parseBlockedMastodonOrigins(undefined)).toEqual(new Set());
    expect(
      parseBlockedMastodonOrigins("https://one.example, https://two.example,"),
    ).toEqual(new Set(["https://one.example", "https://two.example"]));
    expect(() =>
      parseBlockedMastodonOrigins(
        "https://ONE.example,https://one.example:443",
      ),
    ).toThrow("duplicate");
  });

  it("uses normalized instance origins as connection uniqueness keys", () => {
    expect(
      normalizeMastodonInstanceOrigin("https://SOCIAL.Example.:443/"),
    ).toBe("https://social.example");
    expect(() =>
      normalizeUniqueMastodonInstanceOrigins([
        "https://SOCIAL.example",
        "https://social.example:443/",
      ]),
    ).toThrow("unique after normalization");
  });

  it("rejects a configured Bot origin included in the blocklist", () => {
    const blocked = parseBlockedMastodonOrigins("https://SOCIAL.example");
    expect(() =>
      assertConfiguredMastodonOriginAllowed(
        "https://social.example:443/",
        blocked,
      ),
    ).toThrowError(
      expect.objectContaining({
        code: REMOTE_MASTODON_ORIGIN_ERROR_CODES.blocked,
      }),
    );
  });

  it.each([
    ["127.0.0.1", false],
    ["10.0.0.1", false],
    ["169.254.169.254", false],
    ["::1", false],
    ["::ffff:127.0.0.1", false],
    ["8.8.8.8", true],
  ] as const)("classifies IP hostname %s", (hostname, allowed) => {
    expect(isRemoteIpHostnameAllowed(hostname)).toBe(allowed);
  });

  it("accepts relative same-origin redirects and rejects cross-origin ones", () => {
    expect(
      assertSameOriginRemoteRedirect(
        "https://social.example/start",
        "/next",
        "https://social.example",
      ).href,
    ).toBe("https://social.example/next");
    expect(() =>
      assertSameOriginRemoteRedirect(
        "https://social.example/start",
        "https://other.example/next",
        "https://social.example",
      ),
    ).toThrowError(
      expect.objectContaining({
        code: REMOTE_MASTODON_ORIGIN_ERROR_CODES.crossOriginRedirect,
      }),
    );
  });

  it("requires explicit manual redirects and enforces response size", async () => {
    const transport = vi.fn().mockResolvedValue(
      new PlatformResponse("12345", {
        headers: { "content-type": "text/plain" },
      }),
    );
    const safeFetch = createSafeRemoteMastodonFetch({
      fetch: transport,
      responseMaxSize: 4,
    });

    const response = await safeFetch("https://social.example/resource", {
      redirect: "manual",
    });
    await expect(response.text()).rejects.toThrow();
    expect(transport).toHaveBeenCalledOnce();
  });
});
