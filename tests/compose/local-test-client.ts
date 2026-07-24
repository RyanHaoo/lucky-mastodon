import {
  isMastodonFaultConfiguration,
  isMastodonFaultPhase,
  isMastodonOrganizerOrigin,
  isMastodonScenarioName,
  isModelScenarioName,
  type MastodonFaultConfiguration,
  type MastodonFaultPhase,
  type MastodonFaultSnapshot,
  type MastodonOrganizerOrigin,
  type MastodonScenarioName,
  type MastodonScenarioSnapshot,
  type ModelScenarioName,
  type ModelScenarioSnapshot,
} from "@lucky-mastodon/external-fakes/contracts";

export type {
  MastodonFaultConfiguration,
  MastodonFaultFamily,
  MastodonFaultKind,
  MastodonFaultPhase,
  MastodonFaultSnapshot,
  MastodonOrganizerOrigin,
} from "@lucky-mastodon/external-fakes/contracts";

export const creationMastodonScenarioNames = [
  "supported-public",
  "supported-unlisted",
  "candidate-zero",
  "candidate-within-winner-count",
  "candidate-requires-randomness",
  "actor-uri-missing",
  "oauth-author-mismatch",
  "oauth-denied",
] as const satisfies readonly MastodonScenarioName[];

export type CreationMastodonScenarioName =
  (typeof creationMastodonScenarioNames)[number];

export const unsupportedMastodonScenarioNames = [
  "metadata-incompatible",
  "pkce-unsupported",
  "scope-unsupported",
  "response-malformed",
  "cross-origin-redirect",
] as const satisfies readonly MastodonScenarioName[];

export type UnsupportedMastodonScenarioName =
  (typeof unsupportedMastodonScenarioNames)[number];

export type LocalTestClientErrorCode =
  | "ABORTED"
  | "CREATION_LINK_TIMEOUT"
  | "CREATION_URL_ORIGIN_MISMATCH"
  | "FAKE_REQUEST_FAILED"
  | "INVALID_OPTIONS"
  | "INVALID_SCENARIO"
  | "WORKER_SUBSCRIPTION_TIMEOUT";

export class LocalTestClientError extends Error {
  readonly code: LocalTestClientErrorCode;

  constructor(code: LocalTestClientErrorCode, message: string) {
    super(message);
    this.name = "LocalTestClientError";
    this.code = code;
  }
}

export interface LocalTestClock {
  now(): number;
  sleep(milliseconds: number, signal?: AbortSignal): Promise<void>;
}

export interface CreateLocalTestClientOptions {
  readonly externalFakeOrigin: string;
  readonly expectedWebOrigin: string;
  readonly fetch?: typeof fetch;
  readonly clock?: LocalTestClock;
  readonly timeoutMs?: number;
}

export interface ConfigureModelInput {
  readonly scenario: ModelScenarioName;
  readonly delayMs?: number;
}

export interface PrepareCreationFlowInput {
  readonly organizerOrigin: MastodonOrganizerOrigin;
  readonly mastodonScenario: CreationMastodonScenarioName;
  readonly model: ConfigureModelInput;
  readonly signal?: AbortSignal;
}

export interface PrepareUnsupportedFlowInput {
  readonly organizerOrigin: MastodonOrganizerOrigin;
  readonly mastodonScenario: UnsupportedMastodonScenarioName;
  readonly signal?: AbortSignal;
}

export interface SanitizedMastodonPublication {
  readonly id: string;
  readonly kind: "creation_link" | "unsupported_feedback" | "other";
  readonly visibility: MastodonScenarioSnapshot["publications"][number]["visibility"];
}

export interface SanitizedLocalTestState {
  readonly mastodon: {
    readonly scenario: MastodonScenarioName;
    readonly organizerOrigin: MastodonOrganizerOrigin;
    readonly notificationEmissions: number;
    readonly publicationAttempts: number;
    readonly publicationCount: number;
    readonly publications: readonly SanitizedMastodonPublication[];
    readonly faults: readonly {
      readonly origin: MastodonOrganizerOrigin;
      readonly phase: MastodonFaultPhase;
      readonly kind: MastodonFaultSnapshot["kind"];
      readonly family: MastodonFaultSnapshot["family"];
      readonly hits: number;
    }[];
  };
  readonly model: ModelScenarioSnapshot;
}

