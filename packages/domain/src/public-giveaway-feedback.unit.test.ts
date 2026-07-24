import { describe, expect, it } from "vitest";

import {
  classifyMastodonInstanceFeedback,
  classifyMastodonInstanceFeedbackMessage,
  decideBotPublicationFailure,
  getPublicGiveawayUnsupportedFeedback,
  isPublicGiveawayUnsupportedClassification,
  MASTODON_INSTANCE_RESULT_CODES,
  PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS,
  PUBLIC_GIVEAWAY_UNSUPPORTED_FEEDBACK_CODES,
} from "./index.js";

describe("public giveaway unsupported feedback", () => {
  it("maps publication transport outcomes to defer, reconciliation, or permanent rejection", () => {
    expect(decideBotPublicationFailure("recoverable_definite")).toBe("defer");
    expect(decideBotPublicationFailure("recoverable_ambiguous")).toBe(
      "reconcile",
    );
    expect(decideBotPublicationFailure("permanent")).toBe("reject");
  });

  it.each([
    ["instance_origin_blocked", "instanceBlocked", "contact_operator", false],
    [
      "instance_destination_unsafe",
      "instanceUnsafe",
      "contact_operator",
      false,
    ],
    [
      "instance_cross_origin_redirect",
      "instanceUnsafe",
      "contact_operator",
      false,
    ],
    ["instance_identity_mismatch", "instanceIdentityMismatch", "repost", false],
    ["instance_target_mismatch", "instanceIdentityMismatch", "repost", false],
    ["instance_denied", "instanceDenied", "restart", false],
    [
      "instance_response_invalid",
      "instanceMalformed",
      "contact_operator",
      false,
    ],
    [
      "instance_response_too_large",
      "instanceMalformed",
      "contact_operator",
      false,
    ],
    ["instance_timeout", "instanceUnavailable", "retry", true],
    ["instance_network_error", "instanceUnavailable", "retry", true],
    ["instance_rate_limited", "instanceUnavailable", "retry", true],
    ["instance_server_error", "instanceUnavailable", "retry", true],
    [
      "instance_oauth_metadata_incompatible",
      "instanceIncompatible",
      "contact_operator",
      false,
    ],
    [
      "instance_pkce_unsupported",
      "instanceIncompatible",
      "contact_operator",
      false,
    ],
    [
      "instance_scope_unsupported",
      "instanceIncompatible",
      "contact_operator",
      false,
    ],
  ] as const)(
    "maps %s to content-free feedback and recovery metadata",
    (code, messageKey, recoveryAction, retryable) => {
      expect(classifyMastodonInstanceFeedback(code)).toEqual({
        code,
        messageKey,
        recoveryAction,
        retryable,
      });
      expect(classifyMastodonInstanceFeedbackMessage(code)).toBe(messageKey);
    },
  );

  it("defines recovery metadata for every stable instance code", () => {
    const feedback = Object.values(MASTODON_INSTANCE_RESULT_CODES).map((code) =>
      classifyMastodonInstanceFeedback(code),
    );

    expect(feedback).toHaveLength(
      Object.values(MASTODON_INSTANCE_RESULT_CODES).length,
    );
    expect(new Set(feedback.map(({ code }) => code)).size).toBe(
      Object.values(MASTODON_INSTANCE_RESULT_CODES).length,
    );
    expect(JSON.stringify(feedback)).not.toMatch(
      /(?:^|["_])(local|remote)(?:["_]|$)/i,
    );
  });

  it.each([
    ["instance_origin_blocked", "instanceBlocked"],
    ["instance_destination_unsafe", "instanceUnsafe"],
    ["instance_oauth_metadata_incompatible", "instanceIncompatible"],
    ["instance_network_error", "instanceUnavailable"],
    ["instance_response_invalid", "instanceMalformed"],
    ["instance_denied", "instanceDenied"],
    ["instance_identity_mismatch", "instanceIdentityMismatch"],
  ] as const)(
    "collapses %s to the stable content-free category %s",
    (code, messageKey) => {
      expect(classifyMastodonInstanceFeedbackMessage(code)).toBe(messageKey);
    },
  );

  it("keeps unsupported classifications and feedback codes stable", () => {
    expect(PUBLIC_GIVEAWAY_UNSUPPORTED_CLASSIFICATIONS).toEqual({
      privateEvent: "private_event",
      directMention: "direct_mention",
      unsupportedInstance: "unsupported_instance",
      boostEligibility: "boost_eligibility",
      editing: "editing",
      cancellation: "cancellation",
      llmParsing: "llm_parsing",
    });
    expect(PUBLIC_GIVEAWAY_UNSUPPORTED_FEEDBACK_CODES).toEqual({
      privateEvent: "unsupported_private_event",
      directMention: "unsupported_direct_mention",
      unsupportedInstance: "unsupported_instance",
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
    ["unsupported_instance", "unsupported_instance", "unsupportedInstance"],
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
