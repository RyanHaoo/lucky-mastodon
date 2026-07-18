export const randomnessScenarioNames = ["available", "unavailable"] as const;

export type RandomnessScenarioName = (typeof randomnessScenarioNames)[number];

export interface RandomnessScenarioSnapshot {
  scenario: RandomnessScenarioName;
  requests: readonly unknown[];
}

export function isRandomnessScenarioName(
  value: unknown,
): value is RandomnessScenarioName {
  return (
    typeof value === "string" &&
    randomnessScenarioNames.some((scenario) => scenario === value)
  );
}

export class RandomnessScenarioStore {
  private scenario: RandomnessScenarioName = "available";
  private requests: unknown[] = [];

  reset(scenario: RandomnessScenarioName = "available"): void {
    this.scenario = scenario;
    this.requests = [];
  }

  snapshot(): RandomnessScenarioSnapshot {
    return {
      scenario: this.scenario,
      requests: structuredClone(this.requests),
    };
  }
}
