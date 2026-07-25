import type { Fetch } from "@atproto-labs/fetch-node";

import {
  classifyInstanceError,
  type InstanceOperation,
  type InstanceOutcome,
} from "./instance-failure.js";
import {
  type MastodonAccountDto,
  type MastodonReplyDescendantDto,
  type MastodonStatusDto,
  type NormalizedMastodonAccount,
  type NormalizedMastodonAccountPage,
  type NormalizedMastodonReplyContext,
  type NormalizedMastodonStatus,
  normalizeMastodonAccount,
  normalizeMastodonAccountPage,
  normalizeMastodonReplyContext,
  normalizeMastodonStatus,
  normalizeMastodonWebfingerDomain,
  requireCanonicalMastodonUriOnOrigin,
  type SupportedPublicGiveawayVisibility,
} from "./public-giveaway-core.js";
import {
  assertSameOriginRemoteRedirect,
  createSafeRemoteMastodonFetch,
  normalizeRemoteMastodonOrigin,
} from "./remote-origin-policy.js";

export const MASTODON_EVENT_BASE_SCOPES = Object.freeze([
  "read:accounts",
  "read:blocks",
  "read:statuses",
] as const);

export const MASTODON_EVENT_RESOLUTION_SCOPES = Object.freeze([
  "read:accounts",
  "read:blocks",
  "read:search",
  "read:statuses",
] as const);

export const MASTODON_REPLY_CONTEXT_TIMEOUT_MS = 30_000;
export const MASTODON_REPLY_CONTEXT_MAX_BYTES = 64 * 1024 * 1024;
export const MASTODON_REPLY_CONTEXT_DESCENDANT_LIMIT = 4_096;

export const REMOTE_MASTODON_ERROR_CODES = {
  appRegistrationFailed: "remote_app_registration_failed",
  authorMismatch: "remote_author_mismatch",
  crossOriginRedirect: "remote_cross_origin_redirect",
  denied: "remote_denied",
  metadataIncompatible: "remote_oauth_metadata_incompatible",
  networkError: "remote_network_error",
  notFound: "remote_not_found",
  oauthExchangeFailed: "remote_oauth_exchange_failed",
  oauthApplicationInvalid: "remote_oauth_application_invalid",
  oauthScopeInsufficient: "remote_oauth_scope_insufficient",
  pkceUnsupported: "remote_pkce_unsupported",
  rateLimited: "remote_rate_limited",
  responseInvalid: "remote_response_invalid",
  responseTooLarge: "remote_response_too_large",
  revocationUnconfirmed: "remote_revocation_unconfirmed",
  scopeUnsupported: "remote_scope_unsupported",
  serverError: "remote_server_error",
  statusMismatch: "remote_status_mismatch",
  statusUnavailable: "remote_status_unavailable",
  timeout: "remote_timeout",
} as const;

export type RemoteMastodonErrorCode =
  (typeof REMOTE_MASTODON_ERROR_CODES)[keyof typeof REMOTE_MASTODON_ERROR_CODES];

export class RemoteMastodonError extends Error {
  readonly code: RemoteMastodonErrorCode | "remote_cross_origin_redirect";
  readonly instanceOutcome: InstanceOutcome;
  readonly retryable: boolean;
  readonly statusClass?: number;

  constructor(
    code: RemoteMastodonErrorCode | "remote_cross_origin_redirect",
    options: {
      readonly retryable?: boolean;
      readonly statusClass?: number;
      readonly instanceOutcome?: InstanceOutcome;
    } = {},
  ) {
    super(code);
    this.name = "RemoteMastodonError";
    this.code = code;
    this.instanceOutcome =
      options.instanceOutcome ??
      classifyInstanceError(
        { code },
        {
          operation: "read",
          requestMayHaveSucceeded: false,
        },
      );
    this.retryable =
      options.retryable ??
      this.instanceOutcome.classification.startsWith("recoverable_");
    this.statusClass = options.statusClass;
  }
}

interface PlatformUrl {
  readonly href: string;
  readonly origin: string;
  readonly searchParams: {
    append(name: string, value: string): void;
    getAll(name: string): string[];
  };
}

const PlatformUrl = (
  globalThis as unknown as {
    readonly URL: new (input: string, base?: string) => PlatformUrl;
  }
).URL;

const PlatformTextEncoder = (
  globalThis as unknown as {
    readonly TextEncoder: new () => {
      encode(input: string): { readonly byteLength: number };
    };
  }
).TextEncoder;

const platformFetch = (globalThis as unknown as { readonly fetch: Fetch })
  .fetch;

