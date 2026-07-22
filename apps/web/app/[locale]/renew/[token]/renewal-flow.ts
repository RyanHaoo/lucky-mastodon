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
  | "malformed"
  | "notAvailable"
  | "restart"
  | "unavailable"
  | "unsafe";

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
    case "instance_origin_invalid":
    case "instance_destination_unsafe":
    case "instance_redirect_rejected":
      return "unsafe";
    case "instance_unreachable":
    case "instance_rate_limited":
      return "unavailable";
    case "instance_response_invalid":
      return "malformed";
    case "oauth_denied":
      return "denied";
    case "identity_mismatch":
    case "target_mismatch":
      return "identityMismatch";
    case "instance_incompatible":
    case "instance_target_unsupported":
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
    await input.repository.findAuthorizationRenewalContextByTokenDigest(
      digestCreationToken(input.token),
    );
  if (
    !context ||
    context.event.state !== "active" ||
    context.authorization.credentialState !== "active" ||
    context.link.organizerAccountId !== context.organizer.accountId ||
    context.link.instanceConnectionId !==
      context.authorization.instanceConnectionId ||
    context.connection.instanceConnectionId !==
      context.authorization.instanceConnectionId ||
    context.connection.status !== "active"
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
  if (input.blockedMastodonOrigins?.has(context.connection.instanceOrigin)) {
    return { status: "blocked" };
  }
  return { status: "available", organizerAcct: context.organizer.acct };
}

export async function startMastodonRenewal(
  input: { renewalToken: string; locale: Locale; now: Date },
  dependencies: {
    repository: CreationFlowRepository;
    resolveInstanceOAuthClient: (
      instanceConnectionId: string,
    ) => Promise<MastodonOAuthClient>;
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
    await dependencies.repository.findAuthorizationRenewalContextByTokenDigest(
      digestCreationToken(input.renewalToken),
    );
  if (
    !context ||
    context.link.instanceConnectionId !==
      context.authorization.instanceConnectionId ||
    context.connection.instanceConnectionId !==
      context.authorization.instanceConnectionId ||
    context.connection.status !== "active"
  ) {
    return { ok: false, code: "renewal_not_available", redirectPath };
  }
  let oauthClient: MastodonOAuthClient;
  try {
    oauthClient = await dependencies.resolveInstanceOAuthClient(
      context.authorization.instanceConnectionId,
    );
    if (
      !oauthClient.origin ||
      new URL(oauthClient.origin).origin !== context.connection.instanceOrigin
    ) {
      throw new Error("Instance connection origin mismatch");
    }
  } catch {
    return { ok: false, code: "renewal_not_available", redirectPath };
  }
  const organizerRepresentation =
    await dependencies.repository.findAccountRepresentationForConnection({
      accountId: context.organizer.accountId,
      instanceConnectionId: context.authorization.instanceConnectionId,
    });
  if (
    !organizerRepresentation ||
    organizerRepresentation.account.accountId !== context.organizer.accountId
  ) {
    return { ok: false, code: "renewal_not_available", redirectPath };
  }
  return beginBoundMastodonOAuthAttempt({
    purpose: "renewal",
    subjectToken: input.renewalToken,
    renewalLinkId: context.link.renewalLinkId,
    eventId: context.link.eventId,
    locale: input.locale,
    now: input.now,
    oauthClient,
    origin: context.connection.instanceOrigin,
    instanceConnectionId: context.authorization.instanceConnectionId,
    organizerAccountId: context.organizer.accountId,
    canonicalActorUri: context.organizer.canonicalActorUri ?? null,
    expectedSourceMastodonAccountId:
      organizerRepresentation.representation.mastodonAccountId,
    attempts: dependencies.attempts,
  });
}
