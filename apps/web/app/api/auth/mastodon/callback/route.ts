import { NextResponse } from "next/server";

import {
  completeMastodonOAuth,
  OAUTH_ATTEMPT_COOKIE,
  WEB_SESSION_COOKIE,
  WEB_SESSION_TTL_MS,
} from "@/app/[locale]/create/[token]/create-flow";
import { getPublicGiveawayWebRuntime } from "@/lib/public-giveaway-runtime";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<NextResponse> {
  const requestUrl = new URL(request.url);
  const webRuntime = getPublicGiveawayWebRuntime();
  const result = await completeMastodonOAuth(
    {
      state: requestUrl.searchParams.get("state") ?? undefined,
      code: requestUrl.searchParams.get("code") ?? undefined,
      error: requestUrl.searchParams.get("error") ?? undefined,
      browserNonce: readCookie(request, OAUTH_ATTEMPT_COOKIE),
      now: new Date(),
    },
    webRuntime,
  );

  const redirectUrl = new URL(result.redirectPath, webRuntime.appOrigin);
  if (!result.ok) {
    redirectUrl.searchParams.set("oauthError", result.code);
  }
  const response = NextResponse.redirect(redirectUrl);
  response.cookies.delete(OAUTH_ATTEMPT_COOKIE);
  if (result.ok && "sessionReference" in result) {
    response.cookies.set(WEB_SESSION_COOKIE, result.sessionReference, {
      httpOnly: true,
      secure: redirectUrl.protocol === "https:",
      sameSite: "lax",
      path: "/",
      maxAge: WEB_SESSION_TTL_MS / 1_000,
      expires: result.expiresAt,
    });
  }
  return response;
}

function readCookie(request: Request, name: string): string | undefined {
  const cookie = request.headers.get("cookie");
  if (!cookie) return undefined;
  for (const part of cookie.split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return decodeURIComponent(value.join("="));
  }
  return undefined;
}
