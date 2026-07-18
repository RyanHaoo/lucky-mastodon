import {
  type ChainOptions,
  fetchBeacon,
  HttpCachingChain,
  HttpChainClient,
  roundTime,
} from "drand-client";
import type { PublicRandomnessBoundary } from "../tasks/public-giveaway-result.js";

const QUICKNET_CHAIN_HASH =
  "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971";
const QUICKNET_PUBLIC_KEY =
  "83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a";
const QUICKNET_ORIGIN = `https://api.drand.sh/${QUICKNET_CHAIN_HASH}`;
const SYSTEM_TEST_RANDOMNESS_ORIGIN = "http://external-fakes:4000/randomness";

interface DrandRandomnessOptions {
  readonly origin: string;
  readonly verifyBeacon: boolean;
}

export interface DrandRandomnessBoundary extends PublicRandomnessBoundary {
  checkLatest(): Promise<{ round: string }>;
}

export function createQuicknetRandomnessBoundary(): DrandRandomnessBoundary {
  return createDrandRandomnessBoundary({
    origin: QUICKNET_ORIGIN,
    verifyBeacon: true,
  });
}

export function createSystemTestRandomnessBoundary(): DrandRandomnessBoundary {
  return createDrandRandomnessBoundary({
    origin: SYSTEM_TEST_RANDOMNESS_ORIGIN,
    verifyBeacon: false,
  });
}

function createDrandRandomnessBoundary(
  input: DrandRandomnessOptions,
): DrandRandomnessBoundary {
  const options: ChainOptions = {
    disableBeaconVerification: !input.verifyBeacon,
    noCache: true,
    ...(input.verifyBeacon
      ? {
          chainVerificationParams: {
            chainHash: QUICKNET_CHAIN_HASH,
            publicKey: QUICKNET_PUBLIC_KEY,
          },
        }
      : {}),
  };
  const chain = new HttpCachingChain(normalizeOrigin(input.origin), options);
  const client = new HttpChainClient(chain, options);

  return {
    async checkLatest() {
      await chain.info();
      const latest = await client.latest();
      const beacon = await fetchBeacon(client, latest.round);
      return { round: String(beacon.round) };
    },

    async lockFutureRound(now) {
      const chainInfo = await chain.info();
      const latest = await client.latest();
      await fetchBeacon(client, latest.round);
      const round = latest.round + 1;
      return {
        round: String(round),
        availableAt: new Date(
          Math.max(now.getTime() + 250, roundTime(chainInfo, round) + 250),
        ),
      };
    },

    async get(round) {
      const roundNumber = Number(round);
      if (!Number.isSafeInteger(roundNumber) || roundNumber < 1) {
        throw new TypeError("drand round must be a positive safe integer");
      }
      const beacon = await fetchBeacon(client, roundNumber);
      return { round: String(beacon.round), value: beacon.randomness };
    },
  };
}

function normalizeOrigin(origin: string): string {
  const url = new URL(origin);
  return url.toString().replace(/\/$/, "");
}
