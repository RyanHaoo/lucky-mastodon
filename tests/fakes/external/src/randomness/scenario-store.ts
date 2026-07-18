export const randomnessScenarioNames = ["available", "unavailable"] as const;

export type RandomnessScenarioName = (typeof randomnessScenarioNames)[number];

export interface RandomnessScenarioSnapshot {
  scenario: RandomnessScenarioName;
  requests: readonly RandomnessRequest[];
}

export interface RandomnessRequest {
  path: string;
  round: number | null;
}

export interface DrandChainInfoFixture {
  public_key: string;
  period: number;
  genesis_time: number;
  hash: string;
  groupHash: string;
  schemeID: string;
  metadata: { beaconID: string };
}

export interface DrandBeaconFixture {
  round: number;
  randomness: string;
  signature: string;
  previous_signature: string;
}

export const randomnessFakeRounds = {
  latest: 1_234_566,
  lockedFuture: 1_234_567,
} as const;

const CHAIN_INFO: DrandChainInfoFixture = Object.freeze({
  public_key: "8f".repeat(48),
  period: 3,
  genesis_time: 1_692_803_367,
  hash: "52".repeat(32),
  groupHash: "9c".repeat(32),
  schemeID: "bls-unchained-g1-rfc9380",
  metadata: { beaconID: "quicknet" },
});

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
  private requests: RandomnessRequest[] = [];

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

  getChainInfo(): DrandChainInfoFixture {
    this.recordRequest("/info", null);
    return structuredClone(CHAIN_INFO);
  }

  getLatestBeacon(): DrandBeaconFixture | undefined {
    this.recordRequest("/public/latest", randomnessFakeRounds.latest);
    return this.isAvailable()
      ? this.createBeacon(randomnessFakeRounds.latest)
      : undefined;
  }

  getBeacon(round: number): DrandBeaconFixture | undefined {
    this.recordRequest(`/public/${round}`, round);
    if (
      !this.isAvailable() ||
      (round !== randomnessFakeRounds.latest &&
        round !== randomnessFakeRounds.lockedFuture)
    ) {
      return undefined;
    }

    return this.createBeacon(round);
  }

  isAvailable(): boolean {
    return this.scenario === "available";
  }

  private createBeacon(round: number): DrandBeaconFixture {
    const roundHex = round.toString(16).padStart(16, "0");
    return {
      round,
      randomness: roundHex.repeat(4),
      signature: `${roundHex}${"ab".repeat(88)}`,
      previous_signature: `${roundHex}${"cd".repeat(88)}`,
    };
  }

  private recordRequest(path: string, round: number | null): void {
    this.requests.push({ path, round });
  }
}
