import type { PublicGiveawayFailureMessages } from "@lucky-mastodon/i18n/web";
import { AlertCircle } from "lucide-react";
import type { OAuthFailureCode } from "./create-flow";

const oauthFailureKeys = {
  invalid_link: "invalidLink",
  instance_incompatible: "instanceIncompatible",
  instance_origin_invalid: "instanceUnsafe",
  instance_destination_unsafe: "instanceUnsafe",
  instance_redirect_rejected: "instanceUnsafe",
  instance_unreachable: "instanceUnavailable",
  instance_rate_limited: "instanceUnavailable",
  instance_temporarily_unavailable: "instanceTemporarilyUnavailable",
  authorization_temporarily_unavailable: "authorizationTemporarilyUnavailable",
  instance_response_invalid: "instanceMalformed",
  instance_target_unsupported: "instanceIncompatible",
  invalid_state: "invalidState",
  oauth_denied: "oauthDenied",
  oauth_exchange_failed: "oauthExchangeFailed",
  insufficient_scope: "insufficientScope",
  identity_mismatch: "authorMismatch",
  browser_binding_mismatch: "browserBindingMismatch",
  instance_origin_blocked: "instanceOriginBlocked",
  target_mismatch: "targetMismatch",
  renewal_not_available: "invalidLink",
  renewal_expired: "invalidLink",
  renewal_already_used: "invalidLink",
  renewal_failed: "oauthExchangeFailed",
} as const satisfies Record<
  OAuthFailureCode,
  keyof PublicGiveawayFailureMessages
>;

export function classifyCreationOAuthFailure(
  code: string | undefined,
): keyof PublicGiveawayFailureMessages | null {
  return code && code in oauthFailureKeys
    ? oauthFailureKeys[code as OAuthFailureCode]
    : null;
}

export function CreateFailureFeedback({
  title,
  message,
}: {
  title: string;
  message: string;
}) {
  return (
    <div
      aria-describedby="creation-feedback-description"
      aria-labelledby="creation-feedback-title"
      className="space-y-4 rounded-md border p-6"
      role="alert"
    >
      <AlertCircle aria-hidden="true" className="size-6 text-destructive" />
      <h1 className="text-xl font-semibold" id="creation-feedback-title">
        {title}
      </h1>
      <p
        className="leading-7 text-muted-foreground"
        id="creation-feedback-description"
      >
        {message}
      </p>
    </div>
  );
}
