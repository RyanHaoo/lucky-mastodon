import { digestCreationToken } from "@lucky-mastodon/db";
import type { Locale } from "@lucky-mastodon/i18n";
import {
  beginBoundMastodonOAuthAttempt,
  type CreationFlowRepository,
  type MastodonOAuthClient,
  type OAuthAttemptStore,
  type OAuthFailureCode,
  type OAuthStartResult,
} from "@/app/[locale]/create/[token]/create-flow";

export type RenewalFailureMessageKey =
  | "alreadyUsed"
  | "blocked"
  | "denied"
  | "expired"
  | "failed"
  | "identityMismatch"
  | "incompatible"
  | "notAvailable"
  | "restart";

export function classifyRenewalOAuthFailure(
  code: string | undefined,
): RenewalFailureMessageKey {
  switch (code as OAuthFailureCode | undefined) {
    case "renewal_expired":
      return "expired";
    case "renewal_already_used":
      return "alreadyUsed";
    case "instance_origin_blocked":
      return "blocked";
    case "oauth_denied":
      return "denied";
    case "author_mismatch":
    case "target_mismatch":
      return "identityMismatch";
    case "insufficient_scope":
      return "incompatible";
    case "invalid_state":
    case "browser_binding_mismatch":
      return "restart";
    case "invalid_link":
    case "renewal_not_available":
      return "notAvailable";
    default:
      return "failed";
  }
}

export type RenewalFlowState =
  | { status: "available"; organizerAcct: string }
  | {
      status: "not_available" | "expired" | "already_used" | "blocked";
    };

export async function loadRenewalFlow(input: {
  token: string;
  now: Date;
  repository: CreationFlowRepository;
  blockedMastodonOrigins?: ReadonlySet<string>;
}): Promise<RenewalFlowState> {
  const context =
    await input.repository.findAuthorizationRenewalContextByTokenDigest?.(
      digestCreationToken(input.token),
    );
  if (
    !context ||
    context.event.state !== "active" ||
    context.authorization.credentialState !== "active" ||
    !context.authorization.instanceOrigin ||
    !context.authorization.oauthRegistrationId ||
    context.link.oauthRegistrationId !==
      context.authorization.oauthRegistrationId ||
    context.registration?.instanceOrigin !==
      context.authorization.instanceOrigin ||
    context.registration.status !== "active" ||
    !context.organizer.canonicalActorUri ||
    !context.organizer.homeMastodonAccountId
  ) {
    return { status: "not_available" };
  }
  if (context.link.usedAt) return { status: "already_used" };
  if (
    context.link.expiresAt.getTime() <= input.now.getTime() ||
    context.event.deadlineAt.getTime() <= input.now.getTime()
  ) {
    return { status: "expired" };
  }
  if (input.blockedMastodonOrigins?.has(context.authorization.instanceOrigin)) {
    return { status: "blocked" };
  }
  return { status: "available", organizerAcct: context.organizer.acct };
}

export async function startMastodonRenewal(
  input: { renewalToken: string; locale: Locale; now: Date },
  dependencies: {
    repository: CreationFlowRepository;
    resolveOAuthClient: (input: {
      origin: string;
      oauthRegistrationId: string | null;
    }) => Promise<MastodonOAuthClient>;
    attempts: OAuthAttemptStore;
    blockedMastodonOrigins?: ReadonlySet<string>;
  },
): Promise<OAuthStartResult> {
  const redirectPath = `/${input.locale}/renew/${encodeURIComponent(
    input.renewalToken,
  )}`;
  const flow = await loadRenewalFlow({
    token: input.renewalToken,
    now: input.now,
    repository: dependencies.repository,
    blockedMastodonOrigins: dependencies.blockedMastodonOrigins,
  });
  if (flow.status !== "available") {
    return {
      ok: false,
      code:
        flow.status === "blocked"
          ? "instance_origin_blocked"
          : flow.status === "expired"
            ? "renewal_expired"
            : flow.status === "already_used"
              ? "renewal_already_used"
              : "renewal_not_available",
      redirectPath,
    };
  }
  const context =
    await dependencies.repository.findAuthorizationRenewalContextByTokenDigest?.(
      digestCreationToken(input.renewalToken),
    );
  if (
    !context?.authorization.instanceOrigin ||
    !context.authorization.oauthRegistrationId ||
    !context.organizer.canonicalActorUri ||
    !context.organizer.homeMastodonAccountId
  ) {
    return { ok: false, code: "renewal_not_available", redirectPath };
  }
  let oauthClient: MastodonOAuthClient;
  try {
    oauthClient = await dependencies.resolveOAuthClient({
      origin: context.authorization.instanceOrigin,
      oauthRegistrationId: context.authorization.oauthRegistrationId,
    });
  } catch {
    return { ok: false, code: "renewal_not_available", redirectPath };
  }
  return beginBoundMastodonOAuthAttempt({
    purpose: "renewal",
    subjectToken: input.renewalToken,
    subjectId: context.link.renewalLinkId,
    eventId: context.link.eventId,
    locale: input.locale,
    now: input.now,
    oauthClient,
    origin: context.authorization.instanceOrigin,
    oauthRegistrationId: context.authorization.oauthRegistrationId,
    canonicalActorUri: context.organizer.canonicalActorUri,
    expectedHomeMastodonAccountId: context.organizer.homeMastodonAccountId,
    attempts: dependencies.attempts,
  });
}
