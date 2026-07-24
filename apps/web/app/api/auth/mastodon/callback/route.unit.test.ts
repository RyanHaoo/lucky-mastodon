import { beforeEach, describe, expect, it, vi } from "vitest";

const { completeOAuth, getRuntime } = vi.hoisted(() => ({
  completeOAuth: vi.fn(),
  getRuntime: vi.fn(),
}));

vi.mock("@/app/[locale]/create/[token]/create-flow", () => ({
  completeMastodonOAuth: completeOAuth,
  OAUTH_ATTEMPT_COOKIE: "lucky_oauth_attempt",
  WEB_SESSION_COOKIE: "lucky_session",
  WEB_SESSION_TTL_MS: 900_000,
}));
vi.mock("@/lib/public-giveaway-runtime", () => ({
  getPublicGiveawayWebRuntime: getRuntime,
}));

import { GET } from "./route";

describe("Mastodon OAuth callback route", () => {
  beforeEach(() => {
    getRuntime.mockReturnValue({ appOrigin: "https://app.example" });
  });

  it("sets the secure event session cookie after successful authorization", async () => {
    const expiresAt = new Date("2030-01-01T00:15:00.000Z");
    completeOAuth.mockResolvedValue({
      ok: true,
      redirectPath: "/zh-CN/create/token-1",
      sessionReference: "session-1",
      expiresAt,
    });

    const response = await GET(
      new Request(
        "https://app.example/api/auth/mastodon/callback?state=state-1&code=code-1",
        { headers: { cookie: "lucky_oauth_attempt=browser-nonce" } },
      ),
    );

    expect(response.headers.get("location")).toBe(
      "https://app.example/zh-CN/create/token-1",
    );
    expect(response.headers.get("set-cookie")).toContain(
      "lucky_session=session-1",
    );
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
    expect(response.headers.get("set-cookie")).toContain("Secure");
    expect(response.headers.get("set-cookie")).toContain("SameSite=lax");
    expect(response.headers.get("set-cookie")).toContain(
      "lucky_oauth_attempt=;",
    );
    expect(completeOAuth).toHaveBeenCalledWith(
      expect.objectContaining({
        state: "state-1",
        code: "code-1",
        error: undefined,
        browserNonce: "browser-nonce",
      }),
      expect.anything(),
    );
  });

  it("returns localized recoverable feedback without a session cookie", async () => {
    getRuntime.mockReturnValue({ appOrigin: "http://app.example" });
    completeOAuth.mockResolvedValue({
      ok: false,
      code: "authorization_denied",
      redirectPath: "/zh-CN/create/token-1",
    });

    const response = await GET(
      new Request(
        "http://app.example/api/auth/mastodon/callback?error=access_denied",
      ),
    );

    expect(response.headers.get("location")).toBe(
      "http://app.example/zh-CN/create/token-1?oauthError=authorization_denied",
    );
    expect(response.headers.get("set-cookie")).toContain(
      "lucky_oauth_attempt=;",
    );
    expect(completeOAuth).toHaveBeenCalledWith(
      expect.objectContaining({
        state: undefined,
        code: undefined,
        error: "access_denied",
      }),
      expect.anything(),
    );
  });

  it("returns to the same creation link after a temporary callback failure", async () => {
    completeOAuth.mockResolvedValue({
      ok: false,
      code: "authorization_temporarily_unavailable",
      redirectPath: "/zh-CN/create/token-1",
    });

    const response = await GET(
      new Request(
        "https://app.example/api/auth/mastodon/callback?state=state-1&code=code-1",
        { headers: { cookie: "lucky_oauth_attempt=browser-nonce" } },
      ),
    );

    expect(response.headers.get("location")).toBe(
      "https://app.example/zh-CN/create/token-1?oauthError=authorization_temporarily_unavailable",
    );
    expect(response.headers.get("set-cookie")).not.toContain("lucky_session=");
    expect(response.headers.get("set-cookie")).toContain(
      "lucky_oauth_attempt=;",
    );
  });

  it("clears the browser-bound attempt after a replay is refused", async () => {
    completeOAuth.mockResolvedValue({
      ok: false,
      code: "invalid_state",
      redirectPath: "/zh-CN/create/invalid",
    });

    const response = await GET(
      new Request(
        "https://app.example/api/auth/mastodon/callback?state=consumed-state&code=replayed-code",
        { headers: { cookie: "lucky_oauth_attempt=browser-nonce" } },
      ),
    );

    expect(response.headers.get("location")).toBe(
      "https://app.example/zh-CN/create/invalid?oauthError=invalid_state",
    );
    expect(response.headers.get("set-cookie")).toContain(
      "lucky_oauth_attempt=;",
    );
    expect(response.headers.get("set-cookie")).not.toContain("lucky_session=");
  });

  it("completes renewal without creating an event-session cookie", async () => {
    completeOAuth.mockResolvedValue({
      ok: true,
      redirectPath: "/zh-CN/renew/token-1?renewalSuccess=1",
      expiresAt: new Date("2030-01-01T00:00:00.000Z"),
    });

    const response = await GET(
      new Request(
        "https://app.example/api/auth/mastodon/callback?state=renew-state&code=renew-code",
        { headers: { cookie: "lucky_oauth_attempt=renew-browser-nonce" } },
      ),
    );

    expect(response.headers.get("location")).toBe(
      "https://app.example/zh-CN/renew/token-1?renewalSuccess=1",
    );
    expect(response.headers.get("set-cookie")).not.toContain("lucky_session=");
    expect(response.headers.get("set-cookie")).toContain(
      "lucky_oauth_attempt=;",
    );
  });
});
