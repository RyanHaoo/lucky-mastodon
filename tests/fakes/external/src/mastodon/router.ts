import express, { type Request, Router } from "express";
import {
  isMastodonScenarioName,
  isMastodonVisibility,
  type MastodonScenarioStore,
  mastodonFakeIds,
} from "./scenario-store.js";

function getOrigin(request: Request): string {
  return `${request.protocol}://${request.get("host")}`;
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

export function createMastodonRouter(store: MastodonScenarioStore): Router {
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

    store.reset(request.body.scenario);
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

  router.get("/oauth/authorize", (request, response) => {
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

    const code = store.issueAuthorization({
      clientId,
      redirectUri,
      scope,
      codeChallenge: getString(request.query.code_challenge),
      codeChallengeMethod: getString(request.query.code_challenge_method),
    });
    callback.searchParams.set("code", code);
    if (state) {
      callback.searchParams.set("state", state);
    }

    response.redirect(302, callback.toString());
  });

  router.post("/oauth/token", (request, response) => {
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
      redirectUri,
      codeVerifier: getString(request.body?.code_verifier),
    });
    if (!token) {
      response.status(400).json({ error: "invalid_grant" });
      return;
    }

    response.status(200).json(token);
  });

  router.get("/api/v1/accounts/verify_credentials", (request, response) => {
    if (!store.isOrganizerToken(getBearerToken(request))) {
      sendInvalidToken(response);
      return;
    }

    if (store.isExternalFailure()) {
      sendExternalFailure(response);
      return;
    }

    response.status(200).json({
      ...store.getAuthorizedAccount(getOrigin(request)),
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

  router.get("/api/v1/accounts/:id", (request, response) => {
    if (store.isExternalFailure()) {
      sendExternalFailure(response);
      return;
    }

    const account = store.getAccount(request.params.id, getOrigin(request));
    if (!account) {
      response.status(404).json({ error: "Record not found" });
      return;
    }

    response.status(200).json(account);
  });

  router.get("/api/v1/statuses/:id/favourited_by", (request, response) => {
    if (request.params.id !== mastodonFakeIds.targetStatus) {
      response.status(404).json({ error: "Record not found" });
      return;
    }

    if (store.shouldFailFavoriteCollection()) {
      sendExternalFailure(response);
      return;
    }

    const origin = getOrigin(request);
    const page = store.getFavouritePage(
      getString(request.query.max_id),
      origin,
    );
    if (page.nextCursor) {
      const next = new URL(
        `/api/v1/statuses/${mastodonFakeIds.targetStatus}/favourited_by`,
        origin,
      );
      next.searchParams.set("max_id", page.nextCursor);
      response.set("link", `<${next.toString()}>; rel="next"`);
    }

    response.status(200).json(page.accounts);
  });

  router.get("/api/v1/statuses/:id", (request, response) => {
    if (request.params.id !== mastodonFakeIds.targetStatus) {
      response.status(404).json({ error: "Record not found" });
      return;
    }

    if (store.isExternalFailure()) {
      sendExternalFailure(response);
      return;
    }

    response.status(200).json(store.getStatus(getOrigin(request)));
  });

  router.get("/api/v1/blocks", (request, response) => {
    if (!store.isOrganizerToken(getBearerToken(request))) {
      sendInvalidToken(response);
      return;
    }

    if (store.isExternalFailure()) {
      sendExternalFailure(response);
      return;
    }

    response.status(200).json(store.getBlockedAccounts(getOrigin(request)));
  });

  router.post("/api/v1/statuses", (request, response) => {
    if (!store.isBotToken(getBearerToken(request))) {
      sendInvalidToken(response);
      return;
    }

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
      getOrigin(request),
    );

    response.status(200).json(publication.status);
  });

  return router;
}
