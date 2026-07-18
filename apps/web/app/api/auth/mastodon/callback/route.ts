import { NextResponse } from "next/server";

import {
  completeMastodonOAuth,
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
      now: new Date(),
    },
    webRuntime,
  );

  const redirectUrl = new URL(result.redirectPath, webRuntime.appOrigin);
  if (!result.ok) {
    redirectUrl.searchParams.set("oauthError", result.code);
  }
  const response = NextResponse.redirect(redirectUrl);
  if (result.ok) {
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