export interface LocalTestClient {
  prepareCreationFlow(
    input: PrepareCreationFlowInput,
  ): Promise<{ creationUrl: string }>;
  prepareUnsupportedFlow(input: PrepareUnsupportedFlowInput): Promise<void>;
  configureModel(input: ConfigureModelInput): Promise<ModelScenarioSnapshot>;
  configureMastodon(input: {
    readonly scenario: MastodonScenarioName;
    readonly organizerOrigin: MastodonOrganizerOrigin;
    readonly preserveState?: boolean;
  }): Promise<MastodonScenarioSnapshot>;
  configureMastodonFault(
    input: MastodonFaultConfiguration,
  ): Promise<MastodonFaultSnapshot>;
  clearMastodonFault(input?: {
    readonly origin?: MastodonOrganizerOrigin;
    readonly phase?: MastodonFaultPhase;
  }): Promise<MastodonScenarioSnapshot>;
  emitMastodonNotification(input?: {
    readonly signal?: AbortSignal;
  }): Promise<number>;
  waitForCreationLink(input?: {
    readonly signal?: AbortSignal;
  }): Promise<{ creationUrl: string }>;
  readState(): Promise<SanitizedLocalTestState>;
}

const defaultClock: LocalTestClock = {
  now: () => Date.now(),
  sleep: (milliseconds, signal) =>
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new LocalTestClientError("ABORTED", "Operation aborted."));
        return;
      }
      const onAbort = () => {
        clearTimeout(timeout);
        reject(new LocalTestClientError("ABORTED", "Operation aborted."));
      };
      const timeout = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, milliseconds);
      signal?.addEventListener("abort", onAbort, { once: true });
    }),
};

export function isCreationMastodonScenarioName(
  value: unknown,
): value is CreationMastodonScenarioName {
  return (
    typeof value === "string" &&
    creationMastodonScenarioNames.some((scenario) => scenario === value)
  );
}

export function isUnsupportedMastodonScenarioName(
  value: unknown,
): value is UnsupportedMastodonScenarioName {
  return (
    typeof value === "string" &&
    unsupportedMastodonScenarioNames.some((scenario) => scenario === value)
  );
}

function requireLoopbackOrigin(value: string, field: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new LocalTestClientError(
      "INVALID_OPTIONS",
      `${field} must be an absolute URL.`,
    );
  }
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    !["127.0.0.1", "[::1]", "::1", "localhost"].includes(url.hostname) ||
    url.username !== "" ||
    url.password !== "" ||
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    throw new LocalTestClientError(
      "INVALID_OPTIONS",
      `${field} must be a credential-free loopback origin.`,
    );
  }
  return url;
}

function requireDelay(value: number | undefined): number {
  const delayMs = value ?? 0;
  if (!Number.isSafeInteger(delayMs) || delayMs < 0 || delayMs > 60_000) {
    throw new LocalTestClientError(
      "INVALID_OPTIONS",
      "Model delay must be an integer from 0 through 60000 milliseconds.",
    );
  }
  return delayMs;
}

function validateModelInput(input: ConfigureModelInput): number {
  if (!isModelScenarioName(input.scenario)) {
    throw new LocalTestClientError(
      "INVALID_SCENARIO",
      "Unknown model scenario.",
    );
  }
  return requireDelay(input.delayMs);
}

function requireTimeout(value: number | undefined): number {
  const timeoutMs = value ?? 20_000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new LocalTestClientError(
      "INVALID_OPTIONS",
      "Client timeout must be a positive integer.",
    );
  }
  return timeoutMs;
}