type FetchInit = NonNullable<Parameters<Fetch>[1]>;
type FetchResponse = Awaited<ReturnType<Fetch>>;
const PlatformAbortSignal = (
  globalThis as unknown as {
    readonly AbortSignal: {
      timeout(milliseconds: number): NonNullable<FetchInit["signal"]>;
    };
  }
).AbortSignal;

export interface RemoteMastodonOAuthMetadata {
  readonly issuer: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly revocationEndpoint: string;
  readonly appRegistrationEndpoint: string;
}

export interface RemoteMastodonRegistration {
  readonly clientId: string;
  readonly clientSecret: string;
}

export interface RemoteMastodonToken {
  readonly accessToken: string;
  readonly grantedScopes: readonly string[];
}

export interface AuthoritativeStatusBinding {
  readonly canonicalStatusUri?: string | null;
  readonly statusUrl?: string | null;
  readonly mastodonStatusId?: string | null;
  readonly canonicalActorUri?: string | null;
  readonly mastodonAccountId: string;
  readonly visibility: SupportedPublicGiveawayVisibility;
}

export interface MastodonAccountIdentityBinding {
  readonly canonicalActorUri?: string | null;
  readonly mastodonAccountId?: string | null;
}

export interface RemoteMastodonClientOptions {
  readonly origin: string;
  readonly fetch?: Fetch;
  /**
   * Hoster-controlled REST transport override for the configured connection.
   * Dynamic connections must omit this so guarded origin policy stays active.
   */
  readonly trustedApiOrigin?: string;
}

