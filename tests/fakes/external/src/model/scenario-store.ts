export const modelScenarioNames = [
  "complete",
  "partial",
  "empty",
  "malformed",
  "auth-failure",
  "rate-limited",
  "rejected",
  "server-failure",
  "delayed",
] as const;

export type ModelScenarioName = (typeof modelScenarioNames)[number];

export interface ModelScenarioSnapshot {
  readonly scenario: ModelScenarioName;
  readonly delayMs: number;
  readonly requestCount: number;
  readonly invalidEnvelopeCount: number;
}

export function isModelScenarioName(
  value: unknown,
): value is ModelScenarioName {
  return modelScenarioNames.some((scenario) => scenario === value);
}

export class ModelScenarioStore {
  private scenario: ModelScenarioName = "complete";
  private delayMs = 0;
  private requestCount = 0;
  private invalidEnvelopeCount = 0;

  reset(scenario: ModelScenarioName = "complete", delayMs = 0): void {
    this.scenario = scenario;
    this.delayMs = delayMs;
    this.requestCount = 0;
    this.invalidEnvelopeCount = 0;
  }

  snapshot(): ModelScenarioSnapshot {
    return {
      scenario: this.scenario,
      delayMs: this.delayMs,
      requestCount: this.requestCount,
      invalidEnvelopeCount: this.invalidEnvelopeCount,
    };
  }

  getScenario(): ModelScenarioName {
    return this.scenario;
  }

  getDelayMs(): number {
    return this.delayMs;
  }

  recordRequest(): void {
    this.requestCount += 1;
  }

  recordInvalidEnvelope(): void {
    this.invalidEnvelopeCount += 1;
  }
}
