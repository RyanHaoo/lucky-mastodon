import { defaultLocale, type Locale, locales } from "@lucky-mastodon/i18n";
import { NextResponse } from "next/server";
import { OAUTH_ATTEMPT_COOKIE } from "@/app/[locale]/create/[token]/create-flow";
import { startMastodonRenewal } from "@/app/[locale]/renew/[token]/renewal-flow";
import { getPublicGiveawayWebRuntime } from "@/lib/public-giveaway-runtime";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<NextResponse> {
  const requestUrl = new URL(request.url);
  const requestedLocale = requestUrl.searchParams.get("locale");
  const locale: Locale = locales.includes(requestedLocale as Locale)
    ? (requestedLocale as Locale)
    : defaultLocale;
  const renewalToken = requestUrl.searchParams.get("renewalToken") ?? "";
  const webRuntime = getPublicGiveawayWebRuntime();
  const result = await startMastodonRenewal(
    { renewalToken, locale, now: new Date() },
    webRuntime,
  );
  if (!result.ok) {
    const redirect = new URL(result.redirectPath, webRuntime.appOrigin);
    redirect.searchParams.set("oauthError", result.code);
    return NextResponse.redirect(redirect);
  }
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
