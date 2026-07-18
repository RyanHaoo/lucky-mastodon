"use server";

import { randomUUID } from "node:crypto";

import type { Locale } from "@lucky-mastodon/i18n";
import { getWebMessages } from "@lucky-mastodon/i18n/web";
import { cookies } from "next/headers";
import { getPublicGiveawayWebRuntime } from "@/lib/public-giveaway-runtime";
import {
  type ConfirmationActionState,
  confirmPublicGiveawayWithDependencies,
  WEB_SESSION_COOKIE,
} from "./create-flow";

export async function confirmPublicGiveaway(
  token: string,
  locale: Locale,
  _previousState: ConfirmationActionState,
  formData: FormData,
): Promise<ConfirmationActionState> {
  const cookieStore = await cookies();
  const webRuntime = getPublicGiveawayWebRuntime();

  return confirmPublicGiveawayWithDependencies(
    {
      token,
      sessionReference: cookieStore.get(WEB_SESSION_COOKIE)?.value,
      formData,
      now: new Date(),
    },
    {
      repository: webRuntime.repository,
      pendingGrants: webRuntime.pendingGrants,
      credentialEncryptionKey: webRuntime.credentialEncryptionKey,
      defaultTitle: getWebMessages(locale).PublicGiveaway.defaultTitle,
      createPublicId: () => randomUUID().replaceAll("-", ""),
    },
  );
}
