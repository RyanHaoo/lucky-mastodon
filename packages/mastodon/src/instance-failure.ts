export const INSTANCE_FAILURE_CODES = {
  authorizationInvalid: "instance_authorization_invalid",
  connection: "instance_connection_failed",
  identityMismatch: "instance_identity_mismatch",
  incompatible: "instance_incompatible",
  permissionDenied: "instance_permission_denied",
  rateLimited: "instance_rate_limited",
  requestInvalid: "instance_request_invalid",
  resourceMissing: "instance_resource_missing",
  responseInvalid: "instance_response_invalid",
  responseTooLarge: "instance_response_too_large",
  serverUnavailable: "instance_server_unavailable",
  success: "instance_success",
  timeout: "instance_timeout",
  unknown: "instance_unknown_failure",
  unsafe: "instance_unsafe",
} as const;

export type InstanceFailureCode =
  (typeof INSTANCE_FAILURE_CODES)[keyof typeof INSTANCE_FAILURE_CODES];

export type InstanceOutcomeClassification =
  | "success"
  | "recoverable_definite"
  | "recoverable_ambiguous"
  | "permanent";

export type InstanceOperation = "read" | "write";

export interface InstanceOutcome {
  readonly classification: InstanceOutcomeClassification;
  readonly code: InstanceFailureCode;
  readonly retryAfterAt?: Date;
}

export class InstanceOperationError extends Error {
  readonly instanceOutcome: InstanceOutcome;

  constructor(instanceOutcome: InstanceOutcome) {
    super(instanceOutcome.code);
    this.name = "InstanceOperationError";
    this.instanceOutcome = instanceOutcome;
  }
}

export type InstanceOutcomeInput =
  | {
      readonly outcome: "success";
    }
  | {
      readonly outcome: "failure";
      readonly operation: InstanceOperation;
      readonly error: unknown;
      readonly requestMayHaveSucceeded?: boolean;
      readonly retryAfter?: string | null;
      readonly now?: Date;
    };

const CONNECTION_ERROR_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "EAI_AGAIN",
  "ENETDOWN",
  "ENETUNREACH",
  "ENOTFOUND",
  "EPIPE",
]);

const TIMEOUT_ERROR_CODES = new Set(["ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT"]);

const REMOTE_CODE_CLASSIFICATIONS: Readonly<
  Record<
    string,
    {
      readonly classification: "recoverable_definite" | "permanent";
      readonly code: InstanceFailureCode;
    }
  >
