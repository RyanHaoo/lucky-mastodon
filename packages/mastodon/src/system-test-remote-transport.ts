import type { Fetch } from "@atproto-labs/fetch-node";

import { normalizeRemoteMastodonOrigin } from "./remote-origin-policy.js";

interface SystemTestRemoteTransportOptions {
  readonly enabled: boolean;
  readonly appOrigin: string;
  readonly botOrigin: string;
  readonly botApiOrigin: string;
  readonly remoteOrigin?: string;
  readonly transportOrigin?: string;
}

interface PlatformRequest {
  readonly method: string;
  readonly headers: unknown;
  readonly signal: unknown;
  arrayBuffer(): Promise<ArrayBuffer>;
}

interface PlatformHeaders {
  set(name: string, value: string): void;
}

interface PlatformUrl {
  readonly href: string;
  readonly hostname: string;
  readonly origin: string;
  readonly pathname: string;
  readonly search: string;
}

const PlatformUrl = (
  globalThis as unknown as {
    readonly URL: new (input: string, base?: string) => PlatformUrl;
  }
).URL;
const PlatformRequest = (
  globalThis as unknown as {
    readonly Request: new (input: unknown, init?: unknown) => PlatformRequest;
  }
).Request;
const PlatformHeaders = (
  globalThis as unknown as {
    readonly Headers: new (init?: unknown) => PlatformHeaders;
  }
).Headers;
const platformFetch = (globalThis as unknown as { readonly fetch: Fetch })
  .fetch;

export function createSystemTestRemoteMastodonFetch(
  options: SystemTestRemoteTransportOptions,
): Fetch | undefined {
  const configured = Boolean(options.remoteOrigin || options.transportOrigin);
  if (!configured) return undefined;
  if (!options.enabled) {
    throw new Error("System-test remote transport requires explicit test mode");
  }
  if (!options.remoteOrigin || !options.transportOrigin) {
    throw new Error("System-test remote transport mapping is incomplete");
  }

  const appOrigin = new PlatformUrl(options.appOrigin).origin;
  const botOrigin = new PlatformUrl(options.botOrigin).origin;
  const botApiOrigin = new PlatformUrl(options.botApiOrigin).origin;
  const transportOrigin = new PlatformUrl(options.transportOrigin).origin;
  if (
    !isLoopbackHostname(new PlatformUrl(appOrigin).hostname) ||
    !isLoopbackHostname(new PlatformUrl(botOrigin).hostname) ||
    transportOrigin !== botApiOrigin
  ) {
    throw new Error("System-test remote transport harness binding is invalid");
  }

  const remoteOrigin = normalizeRemoteMastodonOrigin(options.remoteOrigin);
  return async function mappedSystemTestFetch(input, init) {
    const original = new PlatformRequest(input, init);
    const originalUrl = new PlatformUrl(
      typeof input === "string"
        ? input
        : ((input as unknown as { readonly url?: string }).url ??
            String(input)),
    );
    if (originalUrl.origin !== remoteOrigin) {
      throw new Error("System-test remote transport origin mismatch");
    }
    const mappedUrl = new PlatformUrl(
      `${originalUrl.pathname}${originalUrl.search}`,
      transportOrigin,
    );
    const headers = new PlatformHeaders(original.headers);
    headers.set("x-lucky-mastodon-test-origin", remoteOrigin);
    const body =
      original.method === "GET" || original.method === "HEAD"
        ? undefined
        : await original.arrayBuffer();
    return platformFetch(mappedUrl.href, {
      method: original.method,
      headers,
      body,
      redirect: "manual",
      signal: original.signal,
    } as never);
  };
}

function isLoopbackHostname(hostname: string): boolean {
  return (
    hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]"
  );
}
