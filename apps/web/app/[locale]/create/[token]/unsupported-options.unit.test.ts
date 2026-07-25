import { getWebMessages } from "@lucky-mastodon/i18n/web";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  type CreationFlowRepository,
  confirmPublicGiveawayWithDependencies,
  createMemoryPendingGrantStore,
} from "./create-flow";
import {
  CreateFailureFeedback,
  classifyCreationOAuthFailure,
} from "./feedback";

const NOW = new Date("2026-07-18T02:00:00.000Z");
const acceptPendingGrant = async () => undefined;
const discardPendingGrant = async () => undefined;

describe("unsupported confirmation options", () => {
  it.each([
    ["instance_origin_blocked", "instanceOriginBlocked"],
    ["instance_destination_unsafe", "instanceUnsafe"],
    ["instance_incompatible", "instanceIncompatible"],
    ["instance_unreachable", "instanceUnavailable"],
    ["instance_response_invalid", "instanceMalformed"],
    ["oauth_denied", "oauthDenied"],
    ["identity_mismatch", "authorMismatch"],
  ] as const)(
    "maps the content-free setup outcome %s to accessible recovery copy",
    (code, messageKey) => {
      expect(classifyCreationOAuthFailure(code)).toBe(messageKey);
      const message =
        getWebMessages("zh-CN").PublicGiveaway.failures[messageKey];
      expect(message).toBeTruthy();
      expect(message).not.toMatch(
        /https?:\/\/|client[_ -]?secret|access[_ -]?token/i,
      );
    },
  );

  it("ignores unknown provider outcomes instead of rendering their detail", () => {
    expect(classifyCreationOAuthFailure("provider_body=secret")).toBeNull();
  });

  it("associates the setup stopping-state heading and recovery description", () => {
    const html = renderToStaticMarkup(
      createElement(CreateFailureFeedback, {
        title: "无法继续创建抽奖",
        message: "请稍后重试。",
      }),
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain('aria-labelledby="creation-feedback-title"');
    expect(html).toContain('aria-describedby="creation-feedback-description"');
    expect(html).toContain('id="creation-feedback-title"');
    expect(html).toContain('id="creation-feedback-description"');
  });

  it.each(["llmPrompt", "boostEligibility", "editEvent", "cancelEvent"])(
    "rejects the deferred %s field before event creation",
    async (field) => {
      const repository = createRepository();
      const formData = validFormData();
      formData.set(field, "requested");

      await expect(
        confirmPublicGiveawayWithDependencies(
          {
            token: "creation-token",
            sessionReference: "session-reference",
            formData,
            now: NOW,
          },
          {
            repository,
            pendingGrants: createMemoryPendingGrantStore(),
            authorizationCheckLeadTimeMs: 24 * 60 * 60 * 1_000,
            credentialEncryptionKey:
              "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
            revalidatePendingGrant: acceptPendingGrant,
            discardPendingGrant,
          },
        ),
      ).resolves.toMatchObject({
        status: "error",
        code: "unsupported_input",
      });
      expect(repository.findCreationLinkByTokenDigest).toHaveBeenCalledOnce();
      expect(repository.createEventWithAuthorization).not.toHaveBeenCalled();
    },
  );

  it("rejects an unknown eligibility rule with localized feedback", async () => {
    const repository = createRepository();
    const formData = validFormData();
    formData.set("eligibilityRules", "reblog");

    const result = await confirmPublicGiveawayWithDependencies(
      {
        token: "creation-token",
        sessionReference: "session-reference",
        formData,
        now: NOW,
      },
      {
        repository,
        pendingGrants: createMemoryPendingGrantStore(),
        authorizationCheckLeadTimeMs: 24 * 60 * 60 * 1_000,
        credentialEncryptionKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        revalidatePendingGrant: acceptPendingGrant,
        discardPendingGrant,
      },
    );

    expect(result).toMatchObject({
      status: "error",
      code: "eligibility_invalid",
      fieldErrors: { eligibilityRules: "eligibility_invalid" },
    });
    expect(
      getWebMessages("zh-CN").PublicGiveaway.confirmation.errors
        .eligibilityInvalid,
    ).toBe("参与方式无效，请重新选择。");
    expect(repository.createEventWithAuthorization).not.toHaveBeenCalled();
  });
});

function validFormData(): FormData {
  const formData = new FormData();
  formData.set("title", "Summer giveaway");
  formData.set("deadline", "2026-07-18T10:10");
  formData.set("displayTimezone", "Asia/Shanghai");
  formData.set("winnerCount", "1");
  formData.append("eligibilityRules", "favorite");
  return formData;
}

function createRepository(): CreationFlowRepository {
  return {
    findValidCreationLink: vi.fn(),
    findCreationLinkByTokenDigest: vi.fn().mockResolvedValue({
      creationLinkId: "creation-link",
      targetPostId: "target-post",
      organizerAccountId: "organizer-account",
      instanceConnectionId: "connection-1",
      expiresAt: new Date("2026-07-18T03:00:00.000Z"),
      usedAt: null,
      aiAssistanceAttemptCount: 0,
    }),
    findTargetPost: vi.fn(),
    findAccount: vi.fn(),
    findAccountRepresentation: vi.fn(),
    findAccountRepresentationForConnection: vi.fn(),
    findTargetPostRepresentation: vi.fn(),
    findTargetPostRepresentationForConnection: vi.fn(),
    findWebSession: vi.fn().mockResolvedValue({
      organizerAccountId: "organizer-account",
    }),
    createWebSession: vi.fn(),
    upsertConfirmationDraft: vi.fn().mockImplementation(async (input) => ({
      ...input.values,
      creationLinkId: input.creationLinkId,
      organizerAccountId: input.organizerAccountId,
      schemaVersion: 1,
      expiresAt: new Date("2026-07-19T02:00:00.000Z"),
    })),
    findConfirmationDraft: vi.fn().mockResolvedValue(null),
    deleteConfirmationDraft: vi.fn().mockResolvedValue(false),
    bindResolvedInstanceRepresentations: vi.fn(),
    upsertAccountIdentity: vi.fn(),
    createEventWithAuthorization: vi.fn(),
    reserveAiAssistanceAttempt: vi.fn(),
    findAuthorizationRenewalContextByTokenDigest: vi.fn(),
    replaceEventAuthorizationFromRenewal: vi.fn(),
  };
}
