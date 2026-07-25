import express, { type Request, Router } from "express";
import {
  isMastodonEngagementScenarioName,
  isMastodonFaultConfiguration,
  isMastodonFaultPhase,
  isMastodonOrganizerOrigin,
  isMastodonScenarioName,
  type MastodonFaultSnapshot,
} from "../contracts.js";
import {
  isMastodonVisibility,
  type MastodonScenarioStore,
  mastodonFakeIds,
} from "./scenario-store.js";

function getFirstHeaderValue(value: string | undefined): string | undefined {
  return value?.split(",", 1)[0]?.trim() || undefined;
}

function getRequestOrigin(request: Request): string {
  const protocol =
    getFirstHeaderValue(request.get("x-forwarded-proto")) ?? request.protocol;
  const host =
    getFirstHeaderValue(request.get("x-forwarded-host")) ?? request.get("host");
  return `${protocol}://${host}`;
}

function getOrigin(request: Request, otherMastodonOrigin?: string): string {
  const testOrigin = request.get("x-lucky-mastodon-test-origin");
  if (
    otherMastodonOrigin &&
    testOrigin &&
    new URL(testOrigin).origin === new URL(otherMastodonOrigin).origin
  ) {
    return new URL(otherMastodonOrigin).origin;
  }
  const configuredOrigin = process.env.EXTERNAL_FAKE_ORIGIN;
  return configuredOrigin
    ? new URL(configuredOrigin).origin
    : getRequestOrigin(request);
}

function getStreamingOrigin(origin: string): string {
  const streamingOrigin = new URL(origin);
  streamingOrigin.protocol =
    streamingOrigin.protocol === "https:" ? "wss:" : "ws:";
  return streamingOrigin.origin;
}

function getInstanceDomain(origin: string): string {
  const hostname = new URL(origin).hostname;
  return hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "localhost"
    ? "configured.test"
    : hostname;
}

function getBearerToken(request: Request): string | undefined {
  const authorization = request.get("authorization");
  const match = /^Bearer\s+(.+)$/i.exec(authorization ?? "");
  return match?.[1];
}

function getString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function sendInvalidToken(response: express.Response): void {
  response.status(401).json({ error: "The access token is invalid" });
}

function sendExternalFailure(response: express.Response): void {
  response.status(503).json({ error: "Service Unavailable" });
}

function consumeFault(
  store: MastodonScenarioStore,
  request: Request,
  phase: Parameters<MastodonScenarioStore["consumeFault"]>[1],
  otherMastodonOrigin?: string,
  cursor?: string | null,
): MastodonFaultSnapshot | undefined {
  const origin = getOrigin(request, otherMastodonOrigin);
  return store.consumeFault(store.originKind(origin), phase, cursor);
}

function applyStandardFault(
  fault: MastodonFaultSnapshot | undefined,
  response: express.Response,
): boolean {
  if (!fault) return false;
  switch (fault.kind) {
    case "timeout": {
      setTimeout(() => {
        if (!response.headersSent) {
          response.status(504).json({ error: "upstream_timeout" });
        }
      }, fault.delayMs ?? 30_000);
      return true;
    }
    case "connection_reset":
    case "disconnect":
      response.destroy();
      return true;
    case "maintenance":
      response.status(503).json({ error: "temporarily_unavailable" });
      return true;
    case "rate_limit":
      response.set(
        "retry-after",
        String(Math.max(1, fault.retryAfterSeconds ?? 60)),
      );
      response.status(429).json({ error: "rate_limited" });
      return true;
    case "permanent_rejection":
      response.status(403).json({ error: "permission_denied" });
      return true;
    case "oversized_response":
      response.status(200).type("application/json");
      response.write('{"padding":"');
      for (let index = 0; index < 65; index += 1) {
        response.write("x".repeat(1_048_576));
      }
      response.end('"}');
      return true;
    case "accepted_then_lost":
    case "partial_page":
    case "idempotency_expired":
      return false;
  }
}

