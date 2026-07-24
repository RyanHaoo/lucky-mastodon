import { beforeEach, describe, expect, it, vi } from "vitest";

const { getRuntime, startOAuth } = vi.hoisted(() => ({
  getRuntime: vi.fn(),
  startOAuth: vi.fn(),
}));

vi.mock("@/app/[locale]/create/[token]/create-flow", () => ({
  OAUTH_ATTEMPT_COOKIE: "lucky_oauth_attempt",
  startMastodonOAuth: startOAuth,
}));
vi.mock("@/lib/public-giveaway-runtime", () => ({
  getPublicGiveawayWebRuntime: getRuntime,
}));

import { GET } from "./route";

describe("Mastodon OAuth start route", () => {
  beforeEach(() => {
    getRuntime.mockReturnValue({ appOrigin: "https://app.example" });
  });

  it("redirects supported locale requests to Mastodon authorization", async () => {
    startOAuth.mockResolvedValue({
      ok: true,
      authorizationUrl: "https://social.example/oauth/authorize?state=state-1",
      browserNonce: "browser-nonce",
      expiresAt: new Date("2030-01-01T00:10:00.000Z"),
    });

    const response = await GET(
      new Request(
        "https://app.example/api/auth/mastodon/start?creationToken=token-1&locale=zh-CN",
      ),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://social.example/oauth/authorize?state=state-1",
    );
    expect(response.headers.get("set-cookie")).toContain(
      "lucky_oauth_attempt=browser-nonce",
    );
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
    expect(response.headers.get("set-cookie")).toContain("SameSite=lax");
    expect(response.headers.get("set-cookie")).toContain(
      "Path=/api/auth/mastodon/callback",
    );
    expect(startOAuth).toHaveBeenCalledWith(
      expect.objectContaining({ creationToken: "token-1", locale: "zh-CN" }),
      expect.objectContaining({ appOrigin: "https://app.example" }),
    );
    expect(startOAuth.mock.calls[0]?.[0].now).toBeInstanceOf(Date);
  });

  it("uses the default locale and returns a recoverable creation redirect", async () => {
    startOAuth.mockResolvedValue({
      ok: false,
      code: "creation_link_invalid",
      redirectPath: "/zh-CN/create/token-1",
    });

    const response = await GET(
      new Request("https://app.example/api/auth/mastodon/start"),
    );

    expect(response.headers.get("location")).toBe(
      "https://app.example/zh-CN/create/token-1?oauthError=creation_link_invalid",
    );
    expect(startOAuth).toHaveBeenCalledWith(
      expect.objectContaining({ creationToken: "", locale: "zh-CN" }),
      expect.anything(),
    );
  });

  it("returns temporary guidance without creating an OAuth cookie", async () => {
    startOAuth.mockResolvedValue({
      ok: false,
      code: "instance_temporarily_unavailable",
      redirectPath: "/zh-CN/create/token-1",
    });

    const response = await GET(
      new Request(
        "https://app.example/api/auth/mastodon/start?creationToken=token-1&locale=zh-CN",
      ),
    );

    expect(response.headers.get("location")).toBe(
      "https://app.example/zh-CN/create/token-1?oauthError=instance_temporarily_unavailable",
    );
    expect(response.headers.get("set-cookie")).toBeNull();
  });
});
