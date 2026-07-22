import { createInterface } from "node:readline/promises";
import {
  isMastodonOrganizerOrigin,
  isModelScenarioName,
  type MastodonOrganizerOrigin,
  type ModelScenarioName,
  mastodonOrganizerOrigins,
  modelScenarioNames,
} from "@lucky-mastodon/external-fakes/contracts";
import {
  creationMastodonScenarioNames,
  isCreationMastodonScenarioName,
  type LocalTestClient,
  LocalTestClientError,
} from "./local-test-client.ts";

export type DevSystemCommand =
  | { readonly kind: "help" | "state" | "stop" }
  | {
      readonly kind: "model";
      readonly modelScenario: ModelScenarioName;
      readonly delayMs: number;
    }
  | {
      readonly kind: "prepare";
      readonly organizerOrigin: MastodonOrganizerOrigin;
      readonly mastodonScenario: (typeof creationMastodonScenarioNames)[number];
      readonly modelScenario: ModelScenarioName;
      readonly delayMs: number;
    };

export class DevConsoleError extends Error {
  readonly code:
    | "CREATION_FLOW_ALREADY_PREPARED"
    | "INVALID_COMMAND"
    | "INVALID_OPTIONS"
    | "INVALID_SCENARIO";

  constructor(code: DevConsoleError["code"], message: string) {
    super(message);
    this.name = "DevConsoleError";
    this.code = code;
  }
}

const commandSummary = [
  `prepare <organizer-origin> <mastodon-scenario> <model-scenario> [delay-ms]`,
  `  Organizer origin: ${mastodonOrganizerOrigins.join(", ")}`,
  `  Mastodon: ${creationMastodonScenarioNames.join(", ")}`,
  `  Model: ${modelScenarioNames.join(", ")}`,
  "model <model-scenario> [delay-ms]",
  "state",
  "help",
  "stop",
].join("\n");

function parseDelay(value: string | undefined): number {
  if (value === undefined) return 0;
  if (!/^\d+$/u.test(value)) {
    throw new DevConsoleError(
      "INVALID_OPTIONS",
      "delay-ms must be an integer from 0 through 60000.",
    );
  }
  const delayMs = Number(value);
  if (!Number.isSafeInteger(delayMs) || delayMs > 60_000) {
    throw new DevConsoleError(
      "INVALID_OPTIONS",
      "delay-ms must be an integer from 0 through 60000.",
    );
  }
  return delayMs;
}

export function parseDevSystemCommand(line: string): DevSystemCommand {
  const parts = line.trim().split(/\s+/u);
  const name = parts[0]?.toLowerCase();
  if (!name) {
    throw new DevConsoleError("INVALID_COMMAND", "Enter a command.");
  }

  if (name === "help" || name === "state" || name === "stop") {
    if (parts.length !== 1) {
      throw new DevConsoleError(
        "INVALID_COMMAND",
        `${name} does not accept arguments.`,
      );
    }
    return { kind: name };
  }

  if (name === "model") {
    if (parts.length < 2 || parts.length > 3) {
      throw new DevConsoleError(
        "INVALID_COMMAND",
        "Usage: model <model-scenario> [delay-ms]",
      );
    }
    const scenario = parts[1];
    if (!isModelScenarioName(scenario)) {
      throw new DevConsoleError(
        "INVALID_SCENARIO",
        `Model scenario must be one of: ${modelScenarioNames.join(", ")}.`,
      );
    }
    return {
      kind: "model",
      modelScenario: scenario,
      delayMs: parseDelay(parts[2]),
    };
  }

  if (name === "prepare") {
    if (parts.length < 4 || parts.length > 5) {
      throw new DevConsoleError(
        "INVALID_COMMAND",
        "Usage: prepare <organizer-origin> <mastodon-scenario> <model-scenario> [delay-ms]",
      );
    }
    const organizerOrigin = parts[1];
    const mastodonScenario = parts[2];
    const modelScenario = parts[3];
    if (!isMastodonOrganizerOrigin(organizerOrigin)) {
      throw new DevConsoleError(
        "INVALID_SCENARIO",
        `Organizer origin must be one of: ${mastodonOrganizerOrigins.join(", ")}.`,
      );
    }
    if (!isCreationMastodonScenarioName(mastodonScenario)) {
      throw new DevConsoleError(
        "INVALID_SCENARIO",
        `Mastodon scenario must be one of: ${creationMastodonScenarioNames.join(", ")}.`,
      );
    }
    if (!isModelScenarioName(modelScenario)) {
      throw new DevConsoleError(
        "INVALID_SCENARIO",
        `Model scenario must be one of: ${modelScenarioNames.join(", ")}.`,
      );
    }
    return {
      kind: "prepare",
      organizerOrigin,
      mastodonScenario,
      modelScenario,
      delayMs: parseDelay(parts[4]),
    };
  }

  throw new DevConsoleError("INVALID_COMMAND", `Unknown command: ${name}.`);
}