export interface RemoteMastodonClient {
  loadInstanceDomain(): Promise<string>;
  discoverOAuthMetadata(
    requiredScopes?: readonly string[],
  ): Promise<RemoteMastodonOAuthMetadata>;
  registerApplication(input: {
    callbackUri: string;
    website: string;
    scopes?: readonly string[];
  }): Promise<RemoteMastodonRegistration>;
  verifyApplicationRegistration(
    accessToken: string,
    input: {
      callbackUri: string;
      requiredScopes: readonly string[];
    },
  ): Promise<void>;
  buildAuthorizationUrl(input: {
    authorizationEndpoint: string;
    callbackUri: string;
    clientId: string;
    state: string;
    codeChallenge: string;
    scopes: readonly string[];
  }): string;
  exchangeAuthorizationCode(input: {
    code: string;
    codeVerifier: string;
    callbackUri: string;
    clientId: string;
    clientSecret: string;
    requiredScopes: readonly string[];
  }): Promise<RemoteMastodonToken>;
  verifyCredentials(
    accessToken: string,
    binding?: MastodonAccountIdentityBinding,
  ): Promise<NormalizedMastodonAccount>;
  resolveAuthoritativeStatus(
    accessToken: string,
    binding: AuthoritativeStatusBinding,
  ): Promise<NormalizedMastodonStatus>;
  readAuthoritativeStatus(
    accessToken: string,
    mastodonStatusId: string,
    binding: AuthoritativeStatusBinding,
  ): Promise<NormalizedMastodonStatus>;
  listFavorites(
    accessToken: string,
    mastodonStatusId: string,
    cursor?: string | null,
  ): Promise<NormalizedMastodonAccountPage>;
  listBoosts(
    accessToken: string,
    mastodonStatusId: string,
    cursor?: string | null,
  ): Promise<NormalizedMastodonAccountPage>;
  readReplyContext(
    accessToken: string,
    mastodonStatusId: string,
  ): Promise<NormalizedMastodonReplyContext>;
  listBlocks(
    accessToken: string,
    cursor?: string | null,
  ): Promise<NormalizedMastodonAccountPage>;
  revokeToken(input: {
    accessToken: string;
    clientId: string;
    clientSecret: string;
  }): Promise<void>;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const JSON_LIMITS = {
  oauth: 256 * 1024,
  identity: 1024 * 1024,
  accounts: 4 * 1024 * 1024,
  context: MASTODON_REPLY_CONTEXT_MAX_BYTES,
} as const;

export function createRemoteMastodonClient(
  options: RemoteMastodonClientOptions,
): RemoteMastodonClient {
  const origin = options.trustedApiOrigin
    ? new PlatformUrl(options.origin).origin
    : normalizeRemoteMastodonOrigin(options.origin);
  const requestOrigin = options.trustedApiOrigin
    ? new PlatformUrl(options.trustedApiOrigin).origin
    : origin;
  const defaultFetch = options.trustedApiOrigin
    ? (options.fetch ?? platformFetch)
    : createSafeRemoteMastodonFetch({
        fetch: options.fetch,
        responseMaxSize: JSON_LIMITS.accounts,
        timeout: 10_000,
      });
  const contextFetch = options.trustedApiOrigin
    ? (options.fetch ?? platformFetch)
    : createSafeRemoteMastodonFetch({
        fetch: options.fetch,
        responseMaxSize: JSON_LIMITS.context,
        timeout: MASTODON_REPLY_CONTEXT_TIMEOUT_MS,
      });
  let instanceDomainPromise: Promise<string> | undefined;

  async function request(
    pathOrUrl: string,
    init: FetchInit,
    requestOptions: {
      readonly followGetRedirects?: boolean;
      readonly profile?: "default" | "reply_context";
    } = {},
  ): Promise<FetchResponse> {
    const requested = new PlatformUrl(pathOrUrl, origin);
    if (requested.origin !== origin) {
      throw new RemoteMastodonError(
        REMOTE_MASTODON_ERROR_CODES.crossOriginRedirect,
      );
    }
    let url = new PlatformUrl(
      new PlatformUrl(requested.href).href.slice(origin.length),
      requestOrigin,
    ).href;

    for (let redirectCount = 0; redirectCount <= 3; redirectCount += 1) {
      let response: FetchResponse;
      try {
        const requestFetch =
          requestOptions.profile === "reply_context"
            ? contextFetch
            : defaultFetch;
        response = await requestFetch(url, {
          ...init,
          ...(options.trustedApiOrigin && init.signal === undefined
            ? {
                signal: PlatformAbortSignal.timeout(
                  requestOptions.profile === "reply_context"
                    ? MASTODON_REPLY_CONTEXT_TIMEOUT_MS
                    : 10_000,
                ),
              }
            : {}),
          redirect: "manual",
        });
      } catch (error) {
        if (error instanceof RemoteMastodonError) {
          throw error;
        }
        const name =
          typeof error === "object" && error !== null && "name" in error
            ? error.name
            : undefined;
        const operation = requestOperation(init.method);
        throw new RemoteMastodonError(
          name === "AbortError"
            ? REMOTE_MASTODON_ERROR_CODES.timeout
            : REMOTE_MASTODON_ERROR_CODES.networkError,
          {
            instanceOutcome: classifyInstanceError(error, {
              operation,
              requestMayHaveSucceeded: operation === "write",
            }),
            retryable: true,
          },
        );
      }

      if (!REDIRECT_STATUSES.has(response.status)) {
        return response;
      }
      const location = response.headers.get("location");
      if (
        requestOptions.followGetRedirects !== true ||
        init.method !== "GET" ||
        location === null ||
        redirectCount === 3
      ) {
        throw new RemoteMastodonError(
          REMOTE_MASTODON_ERROR_CODES.crossOriginRedirect,
        );
      }
      try {
        url = options.trustedApiOrigin
          ? requireSameOriginRedirect(url, location, requestOrigin)
          : assertSameOriginRemoteRedirect(url, location, origin).href;
      } catch {
        throw new RemoteMastodonError(
          REMOTE_MASTODON_ERROR_CODES.crossOriginRedirect,
        );
      }
    }
    throw new RemoteMastodonError(
      REMOTE_MASTODON_ERROR_CODES.crossOriginRedirect,
    );
  }

  async function requestJson(
    pathOrUrl: string,
    init: FetchInit,
    maxBytes: number,
    requestOptions: {
      readonly followGetRedirects?: boolean;
      readonly profile?: "default" | "reply_context";
    } = {},
  ): Promise<{ readonly value: unknown; readonly response: FetchResponse }> {
    const response = await request(pathOrUrl, init, requestOptions);
    if (!response.ok) {
      throw classifyHttpError(
        response,
        requestOperation(init.method),
        init.method !== "GET",
      );
    }
    const declaredLength = response.headers.get("content-length");
    if (
      declaredLength !== null &&
      Number.isFinite(Number(declaredLength)) &&
      Number(declaredLength) > maxBytes
    ) {
      throw new RemoteMastodonError(
        REMOTE_MASTODON_ERROR_CODES.responseTooLarge,
      );
    }
    let text: string;
    try {
      text = await response.text();
    } catch {
      throw new RemoteMastodonError(
        REMOTE_MASTODON_ERROR_CODES.responseTooLarge,
      );
    }
    if (new PlatformTextEncoder().encode(text).byteLength > maxBytes) {
      throw new RemoteMastodonError(
        REMOTE_MASTODON_ERROR_CODES.responseTooLarge,
      );
    }
    try {
      return { value: JSON.parse(text), response };
    } catch {
      throw new RemoteMastodonError(
        REMOTE_MASTODON_ERROR_CODES.responseInvalid,
      );
    }
  }

  function loadInstanceDomain(): Promise<string> {
    if (instanceDomainPromise !== undefined) {
      return instanceDomainPromise;
    }

    const pending = requestJson(
      "/api/v2/instance",
      { method: "GET", headers: { accept: "application/json" } },
      JSON_LIMITS.identity,
      { followGetRedirects: true },
    ).then(({ value }) =>
      normalizeMastodonWebfingerDomain(
        requireString(requireObject(value), "domain"),
      ),
    );
    instanceDomainPromise = pending;
    void pending.catch(() => {
      if (instanceDomainPromise === pending) {
        instanceDomainPromise = undefined;
      }
    });
    return pending;
  }

  return {
    loadInstanceDomain,

    async discoverOAuthMetadata(
      requiredScopes = MASTODON_EVENT_RESOLUTION_SCOPES,
    ) {
      const normalizedRequiredScopes = normalizeEventScopes(requiredScopes);
      const { value } = await requestJson(
        "/.well-known/oauth-authorization-server",
        { method: "GET", headers: { accept: "application/json" } },
        JSON_LIMITS.oauth,
        { followGetRedirects: true },
      );
      const object = requireObject(value);
      const issuerUrl = sameOriginUrl(requireString(object, "issuer"), origin);
      const issuer = new PlatformUrl(issuerUrl).origin;
      const authorizationEndpoint = sameOriginUrl(
        requireString(object, "authorization_endpoint"),
        origin,
      );
      const tokenEndpoint = sameOriginUrl(
        requireString(object, "token_endpoint"),
        origin,
      );
      const revocationEndpoint = sameOriginUrl(
        requireString(object, "revocation_endpoint"),
        origin,
      );
      const appRegistrationEndpoint = sameOriginUrl(
        requireString(object, "app_registration_endpoint"),
        origin,
      );
      if (issuer !== origin || issuerUrl !== `${origin}/`) {
        throw new RemoteMastodonError(
          REMOTE_MASTODON_ERROR_CODES.metadataIncompatible,
        );
      }
      requireStringArray(object, "grant_types_supported", [
        "authorization_code",
      ]);
      if (
        !requireStringArray(
          object,
          "code_challenge_methods_supported",
        ).includes("S256")
      ) {
        throw new RemoteMastodonError(
          REMOTE_MASTODON_ERROR_CODES.pkceUnsupported,
        );
      }
      const scopes = requireStringArray(object, "scopes_supported");
      if (!normalizedRequiredScopes.every((scope) => scopes.includes(scope))) {
        throw new RemoteMastodonError(
          REMOTE_MASTODON_ERROR_CODES.scopeUnsupported,
        );
      }
      return Object.freeze({
        issuer,
        authorizationEndpoint,
        tokenEndpoint,
        revocationEndpoint,
        appRegistrationEndpoint,
      });
    },

    async registerApplication(input) {
      const scopes = normalizeEventScopes(
        input.scopes ?? MASTODON_EVENT_RESOLUTION_SCOPES,
      );
      const { value } = await requestJson(
        "/api/v1/apps",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            client_name: "Lucky Mastodon",
            redirect_uris: [input.callbackUri],
            scopes: scopes.join(" "),
            website: input.website,
          }),
        },
        JSON_LIMITS.oauth,
      );
      const object = requireObject(value);
      return Object.freeze({
        clientId: requireString(object, "client_id"),
        clientSecret: requireString(object, "client_secret"),
      });
    },

    async verifyApplicationRegistration(accessToken, input) {
      const requiredScopes = normalizeEventScopes(input.requiredScopes);
      const { value } = await requestJson(
        "/api/v1/apps/verify_credentials",
        authorizedGet(accessToken),
        JSON_LIMITS.oauth,
      );
      const object = requireObject(value);
      const registeredScopes = requireStringArray(object, "scopes");
      const redirectUrisValue = object.redirect_uris;
      const redirectUris = Array.isArray(redirectUrisValue)
        ? requireStringArray(object, "redirect_uris")
        : requireString(object, "redirect_uri").split(/\s+/).filter(Boolean);
      if (
        !requiredScopes.every((scope) => registeredScopes.includes(scope)) ||
        !redirectUris.includes(input.callbackUri)
      ) {
        throw new RemoteMastodonError(
          REMOTE_MASTODON_ERROR_CODES.oauthApplicationInvalid,
        );
      }
    },

    buildAuthorizationUrl(input) {
      const scopes = normalizeEventScopes(input.scopes);
      const url = new PlatformUrl(
        sameOriginUrl(input.authorizationEndpoint, origin),
      );
      url.searchParams.append("response_type", "code");
      url.searchParams.append("client_id", input.clientId);
      url.searchParams.append("redirect_uri", input.callbackUri);
      url.searchParams.append("scope", scopes.join(" "));
      url.searchParams.append("state", input.state);
      url.searchParams.append("code_challenge", input.codeChallenge);
      url.searchParams.append("code_challenge_method", "S256");
      return url.href;
    },

    async exchangeAuthorizationCode(input) {
      const requiredScopes = normalizeEventScopes(input.requiredScopes);
      const { value } = await requestJson(
        "/oauth/token",
        {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: formEncode({
            grant_type: "authorization_code",
            code: input.code,
            redirect_uri: input.callbackUri,
            client_id: input.clientId,
            client_secret: input.clientSecret,
            code_verifier: input.codeVerifier,
          }),
        },
        JSON_LIMITS.oauth,
      );
      const object = requireObject(value);
      const grantedScopes = requireString(object, "scope")
        .split(/\s+/)
        .filter(Boolean)
        .sort();
      if (!requiredScopes.every((scope) => grantedScopes.includes(scope))) {
        throw new RemoteMastodonError(
          REMOTE_MASTODON_ERROR_CODES.oauthScopeInsufficient,
        );
      }
      return Object.freeze({
        accessToken: requireString(object, "access_token"),
        grantedScopes: Object.freeze(grantedScopes),
      });
    },

    async verifyCredentials(accessToken, binding = {}) {
      const instanceDomain = await loadInstanceDomain();
      const { value } = await requestJson(
        "/api/v1/accounts/verify_credentials",
        authorizedGet(accessToken),
        JSON_LIMITS.identity,
      );
      const account = normalizeMastodonAccount(
        accountDtoForConnection(value),
        origin,
        instanceDomain,
      );
      const expectedActor = binding.canonicalActorUri
        ? requireCanonicalMastodonUriOnOrigin(
            binding.canonicalActorUri,
            origin,
            "Bound actor URI",
          )
        : null;
      if (
        (expectedActor !== null &&
          account.canonicalActorUri !== expectedActor) ||
        (binding.mastodonAccountId != null &&
          account.mastodonAccountId !== binding.mastodonAccountId)
      ) {
        throw new RemoteMastodonError(
          REMOTE_MASTODON_ERROR_CODES.authorMismatch,
        );
      }
      return account;
    },

    async resolveAuthoritativeStatus(accessToken, binding) {
      if (
        !binding.canonicalStatusUri &&
        !binding.statusUrl &&
        binding.mastodonStatusId
      ) {
        return this.readAuthoritativeStatus(
          accessToken,
          binding.mastodonStatusId,
          binding,
        );
      }
      const searchTarget = binding.canonicalStatusUri ?? binding.statusUrl;
      if (!searchTarget) {
        throw new RemoteMastodonError(
          REMOTE_MASTODON_ERROR_CODES.statusUnavailable,
        );
      }
      const instanceDomain = await loadInstanceDomain();
      const url = new PlatformUrl("/api/v2/search", origin);
      url.searchParams.append("q", searchTarget);
      url.searchParams.append("type", "statuses");
      url.searchParams.append("resolve", "true");
      url.searchParams.append("limit", "1");
      const { value } = await requestJson(
        url.href,
        authorizedGet(accessToken),
        JSON_LIMITS.identity,
      );
      const statuses = requireArray(requireObject(value), "statuses");
      if (statuses.length !== 1) {
        throw new RemoteMastodonError(
          REMOTE_MASTODON_ERROR_CODES.statusUnavailable,
        );
      }
      return validateStatusBinding(
        statuses[0],
        origin,
        binding,
        instanceDomain,
      );
    },

    async readAuthoritativeStatus(accessToken, mastodonStatusId, binding) {
      const instanceDomain = await loadInstanceDomain();
      const { value } = await requestJson(
        `/api/v1/statuses/${encodeURIComponent(mastodonStatusId)}`,
        authorizedGet(accessToken),
        JSON_LIMITS.identity,
      );
      return validateStatusBinding(value, origin, binding, instanceDomain);
    },

    async listFavorites(accessToken, mastodonStatusId, cursor = null) {
      return readAccountPage(
        `/api/v1/statuses/${encodeURIComponent(mastodonStatusId)}/favourited_by`,
        accessToken,
        cursor,
      );
    },

    async listBoosts(accessToken, mastodonStatusId, cursor = null) {
      return readAccountPage(
        `/api/v1/statuses/${encodeURIComponent(mastodonStatusId)}/reblogged_by`,
        accessToken,
        cursor,
      );
    },

    async readReplyContext(accessToken, mastodonStatusId) {
      const instanceDomain = await loadInstanceDomain();
      const { value, response } = await requestJson(
        `/api/v1/statuses/${encodeURIComponent(mastodonStatusId)}/context`,
        authorizedGet(accessToken),
        JSON_LIMITS.context,
        { profile: "reply_context" },
      );
      const context = requireObject(value);
      const descendants = requireArray(context, "descendants").map(
        replyDescendantDtoForConnection,
      );
      const refreshHeader = response.headers.get("mastodon-async-refresh");
      return normalizeMastodonReplyContext({
        descendants,
        targetStatusId: mastodonStatusId,
        sourceInstanceOrigin: origin,
        webfingerDomain: instanceDomain,
        asyncRefreshPending:
          refreshHeader !== null && refreshHeader.trim().length > 0,
        retryAfterSeconds: parseAsyncRefreshRetrySeconds(refreshHeader),
        descendantLimit: MASTODON_REPLY_CONTEXT_DESCENDANT_LIMIT,
      });
    },

    async listBlocks(accessToken, cursor = null) {
      return readAccountPage("/api/v1/blocks", accessToken, cursor);
    },

    async revokeToken(input) {
      const response = await request("/oauth/revoke", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: formEncode({
          client_id: input.clientId,
          client_secret: input.clientSecret,
          token: input.accessToken,
        }),
      });
      if (!response.ok) {
        throw new RemoteMastodonError(
          REMOTE_MASTODON_ERROR_CODES.revocationUnconfirmed,
        );
      }
    },
  };

  async function readAccountPage(
    path: string,
    accessToken: string,
    cursor: string | null,
  ): Promise<NormalizedMastodonAccountPage> {
    const instanceDomain = await loadInstanceDomain();
    const url = new PlatformUrl(path, origin);
    url.searchParams.append("limit", "80");
    if (cursor?.trim()) {
      url.searchParams.append("max_id", cursor.trim());
    }
    const { value, response } = await requestJson(
      url.href,
      authorizedGet(accessToken),
      JSON_LIMITS.accounts,
    );
    if (!Array.isArray(value)) {
      throw new RemoteMastodonError(
        REMOTE_MASTODON_ERROR_CODES.responseInvalid,
      );
    }
    return normalizeMastodonAccountPage(
      {
        accounts: value.map((account) => accountDtoForConnection(account)),
        nextCursor: parseNextCursor(response.headers.get("link"), origin),
      },
      origin,
      instanceDomain,
    );
  }
}

