const DEFAULT_MODEL_REQUEST_LIMIT = 5;
const DEFAULT_MODEL_REQUEST_TIMEOUT_MS = 15_000;
const MAX_SIGNED_POSTGRES_INTEGER = 2_147_483_647;

export type ModelConfigurationField =
  | "base_url"
  | "token"
  | "model"
  | "attestation"
  | "max_requests"
  | "timeout";

export type ModelServiceConfiguration =
  | { readonly state: "not_configured" }
  | {
      readonly state: "invalid_configuration";
      readonly invalidFields: readonly ModelConfigurationField[];
    }
  | {
      readonly state: "enabled";
      readonly baseUrl: string;
      readonly token: string;
      readonly model: string;
      readonly maxRequestsPerCreationLink: number;
      readonly timeoutMs: number;
    };

export type ModelAssistanceCapability =
  | Extract<
      ModelServiceConfiguration,
      { readonly state: "not_configured" | "invalid_configuration" }
    >
  | {
      readonly state: "enabled";
      readonly maxRequestsPerCreationLink: number;
      readonly timeoutMs: number;
    };

type ModelEnvironment = Readonly<Record<string, string | undefined>>;

const MODEL_ENVIRONMENT_NAMES = [
  "LLM_API_BASE_URL",
  "LLM_API_TOKEN",
  "LLM_MODEL",
  "LLM_ZERO_RETENTION_DECLARED",
  "LLM_MAX_REQUESTS_PER_CREATION_LINK",
  "LLM_REQUEST_TIMEOUT_MS",
] as const;

function parsePositiveInteger(
  value: string | undefined,
  fallback: number,
): number | undefined {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value)) return undefined;

  const parsed = Number(value);
  return Number.isSafeInteger(parsed) &&
    parsed >= 1 &&
    parsed <= MAX_SIGNED_POSTGRES_INTEGER
    ? parsed
    : undefined;
}

function isPrivateIpv4(hostname: string): boolean {
  const parts = hostname.split(".");
  const octets = parts.map(Number);
  if (
    octets.length !== 4 ||
    octets.some(
      (octet, index) =>
        !/^\d+$/.test(parts[index] ?? "") || octet < 0 || octet > 255,
    )
  ) {
    return false;
  }

  const [first, second] = octets;
  return (
    first === 10 ||
    first === 127 ||
    (first === 169 && second === 254) ||
    (first === 172 && second !== undefined && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  );
}

function isHosterPrivateHostname(rawHostname: string): boolean {
  const hostname = rawHostname.replace(/^\[|\]$/g, "").toLowerCase();
  return (
    hostname === "::1" ||
    hostname.startsWith("fc") ||
    hostname.startsWith("fd") ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".local") ||
    !hostname.includes(".") ||
    isPrivateIpv4(hostname)
  );
}

function parseModelBaseUrl(value: string | undefined): string | undefined {
  if (!value || value.trim() !== value) return undefined;

  try {
    const url = new URL(value);
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.username.length > 0 ||
      url.password.length > 0 ||
      url.hash.length > 0 ||
      (url.protocol === "http:" && !isHosterPrivateHostname(url.hostname))
    ) {
      return undefined;
    }

    return url.toString().replace(/\/$/, "");
  } catch {
    return undefined;
  }
}

export function parseModelServiceConfiguration(
  environment: ModelEnvironment = process.env,
): ModelServiceConfiguration {
  if (
    MODEL_ENVIRONMENT_NAMES.every((name) => environment[name] === undefined)
  ) {
    return { state: "not_configured" };
  }

  const invalidFields: ModelConfigurationField[] = [];
  const baseUrl = parseModelBaseUrl(environment.LLM_API_BASE_URL);
  const token = environment.LLM_API_TOKEN;
  const model = environment.LLM_MODEL;
  const maxRequestsPerCreationLink = parsePositiveInteger(
    environment.LLM_MAX_REQUESTS_PER_CREATION_LINK,
    DEFAULT_MODEL_REQUEST_LIMIT,
  );
  const timeoutMs = parsePositiveInteger(
    environment.LLM_REQUEST_TIMEOUT_MS,
    DEFAULT_MODEL_REQUEST_TIMEOUT_MS,
  );

  if (!baseUrl) invalidFields.push("base_url");
  if (!token || token.trim().length === 0) invalidFields.push("token");
  if (!model || model.trim().length === 0) invalidFields.push("model");
  if (environment.LLM_ZERO_RETENTION_DECLARED !== "true") {
    invalidFields.push("attestation");
  }
  if (maxRequestsPerCreationLink === undefined) {
    invalidFields.push("max_requests");
  }
  if (timeoutMs === undefined) invalidFields.push("timeout");

  if (
    invalidFields.length > 0 ||
    !baseUrl ||
    !token ||
    !model ||
    maxRequestsPerCreationLink === undefined ||
    timeoutMs === undefined
  ) {
    return { state: "invalid_configuration", invalidFields };
  }

  return {
    state: "enabled",
    baseUrl,
    token,
    model: model.trim(),
    maxRequestsPerCreationLink,
    timeoutMs,
  };
}

export function getModelAssistanceCapability(
  environment: ModelEnvironment = process.env,
): ModelAssistanceCapability {
  const configuration = parseModelServiceConfiguration(environment);
  if (configuration.state !== "enabled") return configuration;

  return {
    state: "enabled",
    maxRequestsPerCreationLink: configuration.maxRequestsPerCreationLink,
    timeoutMs: configuration.timeoutMs,
  };
}