export function createMastodonRouter(
  store: MastodonScenarioStore,
  options: { readonly otherMastodonOrigin?: string } = {},
): Router {
  const router = Router();

  router.use(express.urlencoded({ extended: false, limit: "1mb" }));

  router.get("/mastodon/__test/state", (_request, response) => {
    response.status(200).json(store.snapshot());
  });

  router.put("/mastodon/__test/scenario", (request, response) => {
    if (!isMastodonScenarioName(request.body?.scenario)) {
      response.status(400).json({ error: "invalid_mastodon_scenario" });
      return;
    }
    if (!isMastodonOrganizerOrigin(request.body?.organizerOrigin)) {
      response.status(400).json({ error: "invalid_organizer_origin" });
      return;
    }
    if (
      request.body?.engagementScenario !== undefined &&
      !isMastodonEngagementScenarioName(request.body.engagementScenario)
    ) {
      response.status(400).json({ error: "invalid_engagement_scenario" });
      return;
    }

    if (request.body?.preserveState === true) {
      store.setScenario(
        request.body.scenario,
        request.body.organizerOrigin,
        request.body.engagementScenario,
      );
    } else {
      store.reset(
        request.body.scenario,
        request.body.organizerOrigin,
        request.body.engagementScenario,
      );
    }
    response.status(200).json(store.snapshot());
  });

  router.put("/mastodon/__test/fault", (request, response) => {
    if (!isMastodonFaultConfiguration(request.body)) {
      response.status(400).json({ error: "invalid_mastodon_fault" });
      return;
    }
    const fault = store.configureFault(request.body);
    response.status(200).json(fault);
  });

  router.delete("/mastodon/__test/fault", (request, response) => {
    const origin = request.query.origin;
    const phase = request.query.phase;
    if (
      (origin !== undefined && !isMastodonOrganizerOrigin(origin)) ||
      (phase !== undefined && !isMastodonFaultPhase(phase))
    ) {
      response.status(400).json({ error: "invalid_mastodon_fault" });
      return;
    }
    store.clearFault({
      ...(origin === undefined ? {} : { origin }),
      ...(phase === undefined ? {} : { phase }),
    });
    response.status(200).json(store.snapshot());
  });

  router.post("/mastodon/__test/notifications", (_request, response) => {
    const recipients = store.emitNotification();
    response.status(202).json({ recipients });
  });

  router.delete("/mastodon/__test/state", (_request, response) => {
    store.reset();
    response.status(204).end();
  });

  router.get("/.well-known/oauth-authorization-server", (request, response) => {
    if (
      applyStandardFault(
        consumeFault(
          store,
          request,
          "instance_metadata",
          options.otherMastodonOrigin,
        ),
        response,
      )
    ) {
      return;
    }
    const origin = getOrigin(request, options.otherMastodonOrigin);
    const scenario = store.snapshot().scenario;
    if (scenario === "rate-limited") {
      response.status(429).json({ error: "rate_limited" });
      return;
    }
    if (scenario === "outage") {
      response.status(503).json({ error: "temporarily_unavailable" });
      return;
    }
    if (scenario === "response-malformed") {
      response.type("application/json").status(200).send("{invalid-json");
      return;
    }
    const authorizationEndpoint =
      scenario === "cross-origin-redirect"
        ? "https://different.example/oauth/authorize"
        : `${origin}/oauth/authorize`;
    response.status(200).json({
      issuer: `${origin}/`,
      authorization_endpoint: authorizationEndpoint,
      token_endpoint:
        scenario === "metadata-incompatible"
          ? undefined
          : `${origin}/oauth/token`,
      revocation_endpoint: `${origin}/oauth/revoke`,
      app_registration_endpoint: `${origin}/api/v1/apps`,
      grant_types_supported: ["authorization_code"],
      code_challenge_methods_supported:
        scenario === "pkce-unsupported" ? ["plain"] : ["S256"],
      scopes_supported:
        scenario === "scope-unsupported"
          ? ["read:accounts"]
          : [
              "read:accounts",
              "read:blocks",
              "read:favourites",
              "read:search",
              "read:statuses",
            ],
    });
  });

  router.post("/api/v1/apps", (request, response) => {
    if (
      applyStandardFault(
        consumeFault(
          store,
          request,
          "app_registration",
          options.otherMastodonOrigin,
        ),
        response,
      )
    ) {
      return;
    }
    const redirectUris = request.body?.redirect_uris;
    const scopes = getString(request.body?.scopes);
    if (
      !Array.isArray(redirectUris) ||
      redirectUris.length !== 1 ||
      typeof redirectUris[0] !== "string" ||
      !scopes
    ) {
      response.status(422).json({ error: "invalid_registration" });
      return;
    }
    response.status(200).json(
      store.registerApplication({
        redirectUris,
        scopes,
      }),
    );
  });

  router.get("/oauth/authorize", (request, response) => {
    if (
      applyStandardFault(
        consumeFault(
          store,
          request,
          "oauth_authorize",
          options.otherMastodonOrigin,
        ),
        response,
      )
    ) {
      return;
    }
    const responseType = getString(request.query.response_type);
    const clientId = getString(request.query.client_id);
    const redirectUri = getString(request.query.redirect_uri);
    const scope = getString(request.query.scope) ?? "read";
    const state = getString(request.query.state);

    if (responseType !== "code" || !clientId || !redirectUri) {
      response.status(400).json({ error: "invalid_request" });
      return;
    }

    let callback: URL;
    try {
      callback = new URL(redirectUri);
    } catch {
      response.status(400).json({ error: "invalid_redirect_uri" });
      return;
    }

    const authorization = store.issueAuthorization({
      clientId,
      redirectUri,
      scope,
      codeChallenge: getString(request.query.code_challenge),
      codeChallengeMethod: getString(request.query.code_challenge_method),
    });
    if (authorization.kind !== "ok") {
      response.status(400).json({
        error: authorization.kind,
        error_description:
          authorization.kind === "invalid_scope"
            ? "The requested scope is invalid, unknown, or malformed."
            : "Client authentication failed.",
      });
      return;
    }
    if (store.snapshot().scenario === "oauth-denied") {
      callback.searchParams.set("error", "access_denied");
      if (state) callback.searchParams.set("state", state);
      response.redirect(302, callback.toString());
      return;
    }
    callback.searchParams.set("code", authorization.code);
    if (state) {
      callback.searchParams.set("state", state);
    }

    response.redirect(302, callback.toString());
  });

  router.post("/oauth/token", (request, response) => {
    if (
      applyStandardFault(
        consumeFault(
          store,
          request,
          "oauth_token",
          options.otherMastodonOrigin,
        ),
        response,
      )
    ) {
      return;
    }
    const grantType = getString(request.body?.grant_type);
    const code = getString(request.body?.code);
    const clientId = getString(request.body?.client_id);
    const clientSecret = getString(request.body?.client_secret);
    const redirectUri = getString(request.body?.redirect_uri);

    if (
      grantType !== "authorization_code" ||
      !code ||
      !clientId ||
      !clientSecret ||
      !redirectUri
    ) {
      response.status(400).json({ error: "invalid_request" });
      return;
    }

    const token = store.exchangeAuthorizationCode({
      code,
      clientId,
      clientSecret,
      redirectUri,
      codeVerifier: getString(request.body?.code_verifier),
    });
    if (!token) {
      response.status(400).json({ error: "invalid_grant" });
      return;
    }

    response.status(200).json(token);
  });

  router.post("/oauth/revoke", (request, response) => {
    if (
      applyStandardFault(
        consumeFault(
          store,
          request,
          "token_revoke",
          options.otherMastodonOrigin,
        ),
        response,
      )
    ) {
      return;
    }
    if (!store.revokeToken(getString(request.body?.token))) {
      response.status(400).json({ error: "invalid_token" });
      return;
    }
    response.status(200).end();
  });

  router.get("/api/v1/apps/verify_credentials", (request, response) => {
    if (!store.isBotToken(getBearerToken(request))) {
      sendInvalidToken(response);
      return;
    }
    const appOrigin =
      process.env.EXTERNAL_FAKE_APP_ORIGIN?.trim() || "https://app.example";
    response
      .status(200)
      .json(
        store.configuredApplication(
          new URL("/api/auth/mastodon/callback", appOrigin).toString(),
        ),
      );
  });

  router.get("/api/v1/accounts/verify_credentials", (request, response) => {
    if (
      applyStandardFault(
        consumeFault(
          store,
          request,
          "credential_verify",
          options.otherMastodonOrigin,
        ),
        response,
      )
    ) {
      return;
    }
    const token = getBearerToken(request);
    if (!store.isOrganizerToken(token) && !store.isBotToken(token)) {
      sendInvalidToken(response);
      return;
    }

    if (store.isExternalFailure()) {
      sendExternalFailure(response);
      return;
    }

    const origin = getOrigin(request, options.otherMastodonOrigin);
    const account = store.isBotToken(token)
      ? store.getBotAccount(origin)
      : store.getAuthorizedAccount(origin);
    response.status(200).json({
      ...account,
      source: {
        privacy: "public",
        sensitive: false,
        language: "en",
        note: "",
        fields: [],
        follow_requests_count: 0,
      },
      role: null,
    });
  });

  router.get("/api/v2/instance", (request, response) => {
    if (
      applyStandardFault(
        consumeFault(
          store,
          request,
          "instance_metadata",
          options.otherMastodonOrigin,
        ),
        response,
      )
    ) {
      return;
    }
    if (store.isExternalFailure()) {
      sendExternalFailure(response);
      return;
    }

    const origin = getOrigin(request, options.otherMastodonOrigin);
    const domain = getInstanceDomain(origin);
    response.status(200).json({
      domain,
      title: "Lucky Mastodon External Fake",
      version: "4.5.0",
      source_url: "https://github.com/mastodon/mastodon",
      description: "Deterministic Mastodon protocol fake for system tests.",
      usage: { users: { active_month: 1 } },
      thumbnail: {
        url: `${origin}/thumbnail.png`,
        blurhash: "",
        versions: {
          "@1x": `${origin}/thumbnail.png`,
          "@2x": `${origin}/thumbnail@2x.png`,
        },
        description: "",
      },
      icon: [],
      languages: ["en"],
      configuration: {
        urls: { streaming: getStreamingOrigin(getRequestOrigin(request)) },
        accounts: {
          max_featured_tags: 10,
          max_pinned_statuses: 5,
          max_display_name_length: 30,
          max_note_length: 500,
          max_avatar_description_length: 1_500,
          max_header_description_length: 1_500,
          max_profile_fields: 4,
          profile_field_name_limit: 255,
          profile_field_value_limit: 2_048,
        },
        statuses: {
          max_characters: 500,
          max_media_attachments: 4,
          characters_reserved_per_url: 23,
        },
        media_attachments: {
          supported_mime_types: [],
          image_size_limit: 10_485_760,
          image_matrix_limit: 16_777_216,
          video_size_limit: 41_943_040,
          video_frame_rate_limit: 60,
          video_matrix_limit: 2_304_000,
        },
        polls: {
          max_options: 4,
          max_characters_per_option: 50,
          min_expiration: 300,
          max_expiration: 2_629_746,
        },
        translation: { enabled: false },
        vapid: { public_key: "fake-vapid-public-key" },
      },
      registrations: {
        enabled: false,
        approval_required: false,
        message: null,
      },
      api_versions: { mastodon: "1" },
      contact: {
        email: "admin@example.test",
        account: store.getBotAccount(origin),
      },
      rules: [],
    });
  });

  router.get("/api/v1/notifications/:id", (request, response) => {
    if (!store.isBotToken(getBearerToken(request))) {
      sendInvalidToken(response);
      return;
    }
    if (
      applyStandardFault(
        consumeFault(
          store,
          request,
          "notification_read",
          options.otherMastodonOrigin,
        ),
        response,
      )
    ) {
      return;
    }

    if (
      request.params.id !== mastodonFakeIds.mentionNotification ||
      !store.hasEmittedNotification()
    ) {
      response.status(404).json({ error: "Record not found" });
      return;
    }

    if (store.isExternalFailure()) {
      sendExternalFailure(response);
      return;
    }

    response
      .status(200)
      .json(
        store.getNotification(getOrigin(request, options.otherMastodonOrigin)),
      );
  });

  router.get("/api/v1/notifications", (request, response) => {
    if (!store.isBotToken(getBearerToken(request))) {
      sendInvalidToken(response);
      return;
    }
    const fault = consumeFault(
      store,
      request,
      "notification_list",
      options.otherMastodonOrigin,
      getString(request.query.min_id),
    );
    if (applyStandardFault(fault, response)) return;
    const notification = store.hasEmittedNotification()
      ? store.getNotification(getOrigin(request, options.otherMastodonOrigin))
      : null;
    response
      .status(200)
      .json(
        fault?.kind === "partial_page" || !notification ? [] : [notification],
      );
  });

  router.get("/api/v1/accounts/:id", (request, response) => {
    if (store.isExternalFailure()) {
      sendExternalFailure(response);
      return;
    }

    const account = store.getAccount(
      request.params.id,
      getOrigin(request, options.otherMastodonOrigin),
    );
    if (!account) {
      response.status(404).json({ error: "Record not found" });
      return;
    }

    response.status(200).json(account);
  });

  router.get("/api/v1/statuses/:id/favourited_by", (request, response) => {
    if (!store.isOrganizerToken(getBearerToken(request))) {
      sendInvalidToken(response);
      return;
    }
    if (
      request.params.id !== mastodonFakeIds.targetStatus &&
      request.params.id !== mastodonFakeIds.remoteTargetStatus
    ) {
      response.status(404).json({ error: "Record not found" });
      return;
    }
    const fault = consumeFault(
      store,
      request,
      "favorite_page",
      options.otherMastodonOrigin,
      getString(request.query.max_id),
    );
    if (applyStandardFault(fault, response)) return;

    if (store.shouldFailFavoriteCollection()) {
      sendExternalFailure(response);
      return;
    }

    const origin = getOrigin(request, options.otherMastodonOrigin);
    const page = store.getFavouritePage(
      getString(request.query.max_id),
      origin,
    );
    if (page.nextCursor) {
      const next = new URL(
        `/api/v1/statuses/${request.params.id}/favourited_by`,
        origin,
      );
      next.searchParams.set("max_id", page.nextCursor);
      response.set("link", `<${next.toString()}>; rel="next"`);
    }

    response
      .status(200)
      .json(
        fault?.kind === "partial_page"
          ? page.accounts.slice(0, 1)
          : page.accounts,
      );
  });

  router.get("/api/v1/statuses/:id/reblogged_by", (request, response) => {
    if (!store.isOrganizerToken(getBearerToken(request))) {
      sendInvalidToken(response);
      return;
    }
    if (
      request.params.id !== mastodonFakeIds.targetStatus &&
      request.params.id !== mastodonFakeIds.remoteTargetStatus
    ) {
      response.status(404).json({ error: "Record not found" });
      return;
    }
    const fault = consumeFault(
      store,
      request,
      "boost_page",
      options.otherMastodonOrigin,
      getString(request.query.max_id),
    );
    if (applyStandardFault(fault, response)) return;

    const origin = getOrigin(request, options.otherMastodonOrigin);
    const page = store.getBoostPage(getString(request.query.max_id), origin);
    if (page.nextCursor) {
      const next = new URL(
        `/api/v1/statuses/${request.params.id}/reblogged_by`,
        origin,
      );
      next.searchParams.set("max_id", page.nextCursor);
      response.set("link", `<${next.toString()}>; rel="next"`);
    }
    response
      .status(200)
      .json(
        fault?.kind === "partial_page"
          ? page.accounts.slice(0, 1)
          : page.accounts,
      );
  });

  router.get("/api/v1/statuses/:id/context", (request, response) => {
    if (!store.isOrganizerToken(getBearerToken(request))) {
      sendInvalidToken(response);
      return;
    }
    if (
      request.params.id !== mastodonFakeIds.targetStatus &&
      request.params.id !== mastodonFakeIds.remoteTargetStatus
    ) {
      response.status(404).json({ error: "Record not found" });
      return;
    }
    const fault = consumeFault(
      store,
      request,
      "reply_context",
      options.otherMastodonOrigin,
    );
    if (applyStandardFault(fault, response)) return;

    const context = store.getReplyContext(
      getOrigin(request, options.otherMastodonOrigin),
    );
    if (context.asyncRefreshPending) {
      response.set("mastodon-async-refresh", 'id="fixture-refresh"; retry=1');
    }
    response.status(200).json({
      ancestors: [],
      descendants: context.descendants,
    });
  });

  router.get("/api/v1/statuses/:id", (request, response) => {
    if (
      applyStandardFault(
        consumeFault(
          store,
          request,
          "target_read",
          options.otherMastodonOrigin,
        ),
        response,
      )
    ) {
      return;
    }
    if (
      request.params.id !== mastodonFakeIds.targetStatus &&
      request.params.id !== mastodonFakeIds.remoteTargetStatus
    ) {
      response.status(404).json({ error: "Record not found" });
      return;
    }

    if (store.isExternalFailure()) {
      sendExternalFailure(response);
      return;
    }

    response
      .status(200)
      .json(store.getStatus(getOrigin(request, options.otherMastodonOrigin)));
  });

  router.get("/api/v2/search", (request, response) => {
    if (
      applyStandardFault(
        consumeFault(
          store,
          request,
          "target_search",
          options.otherMastodonOrigin,
        ),
        response,
      )
    ) {
      return;
    }
    if (!store.isOrganizerToken(getBearerToken(request))) {
      sendInvalidToken(response);
      return;
    }
    if (!store.organizerTokenHasScope("read:search")) {
      response
        .status(403)
        .json({ error: "This action is outside the authorized scopes" });
      return;
    }
    const origin = getOrigin(request, options.otherMastodonOrigin);
    const status = store.getSearchStatus(origin);
    if (
      request.query.type !== "statuses" ||
      request.query.resolve !== "true" ||
      request.query.limit !== "1" ||
      (request.query.q !== status.uri && request.query.q !== status.url)
    ) {
      response.status(200).json({ accounts: [], statuses: [], hashtags: [] });
      return;
    }
    response
      .status(200)
      .json({ accounts: [], statuses: [status], hashtags: [] });
  });

  router.get("/api/v1/blocks", (request, response) => {
    if (!store.isOrganizerToken(getBearerToken(request))) {
      sendInvalidToken(response);
      return;
    }
    const fault = consumeFault(
      store,
      request,
      "block_page",
      options.otherMastodonOrigin,
      getString(request.query.max_id),
    );
    if (applyStandardFault(fault, response)) return;

    if (store.isExternalFailure()) {
      sendExternalFailure(response);
      return;
    }

    const blocked = store.getBlockedAccounts(
      getOrigin(request, options.otherMastodonOrigin),
    );
    response
      .status(200)
      .json(fault?.kind === "partial_page" ? blocked.slice(0, 1) : blocked);
  });

  router.get("/api/v1/accounts/:id/statuses", (request, response) => {
    if (!store.isBotToken(getBearerToken(request))) {
      sendInvalidToken(response);
      return;
    }
    if (
      applyStandardFault(
        consumeFault(
          store,
          request,
          "publication_reconciliation",
          options.otherMastodonOrigin,
          getString(request.query.max_id),
        ),
        response,
      )
    ) {
      return;
    }
    response
      .status(200)
      .json(
        store.listPublicationStatuses(
          getOrigin(request, options.otherMastodonOrigin),
        ),
      );
  });

  router.post("/api/v1/statuses", (request, response) => {
    if (!store.isBotToken(getBearerToken(request))) {
      sendInvalidToken(response);
      return;
    }

    const fault = consumeFault(
      store,
      request,
      "publication",
      options.otherMastodonOrigin,
    );
    if (applyStandardFault(fault, response)) return;

    if (store.shouldFailPublication()) {
      sendExternalFailure(response);
      return;
    }

    const status = getString(request.body?.status);
    const visibility = request.body?.visibility ?? "public";
    if (!status || !isMastodonVisibility(visibility)) {
      response.status(422).json({ error: "Validation failed" });
      return;
    }

    const publication = store.capturePublication(
      {
        status,
        inReplyToId: getString(request.body?.in_reply_to_id) ?? null,
        visibility,
        idempotencyKey: request.get("idempotency-key") ?? null,
      },
      getOrigin(request, options.otherMastodonOrigin),
    );

    if (fault?.kind === "accepted_then_lost") {
      response.destroy();
      return;
    }
    response.status(200).json(publication.status);
  });

  return router;
}