function authorizedGet(accessToken: string): FetchInit {
  return {
    method: "GET",
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: "application/json",
    },
  };
}

function validateStatusBinding(
  value: unknown,
  origin: string,
  binding: AuthoritativeStatusBinding,
  instanceDomain: string,
): NormalizedMastodonStatus {
  const status = normalizeMastodonStatus(
    statusDtoForConnection(value),
    origin,
    instanceDomain,
  );
  const expectedStatus = binding.canonicalStatusUri
    ? requireCanonicalMastodonUriOnOrigin(
        binding.canonicalStatusUri,
        origin,
        "Bound status URI",
      )
    : null;
  const expectedActor = binding.canonicalActorUri
    ? requireCanonicalMastodonUriOnOrigin(
        binding.canonicalActorUri,
        origin,
        "Bound actor URI",
      )
    : null;
  const expectedStatusUrl = binding.statusUrl
    ? normalizeExactStatusUrl(binding.statusUrl)
    : null;
  if (
    (expectedStatus !== null && status.uri !== expectedStatus) ||
    (expectedStatusUrl !== null && status.url !== expectedStatusUrl) ||
    (binding.mastodonStatusId != null &&
      status.mastodonStatusId !== binding.mastodonStatusId) ||
    (expectedActor !== null &&
      status.author.canonicalActorUri !== expectedActor) ||
    status.author.mastodonAccountId !== binding.mastodonAccountId ||
    status.visibility !== binding.visibility
  ) {
    throw new RemoteMastodonError(REMOTE_MASTODON_ERROR_CODES.statusMismatch);
  }
  return status;
}