export function createLocalTestClient(
  options: CreateLocalTestClientOptions,
): LocalTestClient {
  const externalFakeOrigin = requireLoopbackOrigin(
    options.externalFakeOrigin,
    "externalFakeOrigin",
  );
  const expectedWebOrigin = requireLoopbackOrigin(
    options.expectedWebOrigin,
    "expectedWebOrigin",
  );
  const fetchImplementation = options.fetch ?? fetch;
  const clock = options.clock ?? defaultClock;
  const timeoutMs = requireTimeout(options.timeoutMs);

  async function requestJson<T>(
    pathname: string,
    init?: RequestInit,
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetchImplementation(
        new URL(pathname, externalFakeOrigin),
        init,
      );
    } catch {
      if (init?.signal?.aborted) {
        throw new LocalTestClientError("ABORTED", "Operation aborted.");
      }
      throw new LocalTestClientError(
        "FAKE_REQUEST_FAILED",
        `Local fake request failed for ${pathname}.`,
      );
    }
    if (!response.ok) {
      throw new LocalTestClientError(
        "FAKE_REQUEST_FAILED",
        `Local fake request returned HTTP ${response.status} for ${pathname}.`,
      );
    }
    try {
      return (await response.json()) as T;
    } catch {
      throw new LocalTestClientError(
        "FAKE_REQUEST_FAILED",
        `Local fake returned invalid JSON for ${pathname}.`,
      );
    }
  }

  async function configureMastodon(input: {
    readonly scenario: MastodonScenarioName;
    readonly organizerOrigin: MastodonOrganizerOrigin;
    readonly preserveState?: boolean;
  }): Promise<MastodonScenarioSnapshot> {
    if (
      !isMastodonScenarioName(input.scenario) ||
      !isMastodonOrganizerOrigin(input.organizerOrigin)
    ) {
      throw new LocalTestClientError(
        "INVALID_SCENARIO",
        "Mastodon scenario does not produce a supported creation flow.",
      );
    }
    return requestJson<MastodonScenarioSnapshot>("/mastodon/__test/scenario", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
  }

  async function configureModel(
    input: ConfigureModelInput,
  ): Promise<ModelScenarioSnapshot> {
    const delayMs = validateModelInput(input);
    return requestJson<ModelScenarioSnapshot>("/model/__test/scenario", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scenario: input.scenario, delayMs }),
    });
  }

  async function configureMastodonFault(
    input: MastodonFaultConfiguration,
  ): Promise<MastodonFaultSnapshot> {
    if (!isMastodonFaultConfiguration(input)) {
      throw new LocalTestClientError(
        "INVALID_OPTIONS",
        "Invalid Mastodon fault configuration.",
      );
    }
    return requestJson<MastodonFaultSnapshot>("/mastodon/__test/fault", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
  }

  async function clearMastodonFault(
    input: {
      readonly origin?: MastodonOrganizerOrigin;
      readonly phase?: MastodonFaultPhase;
    } = {},
  ): Promise<MastodonScenarioSnapshot> {
    if (
      (input.origin !== undefined &&
        !isMastodonOrganizerOrigin(input.origin)) ||
      (input.phase !== undefined && !isMastodonFaultPhase(input.phase))
    ) {
      throw new LocalTestClientError(
        "INVALID_OPTIONS",
        "Invalid Mastodon fault selector.",
      );
    }
    const query = new URLSearchParams();
    if (input.origin) query.set("origin", input.origin);
    if (input.phase) query.set("phase", input.phase);
    return requestJson<MastodonScenarioSnapshot>(
      `/mastodon/__test/fault${query.size > 0 ? `?${query}` : ""}`,
      { method: "DELETE" },
    );
  }

  async function readRawState(): Promise<{
    mastodon: MastodonScenarioSnapshot;
    model: ModelScenarioSnapshot;
  }> {
    const [mastodon, model] = await Promise.all([
      requestJson<MastodonScenarioSnapshot>("/mastodon/__test/state"),
      requestJson<ModelScenarioSnapshot>("/model/__test/state"),
    ]);
    return { mastodon, model };
  }

  async function readState(): Promise<SanitizedLocalTestState> {
    const { mastodon, model } = await readRawState();
    return {
      mastodon: {
        scenario: mastodon.scenario,
        organizerOrigin: mastodon.organizerOrigin,
        notificationEmissions: mastodon.notificationEmissions,
        publicationAttempts: mastodon.publicationAttempts,
        publicationCount: mastodon.publications.length,
        publications: mastodon.publications.map((publication) => ({
          id: publication.id,
          kind: publication.idempotencyKey?.includes(":creation_link:")
            ? "creation_link"
            : publication.idempotencyKey?.includes(":unsupported_feedback:")
              ? "unsupported_feedback"
              : "other",
          visibility: publication.visibility,
        })),
        faults: mastodon.faults.map((fault) => ({
          origin: fault.origin,
          phase: fault.phase,
          kind: fault.kind,
          family: fault.family,
          hits: fault.hits,
        })),
      },
      model,
    };
  }

  async function waitUntil<T>(
    probe: () => Promise<T | undefined>,
    code: "CREATION_LINK_TIMEOUT" | "WORKER_SUBSCRIPTION_TIMEOUT",
    signal?: AbortSignal,
  ): Promise<T> {
    const deadline = clock.now() + timeoutMs;
    while (clock.now() < deadline) {
      if (signal?.aborted) {
        throw new LocalTestClientError("ABORTED", "Operation aborted.");
      }
      const value = await probe();
      if (value !== undefined) return value;
      await clock.sleep(250, signal);
    }
    throw new LocalTestClientError(code, `${code} after ${timeoutMs}ms.`);
  }

  async function prepareCreationFlow(
    input: PrepareCreationFlowInput,
  ): Promise<{ creationUrl: string }> {
    if (!isCreationMastodonScenarioName(input.mastodonScenario)) {
      throw new LocalTestClientError(
        "INVALID_SCENARIO",
        "Mastodon scenario does not produce a supported creation flow.",
      );
    }
    if (!isMastodonOrganizerOrigin(input.organizerOrigin)) {
      throw new LocalTestClientError(
        "INVALID_SCENARIO",
        "Unknown organizer origin.",
      );
    }
    validateModelInput(input.model);
    await Promise.all([
      configureMastodon({
        scenario: input.mastodonScenario,
        organizerOrigin: input.organizerOrigin,
      }),
      configureModel(input.model),
    ]);

    await waitUntil(
      async () => {
        const recipients = await emitMastodonNotification({
          signal: input.signal,
        });
        return recipients > 0 ? recipients : undefined;
      },
      "WORKER_SUBSCRIPTION_TIMEOUT",
      input.signal,
    );

    return waitForCreationLink({ signal: input.signal });
  }

  async function emitMastodonNotification(
    input: { readonly signal?: AbortSignal } = {},
  ): Promise<number> {
    const body = await requestJson<{ recipients?: unknown }>(
      "/mastodon/__test/notifications",
      { method: "POST", signal: input.signal },
    );
    return typeof body.recipients === "number" ? body.recipients : 0;
  }

  async function waitForCreationLink(
    input: { readonly signal?: AbortSignal } = {},
  ): Promise<{ creationUrl: string }> {
    const publication = await waitUntil(
      async () => {
        const state = await requestJson<MastodonScenarioSnapshot>(
          "/mastodon/__test/state",
          { signal: input.signal },
        );
        return state.publications.find((candidate) =>
          candidate.idempotencyKey?.includes(":creation_link:"),
        );
      },
      "CREATION_LINK_TIMEOUT",
      input.signal,
    );
    if (publication.visibility !== "direct") {
      throw new LocalTestClientError(
        "FAKE_REQUEST_FAILED",
        "Creation link publication did not use direct visibility.",
      );
    }

    const match = publication.status.match(/https?:\/\/[^\s<>"']+/u);
    if (!match) {
      throw new LocalTestClientError(
        "FAKE_REQUEST_FAILED",
        "Creation link publication did not contain a URL.",
      );
    }
    let creationUrl: URL;
    try {
      creationUrl = new URL(match[0]);
    } catch {
      throw new LocalTestClientError(
        "FAKE_REQUEST_FAILED",
        "Creation link publication contained an invalid URL.",
      );
    }
    if (creationUrl.origin !== expectedWebOrigin.origin) {
      throw new LocalTestClientError(
        "CREATION_URL_ORIGIN_MISMATCH",
        "Creation URL did not use the generated local web origin.",
      );
    }
    return { creationUrl: creationUrl.href };
  }

  async function prepareUnsupportedFlow(
    input: PrepareUnsupportedFlowInput,
  ): Promise<void> {
    if (!isUnsupportedMastodonScenarioName(input.mastodonScenario)) {
      throw new LocalTestClientError(
        "INVALID_SCENARIO",
        "Mastodon scenario does not produce an unsupported flow.",
      );
    }
    if (!isMastodonOrganizerOrigin(input.organizerOrigin)) {
      throw new LocalTestClientError(
        "INVALID_SCENARIO",
        "Unknown organizer origin.",
      );
    }
    await configureMastodon({
      scenario: input.mastodonScenario,
      organizerOrigin: input.organizerOrigin,
    });
    await waitUntil(
      async () => {
        const body = await requestJson<{ recipients?: unknown }>(
          "/mastodon/__test/notifications",
          { method: "POST", signal: input.signal },
        );
        return typeof body.recipients === "number" && body.recipients > 0
          ? body.recipients
          : undefined;
      },
      "WORKER_SUBSCRIPTION_TIMEOUT",
      input.signal,
    );
    await waitUntil(
      async () => {
        const state = await requestJson<MastodonScenarioSnapshot>(
          "/mastodon/__test/state",
          { signal: input.signal },
        );
        return state.publications.some((publication) =>
          publication.idempotencyKey?.includes(":unsupported_feedback:"),
        )
          ? true
          : undefined;
      },
      "CREATION_LINK_TIMEOUT",
      input.signal,
    );
  }

  return {
    configureMastodon,
    configureMastodonFault,
    clearMastodonFault,
    configureModel,
    emitMastodonNotification,
    prepareCreationFlow,
    prepareUnsupportedFlow,
    readState,
    waitForCreationLink,
  };
}
