import type { ModelScenarioName, ModelScenarioSnapshot } from "../contracts.js";

export type {
  ModelScenarioName,
  ModelScenarioSnapshot,
} from "../contracts.js";
export {
  isModelScenarioName,
  modelScenarioNames,
} from "../contracts.js";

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