function accountDtoForConnection(value: unknown): MastodonAccountDto {
  const account = requireAccountDto(value);
  return {
    ...account,
    uri: canonicalHttpsUriOrNull(account.uri),
  };
}

function statusDtoForConnection(value: unknown): MastodonStatusDto {
  const status = requireStatusDto(value);
  return {
    ...status,
    uri: canonicalHttpsUriOrNull(status.uri),
    account: {
      ...status.account,
      uri: canonicalHttpsUriOrNull(status.account.uri),
    },
  };
}

function replyDescendantDtoForConnection(
  value: unknown,
): MastodonReplyDescendantDto {
  const descendant = requireObject(value);
  const inReplyToStatusId = optionalString(descendant, "in_reply_to_id");
  return {
    inReplyToStatusId,
    visibility: requireString(descendant, "visibility").toLowerCase(),
    account: accountDtoForConnection(descendant.account),
  };
}

function parseAsyncRefreshRetrySeconds(value: string | null): number | null {
  if (value === null) return null;
  const match = value.match(/(?:^|[;,\s])retry=(?:"?)(\d+)(?:"?)(?:$|[;,\s])/i);
  if (!match?.[1]) return null;
  const seconds = Number(match[1]);
  return Number.isSafeInteger(seconds) && seconds >= 0 ? seconds : null;
}