> = {
  remote_app_registration_failed: {
    classification: "permanent",
    code: INSTANCE_FAILURE_CODES.incompatible,
  },
  remote_author_mismatch: {
    classification: "permanent",
    code: INSTANCE_FAILURE_CODES.identityMismatch,
  },
  remote_cross_origin_redirect: {
    classification: "permanent",
    code: INSTANCE_FAILURE_CODES.unsafe,
  },
  remote_denied: {
    classification: "permanent",
    code: INSTANCE_FAILURE_CODES.authorizationInvalid,
  },
  remote_destination_unsafe: {
    classification: "permanent",
    code: INSTANCE_FAILURE_CODES.unsafe,
  },
  remote_network_error: {
    classification: "recoverable_definite",
    code: INSTANCE_FAILURE_CODES.connection,
  },
  remote_not_found: {
    classification: "permanent",
    code: INSTANCE_FAILURE_CODES.resourceMissing,
  },
  remote_oauth_application_invalid: {
    classification: "permanent",
    code: INSTANCE_FAILURE_CODES.authorizationInvalid,
  },
  remote_oauth_exchange_failed: {
    classification: "permanent",
    code: INSTANCE_FAILURE_CODES.authorizationInvalid,
  },
  remote_oauth_metadata_incompatible: {
    classification: "permanent",
    code: INSTANCE_FAILURE_CODES.incompatible,
  },
  remote_oauth_scope_insufficient: {
    classification: "permanent",
    code: INSTANCE_FAILURE_CODES.permissionDenied,
  },
  remote_origin_blocked: {
    classification: "permanent",
    code: INSTANCE_FAILURE_CODES.unsafe,
  },
  remote_origin_invalid: {
    classification: "permanent",
    code: INSTANCE_FAILURE_CODES.unsafe,
  },
  remote_pkce_unsupported: {
    classification: "permanent",
    code: INSTANCE_FAILURE_CODES.incompatible,
  },
  remote_rate_limited: {
    classification: "recoverable_definite",
    code: INSTANCE_FAILURE_CODES.rateLimited,
  },
  remote_response_invalid: {
    classification: "permanent",
    code: INSTANCE_FAILURE_CODES.responseInvalid,
  },
  remote_response_too_large: {
    classification: "permanent",
    code: INSTANCE_FAILURE_CODES.responseTooLarge,
  },
  remote_revocation_unconfirmed: {
    classification: "recoverable_definite",
    code: INSTANCE_FAILURE_CODES.serverUnavailable,
  },
  remote_scope_unsupported: {
    classification: "permanent",
    code: INSTANCE_FAILURE_CODES.incompatible,
  },
  remote_server_error: {
    classification: "recoverable_definite",
    code: INSTANCE_FAILURE_CODES.serverUnavailable,
  },
  remote_status_mismatch: {
    classification: "permanent",
    code: INSTANCE_FAILURE_CODES.identityMismatch,
  },
  remote_status_unavailable: {
    classification: "permanent",
    code: INSTANCE_FAILURE_CODES.resourceMissing,
  },
  remote_timeout: {
    classification: "recoverable_definite",
    code: INSTANCE_FAILURE_CODES.timeout,
  },
};

export function classifyInstanceOutcome(
  input: InstanceOutcomeInput,
): InstanceOutcome {
  if (input.outcome === "success") {
    return {
      classification: "success",
      code: INSTANCE_FAILURE_CODES.success,
    };
  }

  const status = errorStatus(input.error);
  const base = classifyFailure(input.error, status);
  const classification =
    base.classification === "recoverable_definite" &&
    input.operation === "write" &&
    input.requestMayHaveSucceeded === true &&
    isPotentiallyAmbiguousWriteFailure(input.error, status)
      ? "recoverable_ambiguous"
      : base.classification;
  const retryAfterAt = parseRetryAfter(
    input.retryAfter ?? errorRetryAfter(input.error),
    input.now ?? new Date(),
  );

  return {
    classification,
    code: base.code,
    ...(retryAfterAt ? { retryAfterAt } : {}),
  };
}

export function classifyInstanceError(
  error: unknown,
  options: {
    readonly operation: InstanceOperation;
    readonly requestMayHaveSucceeded?: boolean;
    readonly retryAfter?: string | null;
    readonly now?: Date;
  },
): InstanceOutcome {
  const existing = objectRecord(error)?.instanceOutcome;
  if (isInstanceOutcome(existing)) {
    return existing;
  }
  return classifyInstanceOutcome({
    outcome: "failure",
    error,
    ...options,
  });
}

function isInstanceOutcome(value: unknown): value is InstanceOutcome {
  const record = objectRecord(value);
  return (
    typeof record?.classification === "string" &&
    typeof record.code === "string"
  );
}

