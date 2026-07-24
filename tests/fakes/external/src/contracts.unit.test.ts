import {
  isMastodonFaultConfiguration,
  isMastodonFaultKind,
  isMastodonFaultPhase,
  isMastodonScenarioName,
  isModelScenarioName,
  type MastodonScenarioSnapshot,
  type ModelScenarioSnapshot,
  mastodonFaultFamilies,
  mastodonFaultFamilyForPhase,
  mastodonFaultKinds,
  mastodonFaultPhases,
  mastodonScenarioNames,
  modelScenarioNames,
} from "@lucky-mastodon/external-fakes/contracts";
import { describe, expect, expectTypeOf, it } from "vitest";

describe("external fake contracts", () => {
  it("exports canonical Mastodon scenario names and guard", () => {
    expect(mastodonScenarioNames).toContain("supported-public");
    expect(mastodonScenarioNames).toContain("authorization-invalid");
    expect(isMastodonScenarioName("supported-unlisted")).toBe(true);
    expect(isMastodonScenarioName("not-a-scenario")).toBe(false);
  });

  it("exports canonical model scenario names and guard", () => {
    expect(modelScenarioNames).toContain("complete");
    expect(isModelScenarioName("delayed")).toBe(true);
    expect(isModelScenarioName("not-a-scenario")).toBe(false);
  });

  it("exports phase-specific outage controls and guards", () => {
    expect(mastodonFaultPhases).toEqual(
      expect.arrayContaining([
        "stream_connect",
        "notification_list",
        "oauth_token",
        "favorite_page",
        "publication",
        "publication_reconciliation",
      ]),
    );
    expect(mastodonFaultKinds).toEqual(
      expect.arrayContaining([
        "timeout",
        "connection_reset",
        "disconnect",
        "maintenance",
        "rate_limit",
        "accepted_then_lost",
        "permanent_rejection",
        "partial_page",
        "idempotency_expired",
      ]),
    );
    expect(mastodonFaultFamilies).toContain("organizer_freeze");
    expect(mastodonFaultFamilyForPhase("stream_active")).toBe(
      "bot_notifications",
    );
    expect(mastodonFaultFamilyForPhase("publication")).toBe("bot_publication");
    expect(mastodonFaultFamilyForPhase("oauth_token")).toBe(
      "organizer_authorization",
    );
    expect(isMastodonFaultPhase("favorite_page")).toBe(true);
    expect(isMastodonFaultKind("accepted_then_lost")).toBe(true);
    expect(isMastodonFaultPhase("favorite")).toBe(false);
    expect(isMastodonFaultKind("three-retries")).toBe(false);
    expect(
      isMastodonFaultConfiguration({
        origin: "other",
        phase: "favorite_page",
        kind: "rate_limit",
        remaining: 2,
        retryAfterSeconds: 30,
        cursor: "favorite-page-2",
      }),
    ).toBe(true);
    expect(
      isMastodonFaultConfiguration({
        origin: "configured",
        phase: "oauth_token",
        kind: "accepted_then_lost",
      }),
    ).toBe(false);
    expect(
      isMastodonFaultConfiguration({
        origin: "configured",
        phase: "target_read",
        kind: "timeout",
        delayMs: 60_001,
      }),
    ).toBe(false);
  });

  it("exposes stable snapshot shapes without store implementations", () => {
    expectTypeOf<MastodonScenarioSnapshot>().toMatchTypeOf<{
      scenario: (typeof mastodonScenarioNames)[number];
      organizerOrigin: "configured" | "other";
      notificationEmissions: number;
      publicationAttempts: number;
      publications: readonly unknown[];
      registrations: number;
      revocations: number;
      faults: readonly unknown[];
    }>();
    expectTypeOf<ModelScenarioSnapshot>().toEqualTypeOf<{
      readonly scenario: (typeof modelScenarioNames)[number];
      readonly delayMs: number;
      readonly requestCount: number;
      readonly invalidEnvelopeCount: number;
    }>();
  });
});
