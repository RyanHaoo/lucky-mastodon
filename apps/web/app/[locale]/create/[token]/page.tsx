import type { Locale } from "@lucky-mastodon/i18n";
import { getWebMessages } from "@lucky-mastodon/i18n/web";
import { ArrowRight, Gift } from "lucide-react";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { ConfirmationForm } from "@/components/public-giveaway/confirmation-form";
import { TargetPostPreview } from "@/components/public-giveaway/target-post-preview";
import { Button } from "@/components/ui/button";
import { routing } from "@/i18n/routing";
import { getPublicGiveawayWebRuntime } from "@/lib/public-giveaway-runtime";
import { buildTimezoneChoices } from "@/lib/timezones";
import { confirmPublicGiveaway, requestGiveawayAssistance } from "./actions";
import { loadCreationFlow, WEB_SESSION_COOKIE } from "./create-flow";
import {
  CreateFailureFeedback,
  classifyCreationOAuthFailure,
} from "./feedback";

type CreatePageProps = Readonly<{
  params: Promise<{ locale: string; token: string }>;
  searchParams: Promise<{ oauthError?: string }>;
}>;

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
  const oauthFailureKey = classifyCreationOAuthFailure(query.oauthError);
  const oauthError = oauthFailureKey
    ? messages.failures[oauthFailureKey]
    : undefined;

  if (
    flow.status === "invalid_link" ||
    flow.status === "pending_delivery" ||
    flow.status === "expired_link"
  ) {
    return (
      <CreateShell>
        <CreateFailureFeedback
          title={messages.failureTitle}
          message={
            oauthError ??
            (flow.status === "expired_link"
              ? messages.failures.expiredLink
              : messages.failures.invalidLink)
          }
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
        <section
          aria-describedby={
            oauthError
              ? "creation-authorization-description creation-oauth-error"
              : "creation-authorization-description"
          }
          aria-labelledby="creation-authorization-title"
          className="space-y-6"
        >
          <div className="flex size-10 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Gift aria-hidden="true" className="size-5" />
          </div>
          <div className="space-y-2">
            <h1
              className="text-2xl font-semibold"
              id="creation-authorization-title"
            >
              {messages.authorization.title}
            </h1>
            <p
              className="leading-7 text-muted-foreground"
              id="creation-authorization-description"
            >
              {messages.authorization.description}
            </p>
          </div>
          {oauthError ? (
            <p
              className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"
              id="creation-oauth-error"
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
        </section>
      </CreateShell>
    );
  }

  const action = confirmPublicGiveaway.bind(null, token, typedLocale);
  const reauthorizationUrl = `/api/auth/mastodon/start?${new URLSearchParams({
    creationToken: token,
    locale: typedLocale,
  }).toString()}`;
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
        initialValues={flow.initialValues}
        messages={messages.confirmation}
        reauthorizationUrl={reauthorizationUrl}
        targetPostPreview={
          <TargetPostPreview
            authorAcct={flow.organizer.acct}
            content={flow.targetPost.contentSnapshot}
            contentWarning={flow.targetPost.contentWarningSnapshot}
            contentWarningLabel={messages.confirmation.context.contentWarning}
            openLabel={messages.confirmation.context.targetPost}
            targetPostUrl={flow.targetPost.url}
            visibilityLabel={
              flow.targetPost.visibility === "unlisted"
                ? messages.confirmation.context.unlisted
                : messages.confirmation.context.public
            }
          />
        }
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
