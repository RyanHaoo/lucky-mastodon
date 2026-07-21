import { defaultLocale, type Locale, locales } from "@lucky-mastodon/i18n";
import { NextResponse } from "next/server";

import {
  OAUTH_ATTEMPT_COOKIE,
  startMastodonOAuth,
} from "@/app/[locale]/create/[token]/create-flow";
import { getPublicGiveawayWebRuntime } from "@/lib/public-giveaway-runtime";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<NextResponse> {
  const requestUrl = new URL(request.url);
  const creationToken = requestUrl.searchParams.get("creationToken") ?? "";
  const requestedLocale = requestUrl.searchParams.get("locale");
  const locale: Locale = locales.includes(requestedLocale as Locale)
    ? (requestedLocale as Locale)
    : defaultLocale;
  const webRuntime = getPublicGiveawayWebRuntime();

  const result = await startMastodonOAuth(
    { creationToken, locale, now: new Date() },
    webRuntime,
  );
  if (result.ok) {
    const response = NextResponse.redirect(result.authorizationUrl);
    response.cookies.set(OAUTH_ATTEMPT_COOKIE, result.browserNonce, {
      httpOnly: true,
      secure: webRuntime.appOrigin.startsWith("https://"),
      sameSite: "lax",
      path: "/api/auth/mastodon/callback",
      maxAge: 10 * 60,
      expires: result.expiresAt,
    });
    return response;
  }

  const redirectUrl = new URL(result.redirectPath, webRuntime.appOrigin);
  redirectUrl.searchParams.set("oauthError", result.code);
  return NextResponse.redirect(redirectUrl);
}