function canonicalHttpsUriOrNull(
  value: string | null | undefined,
): string | null {
  return value?.startsWith("https://") ? value : null;
}

function normalizeEventScopes(scopes: readonly string[]): readonly string[] {
  const requested = new Set(scopes.map((scope) => scope.trim()));
  const normalized = MASTODON_EVENT_RESOLUTION_SCOPES.filter((scope) =>
    requested.has(scope),
  );
  if (
    !MASTODON_EVENT_BASE_SCOPES.every((scope) => requested.has(scope)) ||
    requested.size !== normalized.length ||
    requested.has("")
  ) {
    throw new RemoteMastodonError(
      REMOTE_MASTODON_ERROR_CODES.oauthApplicationInvalid,
    );
  }
  return normalized;
}

function normalizeExactStatusUrl(value: string): string {
  try {
    return new PlatformUrl(value).href;
  } catch {
    throw new RemoteMastodonError(REMOTE_MASTODON_ERROR_CODES.statusMismatch);
  }
}

export type MastodonInstanceOAuthMetadata = RemoteMastodonOAuthMetadata;
export type MastodonInstanceRegistration = RemoteMastodonRegistration;
export type MastodonInstanceToken = RemoteMastodonToken;
export type MastodonInstanceClientOptions = RemoteMastodonClientOptions;
export type MastodonInstanceClient = RemoteMastodonClient;

