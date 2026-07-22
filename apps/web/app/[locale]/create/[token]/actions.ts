"use server";

import { randomUUID } from "node:crypto";

import type { Locale } from "@lucky-mastodon/i18n";
import { getWebMessages } from "@lucky-mastodon/i18n/web";
import { cookies } from "next/headers";
import { getPublicGiveawayWebRuntime } from "@/lib/public-giveaway-runtime";
import {
  type AssistanceActionResult,
  type AssistanceRequestInput,
  type ConfirmationActionState,
  confirmPublicGiveawayWithDependencies,
  requestGiveawayAssistanceWithDependencies,
  WEB_SESSION_COOKIE,
} from "./create-flow";

export async function requestGiveawayAssistance(
  token: string,
  request: AssistanceRequestInput,
): Promise<AssistanceActionResult> {
  const cookieStore = await cookies();
  const webRuntime = getPublicGiveawayWebRuntime();

  return requestGiveawayAssistanceWithDependencies(
    {
      token,
      sessionReference: cookieStore.get(WEB_SESSION_COOKIE)?.value,
      request,
      now: new Date(),
    },
    {
      repository: webRuntime.repository,
      pendingGrants: webRuntime.pendingGrants,
      modelConfiguration: webRuntime.modelServiceConfiguration,
    },
  );
}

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
      authorizationCheckLeadTimeMs: webRuntime.authorizationCheckLeadTimeMs,
      credentialEncryptionKey: webRuntime.credentialEncryptionKey,
      defaultTitle: getWebMessages(locale).PublicGiveaway.defaultTitle,
      createPublicId: () => randomUUID().replaceAll("-", ""),
      revalidatePendingGrant: webRuntime.revalidatePendingGrant,
      discardPendingGrant: webRuntime.discardPendingGrant,
      createPublicUrl: (publicId) =>
        `/${locale}/giveaways/${encodeURIComponent(publicId)}`,
    },
  );
}