function classifyFailure(
  error: unknown,
  status: number | undefined,
): {
  readonly classification: "recoverable_definite" | "permanent";
  readonly code: InstanceFailureCode;
} {
  const record = objectRecord(error);
  const remoteCode = typeof record?.code === "string" ? record.code : undefined;
  if (remoteCode) {
    const remote = REMOTE_CODE_CLASSIFICATIONS[remoteCode];
    if (remote) {
      return remote;
    }
    if (TIMEOUT_ERROR_CODES.has(remoteCode)) {
      return {
        classification: "recoverable_definite",
        code: INSTANCE_FAILURE_CODES.timeout,
      };
    }
    if (CONNECTION_ERROR_CODES.has(remoteCode)) {
      return {
        classification: "recoverable_definite",
        code: INSTANCE_FAILURE_CODES.connection,
      };
    }
  }

  if (record?.name === "AbortError" || record?.name === "TaskCancelledError") {
    return {
      classification: "recoverable_definite",
      code: INSTANCE_FAILURE_CODES.timeout,
    };
  }

  if (status === 401) {
    return {
      classification: "permanent",
      code: INSTANCE_FAILURE_CODES.authorizationInvalid,
    };
  }
  if (status === 403) {
    return {
      classification: "permanent",
      code: INSTANCE_FAILURE_CODES.permissionDenied,
    };
  }
  if (status === 404) {
    return {
      classification: "permanent",
      code: INSTANCE_FAILURE_CODES.resourceMissing,
    };
  }
  if (status === 406) {
    return {
      classification: "permanent",
      code: INSTANCE_FAILURE_CODES.incompatible,
    };
  }
  if (status === 408) {
    return {
      classification: "recoverable_definite",
      code: INSTANCE_FAILURE_CODES.timeout,
    };
  }
  if (status === 425) {
    return {
      classification: "recoverable_definite",
      code: INSTANCE_FAILURE_CODES.serverUnavailable,
    };
  }
  if (status === 429) {
    return {
      classification: "recoverable_definite",
      code: INSTANCE_FAILURE_CODES.rateLimited,
    };
  }
  if (status !== undefined && status >= 500 && status <= 599) {
    return {
      classification: "recoverable_definite",
      code: INSTANCE_FAILURE_CODES.serverUnavailable,
    };
  }
  if (status !== undefined && status >= 400 && status <= 499) {
    return {
      classification: "permanent",
      code: INSTANCE_FAILURE_CODES.requestInvalid,
    };
  }
  if (error instanceof SyntaxError) {
    return {
      classification: "permanent",
      code: INSTANCE_FAILURE_CODES.responseInvalid,
    };
  }
  if (error instanceof TypeError) {
    return {
      classification: "recoverable_definite",
      code: INSTANCE_FAILURE_CODES.connection,
    };
  }

  return {
    classification: "permanent",
    code: INSTANCE_FAILURE_CODES.unknown,
  };
}

function isPotentiallyAmbiguousWriteFailure(
  error: unknown,
  status: number | undefined,
): boolean {
  if (status === 408 || status === 425 || status === 429) {
    return false;
  }
  if (status !== undefined && status >= 400 && status <= 499) {
    return false;
  }
  const record = objectRecord(error);
  return record?.code !== "remote_rate_limited";
}

function errorStatus(error: unknown): number | undefined {
  const record = objectRecord(error);
  if (!record) {
    return undefined;
  }
  if (typeof record.status === "number") {
    return record.status;
  }
  if (typeof record.statusCode === "number") {
    return record.statusCode;
  }
  const response = objectRecord(record.response);
  return typeof response?.status === "number" ? response.status : undefined;
}

function errorRetryAfter(error: unknown): string | null | undefined {
  const response = objectRecord(objectRecord(error)?.response);
  const headers = objectRecord(response?.headers);
  if (!headers) {
    return undefined;
  }
  if (typeof headers.get === "function") {
    const value = headers.get("retry-after");
    return typeof value === "string" ? value : undefined;
  }
  const value = headers["retry-after"] ?? headers["Retry-After"];
  return typeof value === "string" ? value : undefined;
}

function parseRetryAfter(
  rawValue: string | null | undefined,
  now: Date,
): Date | undefined {
  if (rawValue === null || rawValue === undefined) {
    return undefined;
  }
  const value = rawValue.trim();
  if (/^[0-9]+$/.test(value)) {
    const seconds = Number(value);
    if (Number.isSafeInteger(seconds)) {
      return new Date(now.getTime() + seconds * 1_000);
    }
    return undefined;
  }
  if (
    !/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(
      value,
    )
  ) {
    return undefined;
  }
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    return undefined;
  }
  return new Date(Math.max(timestamp, now.getTime()));
}

function objectRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}
