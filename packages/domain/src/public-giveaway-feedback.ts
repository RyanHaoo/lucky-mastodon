import {
  isRetryableMastodonInstanceResultCode,
  MASTODON_INSTANCE_RESULT_CODES,
  type MastodonInstanceResultCode,
} from "./public-giveaway-core.js";

export const PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS = {
  privateEvent: "private_event",
  directMention: "direct_mention",
  unsupportedInstance: "unsupported_instance",
  boostEligibility: "boost_eligibility",
  editing: "editing",
  cancellation: "cancellation",
  llmParsing: "llm_parsing",
} as const;

export type PublicGiveawayUnsupportedClassification =
  (typeof PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS)[keyof typeof PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS];

export const PUBLIC_GIVEAWAY_UNSUPPORTED_FEEDBACK_CODES = {
  privateEvent: "unsupported_private_event",
  directMention: "unsupported_direct_mention",
  unsupportedInstance: "unsupported_instance",
  boostEligibility: "unsupported_boost_eligibility",
  editing: "unsupported_editing",
  cancellation: "unsupported_cancellation",
  llmParsing: "unsupported_llm_parsing",
} as const;

export type PublicGiveawayUnsupportedFeedbackCode =
  (typeof PUBLIC_GIVEAWAY_UNSUPPORTED_FEEDBACK_CODES)[keyof typeof PUBLIC_GIVEAWAY_UNSUPPORTED_FEEDBACK_CODES];

export type PublicGiveawayUnsupportedMessageKey =
  | "unsupportedPrivateEvent"
  | "unsupportedDirectMention"
  | "unsupportedInstance"
  | "unsupportedBoostEligibility"
  | "unsupportedEditing"
  | "unsupportedCancellation"
  | "unsupportedLlmParsing";

export interface PublicGiveawayUnsupportedFeedback {
  readonly classification: PublicGiveawayUnsupportedClassification;
  readonly code: PublicGiveawayUnsupportedFeedbackCode;
  readonly messageKey: PublicGiveawayUnsupportedMessageKey;
}

export type MastodonInstanceFeedbackMessageKey =
  | "instanceBlocked"
  | "instanceDenied"
  | "instanceIdentityMismatch"
  | "instanceIncompatible"
  | "instanceMalformed"
  | "instanceUnsafe"
  | "instanceUnavailable";

export type MastodonInstanceRecoveryAction =
  | "contact_operator"
  | "repost"
  | "restart"
  | "retry";

export interface MastodonInstanceFeedback {
  readonly code: MastodonInstanceResultCode;
  readonly messageKey: MastodonInstanceFeedbackMessageKey;
  readonly recoveryAction: MastodonInstanceRecoveryAction;
  readonly retryable: boolean;
}

export type BotPublicationFailureDecision = "defer" | "reconcile" | "reject";

export function decideBotPublicationFailure(
  classification:
    | "recoverable_definite"
    | "recoverable_ambiguous"
    | "permanent",
): BotPublicationFailureDecision {
  if (classification === "recoverable_ambiguous") return "reconcile";
  if (classification === "recoverable_definite") return "defer";
  return "reject";
}

const instanceFeedbackByCode: Readonly<
  Record<
    MastodonInstanceResultCode,
    Omit<MastodonInstanceFeedback, "code" | "retryable">
  >
