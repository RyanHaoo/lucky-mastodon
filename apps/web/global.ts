import type { WebMessages } from "@lucky-mastodon/i18n/web";

import type { routing } from "@/i18n/routing";

declare module "next-intl" {
  interface AppConfig {
    Locale: (typeof routing.locales)[number];
    Messages: WebMessages;
  }
}
