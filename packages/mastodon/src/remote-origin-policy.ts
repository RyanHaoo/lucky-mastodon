import {
  type Fetch,
  isUnicastIpHostname,
  safeFetchWrap,
} from "@atproto-labs/fetch-node";

interface PlatformUrl {
  hash: string;
  hostname: string;
  readonly href: string;
  readonly origin: string;
  password: string;
  pathname: string;
  port: string;
  readonly protocol: string;
  readonly search: string;
  username: string;
}

const PlatformUrl = (
  globalThis as unknown as {
    readonly URL: new (input: string, base?: string) => PlatformUrl;
  }
).URL;

export const REMOTE_MASTODON_ORIGIN_ERROR_CODES = {
  blocked: "remote_origin_blocked",
  crossOriginRedirect: "remote_cross_origin_redirect",
  invalid: "remote_origin_invalid",
  unsafe: "remote_destination_unsafe",
} as const;

export type RemoteMastodonOriginErrorCode =
  (typeof REMOTE_MASTODON_ORIGIN_ERROR_CODES)[keyof typeof REMOTE_MASTODON_ORIGIN_ERROR_CODES];

export const MASTODON_INSTANCE_ORIGIN_ERROR_CODES =
  REMOTE_MASTODON_ORIGIN_ERROR_CODES;
export type MastodonInstanceOriginErrorCode = RemoteMastodonOriginErrorCode;

export class RemoteMastodonOriginError extends Error {
  readonly code: RemoteMastodonOriginErrorCode;

  constructor(code: RemoteMastodonOriginErrorCode, message: string) {
    super(message);
    this.name = "RemoteMastodonOriginError";
    this.code = code;
  }
}

export { RemoteMastodonOriginError as MastodonInstanceOriginError };

function invalidOrigin(message: string): never {
  throw new RemoteMastodonOriginError(
    REMOTE_MASTODON_ORIGIN_ERROR_CODES.invalid,
    message,
  );
}

export function normalizeRemoteMastodonOrigin(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return invalidOrigin("Remote origin must not be empty");
  }

  let url: PlatformUrl;
  try {
    url = new PlatformUrl(trimmed);
  } catch {
    return invalidOrigin("Remote origin must be an absolute URL");
  }

  if (url.protocol !== "https:") {
    return invalidOrigin("Remote origin must use HTTPS");
  }
  if (url.username.length > 0 || url.password.length > 0) {
    return invalidOrigin("Remote origin must not contain credentials");
  }
  if (url.port.length > 0 && url.port !== "443") {
    return invalidOrigin("Remote origin must use the default HTTPS port");
  }
  if (url.pathname !== "/" || url.search.length > 0 || url.hash.length > 0) {
    return invalidOrigin(
      "Remote origin must not contain a path, query, or fragment",
    );
  }

  url.hostname = url.hostname.replace(/\.$/, "").toLowerCase();
  if (isUnicastIpHostname(url.hostname) !== undefined) {
    return invalidOrigin("Remote origin must use a DNS hostname");
  }
  url.port = "";
  return url.origin;
}

/**
 * Normalizes any guarded Mastodon API origin. The remote-prefixed export is
 * retained while application consumers migrate to instance-oriented naming.
 */
export function normalizeMastodonInstanceOrigin(value: string): string {
  return normalizeRemoteMastodonOrigin(value);
}

export function normalizeUniqueMastodonInstanceOrigins(
  values: readonly string[],
): readonly string[] {
  const normalized = values.map(normalizeMastodonInstanceOrigin);
  if (new Set(normalized).size !== normalized.length) {
    throw new RemoteMastodonOriginError(
      REMOTE_MASTODON_ORIGIN_ERROR_CODES.invalid,
      "Mastodon instance origins must be unique after normalization",
    );
  }
  return Object.freeze(normalized);
}

export function parseBlockedMastodonOrigins(
  value: string | undefined,
): ReadonlySet<string> {
  const origins = new Set<string>();
  for (const entry of (value ?? "").split(",")) {
    const trimmed = entry.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const origin = normalizeRemoteMastodonOrigin(trimmed);
    if (origins.has(origin)) {
      throw new RemoteMastodonOriginError(
        REMOTE_MASTODON_ORIGIN_ERROR_CODES.invalid,
        "Remote blocked-origin configuration contains a duplicate",
      );
    }
    origins.add(origin);
  }
  return origins;
}

export function assertRemoteMastodonOriginAllowed(
  origin: string,
  blockedOrigins: ReadonlySet<string>,
): string {
  const normalized = normalizeRemoteMastodonOrigin(origin);
  if (blockedOrigins.has(normalized)) {
    throw new RemoteMastodonOriginError(
      REMOTE_MASTODON_ORIGIN_ERROR_CODES.blocked,
      "Remote origin is blocked",
    );
  }
  return normalized;
}

export function assertMastodonInstanceOriginAllowed(
  origin: string,
  blockedOrigins: ReadonlySet<string>,
): string {
  return assertRemoteMastodonOriginAllowed(origin, blockedOrigins);
}

export function assertConfiguredMastodonOriginAllowed(
  configuredOrigin: string,
  blockedOrigins: ReadonlySet<string>,
): string {
  return assertMastodonInstanceOriginAllowed(configuredOrigin, blockedOrigins);
}

export function isRemoteIpHostnameAllowed(hostname: string): boolean {
  return isUnicastIpHostname(hostname) === true;
}

export function assertSameOriginRemoteRedirect(
  currentUrl: string,
  location: string,
  boundOrigin: string,
): PlatformUrl {
  let next: PlatformUrl;
  try {
    next = new PlatformUrl(location, currentUrl);
  } catch {
    throw new RemoteMastodonOriginError(
      REMOTE_MASTODON_ORIGIN_ERROR_CODES.invalid,
      "Remote redirect location is invalid",
    );
  }
  if (next.origin !== normalizeRemoteMastodonOrigin(boundOrigin)) {
    throw new RemoteMastodonOriginError(
      REMOTE_MASTODON_ORIGIN_ERROR_CODES.crossOriginRedirect,
      "Remote redirect changed origin",
    );
  }
  return next;
}

export interface SafeRemoteMastodonFetchOptions<C = unknown> {
  readonly fetch?: Fetch<C>;
  readonly responseMaxSize?: number;
  readonly timeout?: number;
}

export function createSafeRemoteMastodonFetch<C = unknown>(
  options: SafeRemoteMastodonFetchOptions<C> = {},
): Fetch<C> {
  const injected = options.fetch !== undefined;
  return safeFetchWrap({
    fetch: options.fetch,
    responseMaxSize: options.responseMaxSize ?? 4 * 1024 * 1024,
    timeout: options.timeout ?? 10_000,
    ssrfProtection: !injected,
    allowCustomPort: false,
    allowHttp: false,
    allowIpHost: false,
    allowPrivateIps: injected,
    allowImplicitRedirect: false,
    forbiddenDomainNames: injected ? [] : undefined,
  });
}

export type SafeMastodonInstanceFetchOptions<C = unknown> =
  SafeRemoteMastodonFetchOptions<C>;

export function createSafeMastodonInstanceFetch<C = unknown>(
  options: SafeMastodonInstanceFetchOptions<C> = {},
): Fetch<C> {
  return createSafeRemoteMastodonFetch(options);
}
