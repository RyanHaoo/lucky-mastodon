import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { parseDevSystemCommand, runDevSystemConsole } from "./dev-console.ts";
import type {
  LocalTestClient,
  SanitizedLocalTestState,
} from "./local-test-client.ts";

function createClient(): LocalTestClient {
  return {
    configureMastodon: vi.fn(async ({ scenario, organizerOrigin }) => ({
      scenario,
      engagementScenario: "favorite" as const,
      organizerOrigin,
      notificationEmissions: 0,
      favoritePageReads: 0,
      boostPageReads: 0,
      replyContextReads: 0,
      replyRefreshPending: false,
      publicationAttempts: 0,
      publications: [],
      registrations: 0,
      revocations: 0,
      faults: [],
    })),
    configureMastodonFault: vi.fn(),
    clearMastodonFault: vi.fn(),
    emitMastodonNotification: vi.fn(),
    configureModel: vi.fn(async ({ scenario, delayMs = 0 }) => ({
      scenario,
      delayMs,
      requestCount: 0,
      invalidEnvelopeCount: 0,
    })),
    prepareCreationFlow: vi.fn(async () => ({
      creationUrl: "http://127.0.0.1:3100/zh-CN/create/token",
    })),
    prepareUnsupportedFlow: vi.fn(async () => undefined),
    waitForCreationLink: vi.fn(),
    waitForRenewalLink: vi.fn(),
    readState: vi.fn(
      async (): Promise<SanitizedLocalTestState> => ({
        mastodon: {
          scenario: "supported-public",
          engagementScenario: "favorite",
          organizerOrigin: "configured",
          notificationEmissions: 0,
          favoritePageReads: 0,
          boostPageReads: 0,
          replyContextReads: 0,
          replyRefreshPending: false,
          publicationAttempts: 0,
          publicationCount: 0,
          registrations: 0,
          revocations: 0,
          publications: [],
          faults: [],
        },
        model: {
          scenario: "complete",
          delayMs: 0,
          requestCount: 0,
          invalidEnvelopeCount: 0,
        },
      }),
    ),
  };
}

async function runLines(lines: readonly string[]) {
  let output = "";
  const client = createClient();
  const result = await runDevSystemConsole({
    client,
    input: Readable.from(lines.map((line) => `${line}\n`)),
    output: {
      write: (chunk) => {
        output += String(chunk);
        return true;
      },
    },
  });
  return { client, output, result };
}

describe("parseDevSystemCommand", () => {
  it("parses commands with whitespace and bounded delays", () => {
    expect(
      parseDevSystemCommand(
        "  prepare other supported-unlisted delayed 15000\r\n",
      ),
    ).toEqual({
      kind: "prepare",
      organizerOrigin: "other",
      mastodonScenario: "supported-unlisted",
      modelScenario: "delayed",
      delayMs: 15_000,
    });
    expect(parseDevSystemCommand("model partial")).toEqual({
      kind: "model",
      modelScenario: "partial",
      delayMs: 0,
    });
  });

  it.each([
    "state extra",
    "model",
    "model typo",
    "model complete -1",
    "prepare somewhere supported-public complete",
    "prepare configured private-unsupported complete",
    "prepare configured supported-public complete 60001",
    "unknown",
  ])("rejects invalid input: %s", (line) => {
    expect(() => parseDevSystemCommand(line)).toThrow();
  });
});

describe("runDevSystemConsole", () => {
  it("prints stable markers and processes commands sequentially", async () => {
    const { client, output, result } = await runLines([
      "state",
      "model delayed 15000",
      "prepare other supported-unlisted complete",
      "stop",
    ]);

    expect(result).toBe("stop");
    expect(output).toContain("dev-system> ");
    expect(output).toContain("COMMAND_STARTED state\n");
    expect(output).toContain("COMMAND_OK state\n");
    expect(output).toContain("COMMAND_STARTED model\n");
    expect(output).toContain("model=delayed delayMs=15000\n");
    expect(output).toContain("COMMAND_OK prepare\n");
    expect(output).toContain("COMMAND_OK stop\n");
    expect(client.configureModel).toHaveBeenCalledBefore(
      client.prepareCreationFlow as ReturnType<typeof vi.fn>,
    );
  });

  it("keeps running after invalid commands and enforces one successful prepare", async () => {
    const { client, output } = await runLines([
      "wat",
      "prepare configured supported-public complete",
      "prepare configured supported-public complete",
      "help",
      "stop",
    ]);

    expect(output).toContain("COMMAND_FAILED wat INVALID_COMMAND");
    expect(output).toContain(
      "COMMAND_FAILED prepare CREATION_FLOW_ALREADY_PREPARED",
    );
    expect(output).toContain("COMMAND_OK help");
    expect(client.prepareCreationFlow).toHaveBeenCalledTimes(1);
  });

  it("treats stdin EOF as a controlled console exit", async () => {
    const { output, result } = await runLines([]);
    expect(result).toBe("eof");
    expect(output).toContain("dev-system> ");
  });
});
