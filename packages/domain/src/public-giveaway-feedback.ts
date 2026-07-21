import {
  isRetryableRemoteCompatibilityCode,
  REMOTE_COMPATIBILITY_CODES,
  type RemoteCompatibilityCode,
} from "./public-giveaway-core.js";

export const PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS = {
  privateEvent: "private_event",
  directMention: "direct_mention",
  remoteOrganizer: "remote_organizer",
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
  remoteOrganizer: "unsupported_remote_organizer",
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
  | "unsupportedRemoteOrganizer"
  | "unsupportedBoostEligibility"
  | "unsupportedEditing"
  | "unsupportedCancellation"
  | "unsupportedLlmParsing";

export interface PublicGiveawayUnsupportedFeedback {
  readonly classification: PublicGiveawayUnsupportedClassification;
  readonly code: PublicGiveawayUnsupportedFeedbackCode;
  readonly messageKey: PublicGiveawayUnsupportedMessageKey;
}

export type RemoteOrganizerFeedbackMessageKey =
  | "remoteBlocked"
  | "remoteDenied"
  | "remoteIdentityMismatch"
  | "remoteIncompatible"
  | "remoteMalformed"
  | "remoteUnsafe"
  | "remoteUnavailable";

export type RemoteOrganizerRecoveryAction =
  | "contact_operator"
  | "repost"
  | "restart"
  | "retry";

export interface RemoteOrganizerFeedback {
  readonly code: RemoteCompatibilityCode;
  readonly messageKey: RemoteOrganizerFeedbackMessageKey;
  readonly recoveryAction: RemoteOrganizerRecoveryAction;
  readonly retryable: boolean;
}

const remoteFeedbackByCode: Readonly<
  Record<
    RemoteCompatibilityCode,
    Omit<RemoteOrganizerFeedback, "code" | "retryable">
  >
> = {
  [REMOTE_COMPATIBILITY_CODES.appRegistrationFailed]: {
    messageKey: "remoteIncompatible",
    recoveryAction: "contact_operator",
  },
  [REMOTE_COMPATIBILITY_CODES.authorMismatch]: {
    messageKey: "remoteIdentityMismatch",
    recoveryAction: "repost",
  },
  [REMOTE_COMPATIBILITY_CODES.crossOriginRedirect]: {
    messageKey: "remoteUnsafe",
    recoveryAction: "contact_operator",
  },
  [REMOTE_COMPATIBILITY_CODES.denied]: {
    messageKey: "remoteDenied",
    recoveryAction: "restart",
  },
  [REMOTE_COMPATIBILITY_CODES.destinationUnsafe]: {
    messageKey: "remoteUnsafe",
    recoveryAction: "contact_operator",
  },
  [REMOTE_COMPATIBILITY_CODES.metadataIncompatible]: {
    messageKey: "remoteIncompatible",
    recoveryAction: "contact_operator",
  },
  [REMOTE_COMPATIBILITY_CODES.networkError]: {
    messageKey: "remoteUnavailable",
    recoveryAction: "retry",
  },
  [REMOTE_COMPATIBILITY_CODES.notFound]: {
    messageKey: "remoteIncompatible",
    recoveryAction: "repost",
  },
  [REMOTE_COMPATIBILITY_CODES.oauthExchangeFailed]: {
    messageKey: "remoteDenied",
    recoveryAction: "restart",
  },
  [REMOTE_COMPATIBILITY_CODES.oauthScopeInsufficient]: {
    messageKey: "remoteDenied",
    recoveryAction: "restart",
  },
  [REMOTE_COMPATIBILITY_CODES.originBlocked]: {
    messageKey: "remoteBlocked",
    recoveryAction: "contact_operator",
  },
  [REMOTE_COMPATIBILITY_CODES.originInvalid]: {
    messageKey: "remoteUnsafe",
    recoveryAction: "repost",
  },
  [REMOTE_COMPATIBILITY_CODES.pkceUnsupported]: {
    messageKey: "remoteIncompatible",
    recoveryAction: "contact_operator",
  },
  [REMOTE_COMPATIBILITY_CODES.rateLimited]: {
    messageKey: "remoteUnavailable",
    recoveryAction: "retry",
  },
  [REMOTE_COMPATIBILITY_CODES.responseInvalid]: {
    messageKey: "remoteMalformed",
    recoveryAction: "contact_operator",
  },
  [REMOTE_COMPATIBILITY_CODES.responseTooLarge]: {
    messageKey: "remoteMalformed",
    recoveryAction: "contact_operator",
  },
  [REMOTE_COMPATIBILITY_CODES.revocationUnconfirmed]: {
    messageKey: "remoteUnavailable",
    recoveryAction: "contact_operator",
  },
  [REMOTE_COMPATIBILITY_CODES.scopeUnsupported]: {
    messageKey: "remoteIncompatible",
    recoveryAction: "contact_operator",
  },
  [REMOTE_COMPATIBILITY_CODES.serverError]: {
    messageKey: "remoteUnavailable",
    recoveryAction: "retry",
  },
  [REMOTE_COMPATIBILITY_CODES.statusMismatch]: {
    messageKey: "remoteIdentityMismatch",
    recoveryAction: "repost",
  },
  [REMOTE_COMPATIBILITY_CODES.statusUnavailable]: {
    messageKey: "remoteIncompatible",
    recoveryAction: "repost",
  },
  [REMOTE_COMPATIBILITY_CODES.timeout]: {
    messageKey: "remoteUnavailable",
    recoveryAction: "retry",
  },
};

export function classifyRemoteOrganizerFeedback(
  code: RemoteCompatibilityCode,
): RemoteOrganizerFeedback {
  return {
    code,
    ...remoteFeedbackByCode[code],
    retryable: isRetryableRemoteCompatibilityCode(code),
  };
}

export function classifyRemoteOrganizerFeedbackMessage(
  code: RemoteCompatibilityCode,
): RemoteOrganizerFeedbackMessageKey {
  return classifyRemoteOrganizerFeedback(code).messageKey;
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
  remote_organizer: Object.freeze({
    classification: PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS.remoteOrganizer,
    code: PUBLIC_GIVEAWAY_UNSUPPORTED_FEEDBACK_CODES.remoteOrganizer,
    messageKey: "unsupportedRemoteOrganizer",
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
