import { describe, expect, it } from "vitest";

import {
  classifyRemoteOrganizerFeedback,
  classifyRemoteOrganizerFeedbackMessage,
  getPublicGiveawayUnsupportedFeedback,
  isPublicGiveawayUnsupportedClassification,
  PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS,
  PUBLIC_GIVEAWAY_UNSUPPORTED_FEEDBACK_CODES,
  REMOTE_COMPATIBILITY_CODES,
} from "./index.js";

describe("public giveaway unsupported feedback", () => {
  it.each([
    ["remote_origin_blocked", "remoteBlocked", "contact_operator", false],
    ["remote_destination_unsafe", "remoteUnsafe", "contact_operator", false],
    ["remote_cross_origin_redirect", "remoteUnsafe", "contact_operator", false],
    ["remote_author_mismatch", "remoteIdentityMismatch", "repost", false],
    ["remote_status_mismatch", "remoteIdentityMismatch", "repost", false],
    ["remote_denied", "remoteDenied", "restart", false],
    ["remote_response_invalid", "remoteMalformed", "contact_operator", false],
    ["remote_response_too_large", "remoteMalformed", "contact_operator", false],
    ["remote_timeout", "remoteUnavailable", "retry", true],
    ["remote_network_error", "remoteUnavailable", "retry", true],
    ["remote_rate_limited", "remoteUnavailable", "retry", true],
    ["remote_server_error", "remoteUnavailable", "retry", true],
    [
      "remote_oauth_metadata_incompatible",
      "remoteIncompatible",
      "contact_operator",
      false,
    ],
    [
      "remote_pkce_unsupported",
      "remoteIncompatible",
      "contact_operator",
      false,
    ],
    [
      "remote_scope_unsupported",
      "remoteIncompatible",
      "contact_operator",
      false,
    ],
  ] as const)(
    "maps %s to content-free feedback and recovery metadata",
    (code, messageKey, recoveryAction, retryable) => {
      expect(classifyRemoteOrganizerFeedback(code)).toEqual({
        code,
        messageKey,
        recoveryAction,
        retryable,
      });
      expect(classifyRemoteOrganizerFeedbackMessage(code)).toBe(messageKey);
    },
  );

  it("defines recovery metadata for every stable remote code", () => {
    expect(
      Object.values(REMOTE_COMPATIBILITY_CODES).map((code) =>
        classifyRemoteOrganizerFeedback(code),
      ),
    ).toHaveLength(Object.values(REMOTE_COMPATIBILITY_CODES).length);
  });

  it("keeps unsupported classifications and feedback codes stable", () => {
    expect(PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS).toEqual({
      privateEvent: "private_event",
      directMention: "direct_mention",
      remoteOrganizer: "remote_organizer",
      boostEligibility: "boost_eligibility",
      editing: "editing",
      cancellation: "cancellation",
      llmParsing: "llm_parsing",
    });
    expect(PUBLIC_GIVEAWAY_UNSUPPORTED_FEEDBACK_CODES).toEqual({
      privateEvent: "unsupported_private_event",
      directMention: "unsupported_direct_mention",
      remoteOrganizer: "unsupported_remote_organizer",
      boostEligibility: "unsupported_boost_eligibility",
      editing: "unsupported_editing",
      cancellation: "unsupported_cancellation",
      llmParsing: "unsupported_llm_parsing",
    });
  });

  it.each([
    ["private_event", "unsupported_private_event", "unsupportedPrivateEvent"],
    [
      "direct_mention",
      "unsupported_direct_mention",
      "unsupportedDirectMention",
    ],
    [
      "remote_organizer",
      "unsupported_remote_organizer",
      "unsupportedRemoteOrganizer",
    ],
    [
      "boost_eligibility",
      "unsupported_boost_eligibility",
      "unsupportedBoostEligibility",
    ],
    ["editing", "unsupported_editing", "unsupportedEditing"],
    ["cancellation", "unsupported_cancellation", "unsupportedCancellation"],
    ["llm_parsing", "unsupported_llm_parsing", "unsupportedLlmParsing"],
  ] as const)(
    "selects stable feedback for %s",
    (classification, code, messageKey) => {
      expect(getPublicGiveawayUnsupportedFeedback(classification)).toEqual({
        classification,
        code,
        messageKey,
      });
    },
  );

  it("recognizes only supported classification values", () => {
    expect(isPublicGiveawayUnsupportedClassification("private_event")).toBe(
      true,
    );
    expect(isPublicGiveawayUnsupportedClassification("editing")).toBe(true);
    expect(isPublicGiveawayUnsupportedClassification("private")).toBe(false);
    expect(isPublicGiveawayUnsupportedClassification(42)).toBe(false);
  });
});