> = {
  [MASTODON_INSTANCE_RESULT_CODES.appRegistrationFailed]: {
    messageKey: "instanceIncompatible",
    recoveryAction: "contact_operator",
  },
  [MASTODON_INSTANCE_RESULT_CODES.identityMismatch]: {
    messageKey: "instanceIdentityMismatch",
    recoveryAction: "repost",
  },
  [MASTODON_INSTANCE_RESULT_CODES.crossOriginRedirect]: {
    messageKey: "instanceUnsafe",
    recoveryAction: "contact_operator",
  },
  [MASTODON_INSTANCE_RESULT_CODES.denied]: {
    messageKey: "instanceDenied",
    recoveryAction: "restart",
  },
  [MASTODON_INSTANCE_RESULT_CODES.destinationUnsafe]: {
    messageKey: "instanceUnsafe",
    recoveryAction: "contact_operator",
  },
  [MASTODON_INSTANCE_RESULT_CODES.metadataIncompatible]: {
    messageKey: "instanceIncompatible",
    recoveryAction: "contact_operator",
  },
  [MASTODON_INSTANCE_RESULT_CODES.networkError]: {
    messageKey: "instanceUnavailable",
    recoveryAction: "retry",
  },
  [MASTODON_INSTANCE_RESULT_CODES.notFound]: {
    messageKey: "instanceIncompatible",
    recoveryAction: "repost",
  },
  [MASTODON_INSTANCE_RESULT_CODES.oauthExchangeFailed]: {
    messageKey: "instanceDenied",
    recoveryAction: "restart",
  },
  [MASTODON_INSTANCE_RESULT_CODES.oauthScopeInsufficient]: {
    messageKey: "instanceDenied",
    recoveryAction: "restart",
  },
  [MASTODON_INSTANCE_RESULT_CODES.originBlocked]: {
    messageKey: "instanceBlocked",
    recoveryAction: "contact_operator",
  },
  [MASTODON_INSTANCE_RESULT_CODES.originInvalid]: {
    messageKey: "instanceUnsafe",
    recoveryAction: "repost",
  },
  [MASTODON_INSTANCE_RESULT_CODES.pkceUnsupported]: {
    messageKey: "instanceIncompatible",
    recoveryAction: "contact_operator",
  },
  [MASTODON_INSTANCE_RESULT_CODES.rateLimited]: {
    messageKey: "instanceUnavailable",
    recoveryAction: "retry",
  },
  [MASTODON_INSTANCE_RESULT_CODES.responseInvalid]: {
    messageKey: "instanceMalformed",
    recoveryAction: "contact_operator",
  },
  [MASTODON_INSTANCE_RESULT_CODES.responseTooLarge]: {
    messageKey: "instanceMalformed",
    recoveryAction: "contact_operator",
  },
  [MASTODON_INSTANCE_RESULT_CODES.revocationUnconfirmed]: {
    messageKey: "instanceUnavailable",
    recoveryAction: "contact_operator",
  },
  [MASTODON_INSTANCE_RESULT_CODES.scopeUnsupported]: {
    messageKey: "instanceIncompatible",
    recoveryAction: "contact_operator",
  },
  [MASTODON_INSTANCE_RESULT_CODES.serverError]: {
    messageKey: "instanceUnavailable",
    recoveryAction: "retry",
  },
  [MASTODON_INSTANCE_RESULT_CODES.targetMismatch]: {
    messageKey: "instanceIdentityMismatch",
    recoveryAction: "repost",
  },
  [MASTODON_INSTANCE_RESULT_CODES.targetUnavailable]: {
    messageKey: "instanceIncompatible",
    recoveryAction: "repost",
  },
  [MASTODON_INSTANCE_RESULT_CODES.targetUnsupported]: {
    messageKey: "instanceIncompatible",
    recoveryAction: "repost",
  },
  [MASTODON_INSTANCE_RESULT_CODES.timeout]: {
    messageKey: "instanceUnavailable",
    recoveryAction: "retry",
  },
};

export function classifyMastodonInstanceFeedback(
  code: MastodonInstanceResultCode,
): MastodonInstanceFeedback {
  return {
    code,
    ...instanceFeedbackByCode[code],
    retryable: isRetryableMastodonInstanceResultCode(code),
  };
}

export function classifyMastodonInstanceFeedbackMessage(
  code: MastodonInstanceResultCode,
): MastodonInstanceFeedbackMessageKey {
  return classifyMastodonInstanceFeedback(code).messageKey;
}

const unsupportedFeedbackByClassification: Readonly<
  Record<
    PublicGiveawayUnsupportedClassification,
    PublicGiveawayUnsupportedFeedback
  >
> = Object.freeze({
  private_event: Object.freeze({
    classification: PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS.privateEvent,
    code: PUBLIC_GIVEAWAY_UNSUPPORTED_FEEDBACK_CODES.privateEvent,
    messageKey: "unsupportedPrivateEvent",
  }),
  direct_mention: Object.freeze({
    classification: PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS.directMention,
    code: PUBLIC_GIVEAWAY_UNSUPPORTED_FEEDBACK_CODES.directMention,
    messageKey: "unsupportedDirectMention",
  }),
  unsupported_instance: Object.freeze({
    classification:
      PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS.unsupportedInstance,
    code: PUBLIC_GIVEAWAY_UNSUPPORTED_FEEDBACK_CODES.unsupportedInstance,
    messageKey: "unsupportedInstance",
  }),
  boost_eligibility: Object.freeze({
    classification:
      PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS.boostEligibility,
    code: PUBLIC_GIVEAWAY_UNSUPPORTED_FEEDBACK_CODES.boostEligibility,
    messageKey: "unsupportedBoostEligibility",
  }),
  editing: Object.freeze({
    classification: PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS.editing,
    code: PUBLIC_GIVEAWAY_UNSUPPORTED_FEEDBACK_CODES.editing,
    messageKey: "unsupportedEditing",
  }),
  cancellation: Object.freeze({
    classification: PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS.cancellation,
    code: PUBLIC_GIVEAWAY_UNSUPPORTED_FEEDBACK_CODES.cancellation,
    messageKey: "unsupportedCancellation",
  }),
  llm_parsing: Object.freeze({
    classification: PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS.llmParsing,
    code: PUBLIC_GIVEAWAY_UNSUPPORTED_FEEDBACK_CODES.llmParsing,
    messageKey: "unsupportedLlmParsing",
  }),
});

const unsupportedClassifications = new Set<unknown>(
  Object.values(PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS),
);

export function isPublicGiveawayUnsupportedClassification(
  value: unknown,
): value is PublicGiveawayUnsupportedClassification {
  return unsupportedClassifications.has(value);
}

export function getPublicGiveawayUnsupportedFeedback(
  classification: PublicGiveawayUnsupportedClassification,
): PublicGiveawayUnsupportedFeedback {
  return unsupportedFeedbackByClassification[classification];
}
