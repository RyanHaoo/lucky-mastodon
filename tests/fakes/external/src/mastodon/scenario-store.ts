export const mastodonScenarioNames = [
  "supported-public",
  "supported-unlisted",
  "private-unsupported",
  "direct-unsupported",
  "remote-organizer-unsupported",
  "oauth-author-mismatch",
  "external-failure",
] as const;

export type MastodonScenarioName = (typeof mastodonScenarioNames)[number];

export interface MastodonScenarioSnapshot {
  scenario: MastodonScenarioName;
  publications: readonly unknown[];
}

export function isMastodonScenarioName(
  value: unknown,
): value is MastodonScenarioName {
  return (
    typeof value === "string" &&
    mastodonScenarioNames.some((scenario) => scenario === value)
  );
}

export class MastodonScenarioStore {
  private scenario: MastodonScenarioName = "supported-public";
  private publications: unknown[] = [];

  reset(scenario: MastodonScenarioName = "supported-public"): void {
    this.scenario = scenario;
    this.publications = [];
  }

  snapshot(): MastodonScenarioSnapshot {
    return {
      scenario: this.scenario,
      publications: structuredClone(this.publications),
    };
  }
}
