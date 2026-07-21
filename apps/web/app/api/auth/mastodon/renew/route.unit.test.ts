import { beforeEach, describe, expect, it, vi } from "vitest";

const { getRuntime, startRenewal } = vi.hoisted(() => ({
  getRuntime: vi.fn(),
  startRenewal: vi.fn(),
}));

vi.mock("@/app/[locale]/create/[token]/create-flow", () => ({
  OAUTH_ATTEMPT_COOKIE: "lucky_oauth_attempt",
}));
vi.mock("@/app/[locale]/renew/[token]/renewal-flow", () => ({
  startMastodonRenewal: startRenewal,
}));
vi.mock("@/lib/public-giveaway-runtime", () => ({
  getPublicGiveawayWebRuntime: getRuntime,
}));

import { GET } from "./route";

describe("Mastodon OAuth renewal route", () => {
  beforeEach(() => {
    getRuntime.mockReturnValue({ appOrigin: "https://app.example" });
  });

  it("starts an event-bound renewal and binds the callback to the browser", async () => {
    startRenewal.mockResolvedValue({
      ok: true,
      authorizationUrl: "https://remote.example/oauth/authorize?state=state-1",
      browserNonce: "browser-nonce",
      expiresAt: new Date("2030-01-01T00:10:00.000Z"),
    });

    const response = await GET(
      new Request(
        "https://app.example/api/auth/mastodon/renew?renewalToken=token-1&locale=zh-CN",
      ),
    );

    expect(response.headers.get("location")).toBe(
      "https://remote.example/oauth/authorize?state=state-1",
    );
    expect(response.headers.get("set-cookie")).toContain(
      "lucky_oauth_attempt=browser-nonce",
    );
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
    expect(response.headers.get("set-cookie")).toContain("SameSite=lax");
    expect(response.headers.get("set-cookie")).toContain(
      "Path=/api/auth/mastodon/callback",
    );
    expect(startRenewal).toHaveBeenCalledWith(
      expect.objectContaining({ renewalToken: "token-1", locale: "zh-CN" }),
      expect.objectContaining({ appOrigin: "https://app.example" }),
    );
  });

  it("returns a recoverable localized redirect for an unavailable link", async () => {
    startRenewal.mockResolvedValue({
      ok: false,
      code: "renewal_expired",
      redirectPath: "/zh-CN/renew/token-1",
    });

    const response = await GET(
      new Request(
        "https://app.example/api/auth/mastodon/renew?renewalToken=token-1",
      ),
    );

    expect(response.headers.get("location")).toBe(
      "https://app.example/zh-CN/renew/token-1?oauthError=renewal_expired",
    );
  });
});
