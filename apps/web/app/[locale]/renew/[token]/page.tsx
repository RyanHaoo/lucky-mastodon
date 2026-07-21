import type { Locale } from "@lucky-mastodon/i18n";
import { getWebMessages } from "@lucky-mastodon/i18n/web";
import { AlertCircle, ArrowRight, KeyRound } from "lucide-react";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { routing } from "@/i18n/routing";
import { getPublicGiveawayWebRuntime } from "@/lib/public-giveaway-runtime";
import { classifyRenewalOAuthFailure, loadRenewalFlow } from "./renewal-flow";

type RenewalPageProps = Readonly<{
  params: Promise<{ locale: string; token: string }>;
  searchParams: Promise<{ oauthError?: string; renewalSuccess?: string }>;
}>;

export default async function RenewalPage({
  params,
  searchParams,
}: RenewalPageProps) {
  const [{ locale, token }, query] = await Promise.all([params, searchParams]);
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const typedLocale = locale as Locale;
  const messages = getWebMessages(typedLocale).PublicGiveaway.renewal;
  const runtime = getPublicGiveawayWebRuntime();
  const flow = await loadRenewalFlow({
    token,
    now: new Date(),
    repository: runtime.repository,
    blockedMastodonOrigins: runtime.blockedMastodonOrigins,
  });

  if (query.renewalSuccess === "1") {
    return (
      <Feedback title={messages.successTitle} message={messages.success} />
    );
  }
  if (flow.status !== "available") {
    const message =
      flow.status === "expired"
        ? messages.expired
        : flow.status === "already_used"
          ? messages.alreadyUsed
          : flow.status === "blocked"
            ? messages.blocked
            : query.oauthError
              ? messages[classifyRenewalOAuthFailure(query.oauthError)]
              : messages.notAvailable;
    return <Feedback title={messages.notAvailableTitle} message={message} />;
  }
  const queryString = new URLSearchParams({
    renewalToken: token,
    locale: typedLocale,
  });
  return (
    <main className="flex flex-1 justify-center px-5 py-10 sm:py-16">
      <section className="w-full max-w-xl space-y-6">
        <div className="flex size-10 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <KeyRound aria-hidden="true" className="size-5" />
        </div>
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold">{messages.title}</h1>
          <p className="leading-7 text-muted-foreground">
            {messages.description}
          </p>
        </div>
        <div className="border-l-2 pl-4 text-sm">
          <p className="text-muted-foreground">{messages.account}</p>
          <p className="font-medium">@{flow.organizerAcct}</p>
        </div>
        {query.oauthError ? (
          <p
            className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"
            role="alert"
          >
            {messages[classifyRenewalOAuthFailure(query.oauthError)]}
          </p>
        ) : null}
        <Button asChild size="lg">
          <a href={`/api/auth/mastodon/renew?${queryString.toString()}`}>
            {messages.cta}
            <ArrowRight aria-hidden="true" />
          </a>
        </Button>
      </section>
    </main>
  );
}

function Feedback({ title, message }: { title: string; message: string }) {
  return (
    <main className="flex flex-1 justify-center px-5 py-10 sm:py-16">
      <section
        className="w-full max-w-xl space-y-4 rounded-md border p-6"
        role="alert"
      >
        <AlertCircle aria-hidden="true" className="size-6 text-destructive" />
        <h1 className="text-xl font-semibold">{title}</h1>
        <p className="leading-7 text-muted-foreground">{message}</p>
      </section>
    </main>
  );
}