export interface DevConsoleOptions {
  readonly client: LocalTestClient;
  readonly input: NodeJS.ReadableStream;
  readonly output: Pick<NodeJS.WritableStream, "write">;
  readonly signal?: AbortSignal;
}

function commandName(line: string): string {
  return line.trim().split(/\s+/u)[0]?.toLowerCase() || "input";
}

function errorDetails(error: unknown): { code: string; message?: string } {
  if (
    error instanceof DevConsoleError ||
    error instanceof LocalTestClientError
  ) {
    return { code: error.code, message: error.message };
  }
  return { code: "UNEXPECTED_ERROR" };
}

export async function runDevSystemConsole(
  options: DevConsoleOptions,
): Promise<"eof" | "stop"> {
  const lines = createInterface({
    input: options.input,
    crlfDelay: Number.POSITIVE_INFINITY,
    terminal: false,
  });
  const closeOnAbort = () => lines.close();
  options.signal?.addEventListener("abort", closeOnAbort, { once: true });
  let prepared = false;

  options.output.write(`${commandSummary}\ndev-system> `);
  try {
    for await (const line of lines) {
      const name = commandName(line);
      let command: DevSystemCommand;
      try {
        command = parseDevSystemCommand(line);
      } catch (error) {
        const details = errorDetails(error);
        options.output.write(`COMMAND_FAILED ${name} ${details.code}\n`);
        if (details.message) options.output.write(`${details.message}\n`);
        options.output.write("dev-system> ");
        continue;
      }

      options.output.write(`COMMAND_STARTED ${command.kind}\n`);
      try {
        if (command.kind === "help") {
          options.output.write(`${commandSummary}\n`);
        } else if (command.kind === "state") {
          options.output.write(
            `${JSON.stringify(await options.client.readState())}\n`,
          );
        } else if (command.kind === "model") {
          const state = await options.client.configureModel({
            scenario: command.modelScenario,
            delayMs: command.delayMs,
          });
          options.output.write(
            `model=${state.scenario} delayMs=${state.delayMs}\n`,
          );
        } else if (command.kind === "prepare") {
          if (prepared) {
            throw new DevConsoleError(
              "CREATION_FLOW_ALREADY_PREPARED",
              "Stop and restart dev:system for a fresh creation flow.",
            );
          }
          const result = await options.client.prepareCreationFlow({
            organizerOrigin: command.organizerOrigin,
            mastodonScenario: command.mastodonScenario,
            model: {
              scenario: command.modelScenario,
              delayMs: command.delayMs,
            },
            signal: options.signal,
          });
          prepared = true;
          options.output.write(`creationUrl=${result.creationUrl}\n`);
        }
        options.output.write(`COMMAND_OK ${command.kind}\n`);
        if (command.kind === "stop") return "stop";
      } catch (error) {
        const details = errorDetails(error);
        options.output.write(
          `COMMAND_FAILED ${command.kind} ${details.code}\n`,
        );
        if (details.message) options.output.write(`${details.message}\n`);
      }
      options.output.write("dev-system> ");
    }
    return "eof";
  } finally {
    options.signal?.removeEventListener("abort", closeOnAbort);
    lines.close();
  }
}
