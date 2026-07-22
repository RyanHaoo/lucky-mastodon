import type { Locale } from "@lucky-mastodon/i18n";
import { getWebMessages } from "@lucky-mastodon/i18n/web";
import { AlertCircle, ArrowRight, Gift } from "lucide-react";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { ConfirmationForm } from "@/components/public-giveaway/confirmation-form";
import { Button } from "@/components/ui/button";
import { routing } from "@/i18n/routing";
import { getPublicGiveawayWebRuntime } from "@/lib/public-giveaway-runtime";
import { buildTimezoneChoices } from "@/lib/timezones";
import { confirmPublicGiveaway, requestGiveawayAssistance } from "./actions";
import {
  loadCreationFlow,
  type OAuthFailureCode,
  WEB_SESSION_COOKIE,
} from "./create-flow";

type CreatePageProps = Readonly<{
  params: Promise<{ locale: string; token: string }>;
  searchParams: Promise<{ oauthError?: string }>;
}>;

const oauthFailureKeys = {
  invalid_link: "invalidLink",
  instance_incompatible: "instanceIncompatible",
  invalid_state: "invalidState",
  oauth_denied: "oauthDenied",
  oauth_exchange_failed: "oauthExchangeFailed",
  insufficient_scope: "insufficientScope",
  author_mismatch: "authorMismatch",
  browser_binding_mismatch: "browserBindingMismatch",
  instance_origin_blocked: "instanceOriginBlocked",
  target_mismatch: "targetMismatch",
  renewal_not_available: "invalidLink",
  renewal_expired: "invalidLink",
  renewal_already_used: "invalidLink",
  renewal_failed: "oauthExchangeFailed",
} as const satisfies Record<OAuthFailureCode, string>;

export default async function CreatePage({
  params,
  searchParams,
}: CreatePageProps) {
  const [{ locale, token }, query, cookieStore] = await Promise.all([
    params,
    searchParams,
    cookies(),
  ]);
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const typedLocale = locale as Locale;
  const messages = getWebMessages(typedLocale).PublicGiveaway;
  const webRuntime = getPublicGiveawayWebRuntime();
  const flow = await loadCreationFlow({
    token,
    sessionReference: cookieStore.get(WEB_SESSION_COOKIE)?.value,
    now: new Date(),
    repository: webRuntime.repository,
    pendingGrants: webRuntime.pendingGrants,
  });
  const oauthError = isOAuthFailureCode(query.oauthError)
    ? messages.failures[oauthFailureKeys[query.oauthError]]
    : undefined;

  if (flow.status === "invalid_link") {
    return (
      <CreateShell>
        <Feedback
          title={messages.failureTitle}
          message={oauthError ?? messages.failures.invalidLink}
        />
      </CreateShell>
    );
  }

  if (flow.status === "authorization_required") {
    const startUrl = new URLSearchParams({
      creationToken: token,
      locale: typedLocale,
    });
    return (
      <CreateShell>
        <div className="space-y-6">
          <div className="flex size-10 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Gift aria-hidden="true" className="size-5" />
          </div>
          <div className="space-y-2">
            <h1 className="text-2xl font-semibold">
              {messages.authorization.title}
            </h1>
            <p className="leading-7 text-muted-foreground">
              {messages.authorization.description}
            </p>
          </div>
          {oauthError ? (
            <p
              className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"
              role="alert"
            >
              {oauthError}
            </p>
          ) : null}
          <div className="border-l-2 pl-4 text-sm">
            <p className="font-medium">@{flow.organizer.acct}</p>
            <a
              className="break-all text-muted-foreground underline underline-offset-4"
              href={flow.targetPost.url}
            >
              {messages.authorization.targetPost}
            </a>
          </div>
          <Button asChild size="lg">
            <a href={`/api/auth/mastodon/start?${startUrl.toString()}`}>
              {messages.authorization.cta}
              <ArrowRight aria-hidden="true" />
            </a>
          </Button>
        </div>
      </CreateShell>
    );
  }

  const action = confirmPublicGiveaway.bind(null, token, typedLocale);
  const assistanceAction = requestGiveawayAssistance.bind(null, token);
  const assistance = flow.creationLinkUsed
    ? { state: "unavailable" as const }
    : webRuntime.modelAssistance.state === "enabled"
      ? {
          state: "enabled" as const,
          remainingAttempts: Math.max(
            0,
            webRuntime.modelAssistance.maxRequestsPerCreationLink -
              flow.aiAssistanceAttemptCount,
          ),
          timeoutMs: webRuntime.modelAssistance.timeoutMs,
        }
      : { state: webRuntime.modelAssistance.state };
  return (
    <CreateShell wide>
      <ConfirmationForm
        action={action}
        assistance={assistance}
        assistanceAction={assistanceAction}
        context={{
          organizerAcct: flow.organizer.acct,
          targetPostUrl: flow.targetPost.url,
          visibility:
            flow.targetPost.visibility === "unlisted" ? "unlisted" : "public",
        }}
        messages={messages.confirmation}
        timezoneChoices={buildTimezoneChoices()}
      />
    </CreateShell>
  );
}

function CreateShell({
  children,
  wide = false,
}: {
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <main className="flex flex-1 justify-center px-5 py-10 sm:py-16">
      <section className={wide ? "w-full max-w-3xl" : "w-full max-w-xl"}>
        {children}
      </section>
    </main>
  );
}

function Feedback({ title, message }: { title: string; message: string }) {
  return (
    <div className="space-y-4 rounded-md border p-6" role="alert">
      <AlertCircle aria-hidden="true" className="size-6 text-destructive" />
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="leading-7 text-muted-foreground">{message}</p>
    </div>
  );
}

function isOAuthFailureCode(
  value: string | undefined,
): value is OAuthFailureCode {
  return value !== undefined && value in oauthFailureKeys;
}
