import {
  isMastodonScenarioName,
  isModelScenarioName,
  type MastodonScenarioSnapshot,
  type ModelScenarioSnapshot,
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

  it("exposes stable snapshot shapes without store implementations", () => {
    expectTypeOf<MastodonScenarioSnapshot>().toMatchTypeOf<{
      scenario: (typeof mastodonScenarioNames)[number];
      organizerOrigin: "configured" | "other";
      notificationEmissions: number;
      publicationAttempts: number;
      publications: readonly unknown[];
      registrations: number;
      revocations: number;
    }>();
    expectTypeOf<ModelScenarioSnapshot>().toEqualTypeOf<{
      readonly scenario: (typeof modelScenarioNames)[number];
      readonly delayMs: number;
      readonly requestCount: number;
      readonly invalidEnvelopeCount: number;
    }>();
  });
});
