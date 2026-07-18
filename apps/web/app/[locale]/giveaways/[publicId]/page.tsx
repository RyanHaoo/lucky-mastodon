import type { Locale } from "@lucky-mastodon/i18n";
import { getWebMessages } from "@lucky-mastodon/i18n/web";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { cache } from "react";
import { PublicGiveawayDetails } from "@/components/public-giveaway/public-details";
import { routing } from "@/i18n/routing";
import { getPublicGiveawayReadRuntime } from "@/lib/public-giveaway-runtime";
import { loadPublicGiveawayDetails } from "./public-details";

type PublicDetailsPageProps = Readonly<{
  params: Promise<{ locale: string; publicId: string }>;
}>;

const loadDetails = cache((publicId: string) =>
  loadPublicGiveawayDetails({
    publicId,
    source: getPublicGiveawayReadRuntime().source,
  }),
);

export async function generateMetadata({
  params,
}: PublicDetailsPageProps): Promise<Metadata> {
  const { locale, publicId } = await params;
  if (!hasLocale(routing.locales, locale)) return {};

  const timeline = await loadDetails(publicId);
  const common = getWebMessages(locale as Locale).Common;
  if (!timeline) return { title: common.brandName };

  const giveawayMessages = getWebMessages(locale as Locale).PublicGiveaway;
  return {
    title: `${timeline.title ?? giveawayMessages.defaultTitle} | ${common.brandName}`,
    description: getWebMessages(locale as Locale).PublicGiveaway.details
      .timelineDescription,
  };
}

export default async function PublicDetailsPage({
  params,
}: PublicDetailsPageProps) {
  const { locale, publicId } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const timeline = await loadDetails(publicId);
  if (!timeline) notFound();

  const giveawayMessages = getWebMessages(locale as Locale).PublicGiveaway;
  const messages = {
    defaultTitle: giveawayMessages.defaultTitle,
    ...giveawayMessages.details,
  };
  return (
    <PublicGiveawayDetails
      locale={locale}
      messages={messages}
      timeline={timeline}
    />
  );
}
