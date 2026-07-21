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
  | "remoteIdentityMismatch"
  | "remoteIncompatible"
  | "remoteUnavailable";

export function classifyRemoteOrganizerFeedbackMessage(
  code: string,
): RemoteOrganizerFeedbackMessageKey {
  if (code === "remote_origin_blocked") {
    return "remoteBlocked";
  }
  if (code === "remote_author_mismatch" || code === "remote_status_mismatch") {
    return "remoteIdentityMismatch";
  }
  if (
    code === "remote_network_error" ||
    code === "remote_rate_limited" ||
    code === "remote_server_error" ||
    code === "remote_timeout"
  ) {
    return "remoteUnavailable";
  }
  return "remoteIncompatible";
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