export function createMastodonInstanceClient(
  options: MastodonInstanceClientOptions,
): MastodonInstanceClient {
  return createRemoteMastodonClient(options);
}

function sameOriginUrl(value: string, origin: string): string {
  let url: PlatformUrl;
  try {
    url = new PlatformUrl(value);
  } catch {
    throw new RemoteMastodonError(
      REMOTE_MASTODON_ERROR_CODES.metadataIncompatible,
    );
  }
  if (url.origin !== origin) {
    throw new RemoteMastodonError(
      REMOTE_MASTODON_ERROR_CODES.metadataIncompatible,
    );
  }
  return url.href;
}

function requireSameOriginRedirect(
  currentUrl: string,
  location: string,
  expectedOrigin: string,
): string {
  const redirected = new PlatformUrl(location, currentUrl);
  if (redirected.origin !== expectedOrigin) {
    throw new Error("Cross-origin redirect");
  }
  return redirected.href;
}

function requireObject(value: unknown): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new RemoteMastodonError(REMOTE_MASTODON_ERROR_CODES.responseInvalid);
  }
  return value as Readonly<Record<string, unknown>>;
}

function requireString(
  object: Readonly<Record<string, unknown>>,
  key: string,
): string {
  const value = object[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new RemoteMastodonError(REMOTE_MASTODON_ERROR_CODES.responseInvalid);
  }
  return value.trim();
}

function optionalString(
  object: Readonly<Record<string, unknown>>,
  key: string,
): string | null {
  const value = object[key];
  if (value === undefined || value === null || value === "") {
    return null;
  }
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new RemoteMastodonError(REMOTE_MASTODON_ERROR_CODES.responseInvalid);
  }
  return value.trim();
}

