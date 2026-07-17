import { defaultLocale, type Locale, locales } from "@lucky-mastodon/i18n";
import { getWebMessages } from "@lucky-mastodon/i18n/web";
import { hasLocale } from "next-intl";
import { getRequestConfig } from "next-intl/server";

export default getRequestConfig(async ({ requestLocale }) => {
  const requestedLocale = await requestLocale;
  const locale: Locale = hasLocale(locales, requestedLocale)
    ? requestedLocale
    : defaultLocale;

  return {
    locale,
    messages: getWebMessages(locale),
  };
});