function requireStringArray(
  object: Readonly<Record<string, unknown>>,
  key: string,
  required: readonly string[] = [],
): readonly string[] {
  const value = object[key];
  if (
    !Array.isArray(value) ||
    !value.every((entry) => typeof entry === "string")
  ) {
    throw new RemoteMastodonError(REMOTE_MASTODON_ERROR_CODES.responseInvalid);
  }
  const strings = value as string[];
  if (!required.every((entry) => strings.includes(entry))) {
    throw new RemoteMastodonError(
      REMOTE_MASTODON_ERROR_CODES.metadataIncompatible,
    );
  }
  return strings;
}

function requireArray(
  object: Readonly<Record<string, unknown>>,
  key: string,
): readonly unknown[] {
  const value = object[key];
  if (!Array.isArray(value)) {
    throw new RemoteMastodonError(REMOTE_MASTODON_ERROR_CODES.responseInvalid);
  }
  return value;
}

function requireAccountDto(value: unknown): MastodonAccountDto {
  const object = requireObject(value);
  return {
    id: requireString(object, "id"),
    uri: optionalString(object, "uri"),
    username: requireString(object, "username"),
    acct: requireString(object, "acct"),
    display_name:
      typeof object.display_name === "string" ? object.display_name : "",
    url: typeof object.url === "string" ? object.url : null,
  };
}

function requireStatusDto(value: unknown): MastodonStatusDto {
  const object = requireObject(value);
  return {
    id: requireString(object, "id"),
    uri: optionalString(object, "uri"),
    url: optionalString(object, "url"),
    created_at: requireString(object, "created_at"),
    visibility: requireString(object, "visibility"),
    spoiler_text:
      typeof object.spoiler_text === "string" ? object.spoiler_text : "",
    content: typeof object.content === "string" ? object.content : "",
    account: requireAccountDto(object.account),
    mentions: Array.isArray(object.mentions)
      ? object.mentions.map((entry) => {
          const mention = requireObject(entry);
          return {
            id: requireString(mention, "id"),
            username: requireString(mention, "username"),
            acct: requireString(mention, "acct"),
            url: typeof mention.url === "string" ? mention.url : null,
          };
        })
      : [],
  };
}

function formEncode(values: Readonly<Record<string, string>>): string {
  return Object.entries(values)
    .map(
      ([key, value]) =>
        `${encodeURIComponent(key)}=${encodeURIComponent(value).replace(/%20/g, "+")}`,
    )
    .join("&");
}

function parseNextCursor(link: string | null, origin: string): string | null {
  if (link === null || link.trim().length === 0) {
    return null;
  }
  for (const part of link.split(",")) {
    const match = part.trim().match(/^<([^>]+)>;\s*rel="?next"?$/);
    if (!match?.[1]) {
      continue;
    }
    let url: PlatformUrl;
    try {
      url = new PlatformUrl(match[1]);
    } catch {
      throw new RemoteMastodonError(
        REMOTE_MASTODON_ERROR_CODES.responseInvalid,
      );
    }
    if (url.origin !== origin) {
      throw new RemoteMastodonError(
        REMOTE_MASTODON_ERROR_CODES.crossOriginRedirect,
      );
    }
    const cursors = url.searchParams.getAll("max_id");
    if (cursors.length !== 1 || !cursors[0]?.trim()) {
      throw new RemoteMastodonError(
        REMOTE_MASTODON_ERROR_CODES.responseInvalid,
      );
    }
    return cursors[0];
  }
  return null;
}

function classifyHttpError(
  response: FetchResponse,
  operation: InstanceOperation,
  requestMayHaveSucceeded: boolean,
): RemoteMastodonError {
  const { status } = response;
  const statusClass = Math.floor(status / 100);
  const instanceOutcome = classifyInstanceError(
    { response: { status, headers: response.headers } },
    { operation, requestMayHaveSucceeded },
  );
  if (status === 401 || status === 403) {
    return new RemoteMastodonError(REMOTE_MASTODON_ERROR_CODES.denied, {
      instanceOutcome,
      statusClass,
    });
  }
  if (status === 404) {
    return new RemoteMastodonError(REMOTE_MASTODON_ERROR_CODES.notFound, {
      instanceOutcome,
      statusClass,
    });
  }
  if (status === 429) {
    return new RemoteMastodonError(REMOTE_MASTODON_ERROR_CODES.rateLimited, {
      instanceOutcome,
      retryable: true,
      statusClass,
    });
  }
  return new RemoteMastodonError(
    statusClass === 5
      ? REMOTE_MASTODON_ERROR_CODES.serverError
      : REMOTE_MASTODON_ERROR_CODES.responseInvalid,
    { instanceOutcome, retryable: statusClass === 5, statusClass },
  );
}

function requestOperation(method: string | undefined): InstanceOperation {
  return method === undefined || method === "GET" ? "read" : "write";
}
