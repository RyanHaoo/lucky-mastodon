import { describe, expect, it } from "vitest";

import {
  attachCanonicalMastodonIdentity,
  buildCreationLinkPublicationRequest,
  buildEventPublicationRequest,
  buildFavoriteAccountsPageRequest,
  buildMastodonAccountFallbackIdentityKey,
  buildMastodonStatusFallbackIdentityKey,
  buildOrganizerBlocksPageRequest,
  buildPublicationIdempotencyKey,
  buildResultPublicationRequest,
  buildTargetStatusReadRequest,
  canonicalMastodonUriOrigin,
  canonicalOrFallbackMastodonIdentity,
  classifyMastodonError,
  classifyMastodonOAuthAuthorization,
  classifyPublicGiveawayMention,
  MASTODON_ERROR_CODES,
  MASTODON_MENTION_CLASSIFICATION_CODES,
  MASTODON_OAUTH_ERROR_CODES,
  normalizeCanonicalMastodonUri,
  normalizeMastodonAccount,
  normalizeMastodonAccountPage,
  normalizeMastodonMentionNotification,
  normalizeMastodonPublicationResult,
  normalizeMastodonStatus,
  normalizeTargetStatusReadResult,
  qualifyMastodonAcct,
  requireCanonicalMastodonUriOnOrigin,
} from "./index.js";

const instanceOrigin = "https://social.example";

const organizerAccount = {
  id: "organizer-1",
  uri: "https://social.example/users/organizer",
  username: "organizer",
  acct: "organizer",
  display_name: "Organizer",
  url: "https://social.example/@organizer",
};

const botMention = {
  id: "bot-1",
  username: "lucky",
  acct: "lucky",
  url: "https://social.example/@lucky",
};

function createStatus(
  visibility: string = "public",
  account = organizerAccount,
  overrides: Record<string, unknown> = {},
) {
  return {
    id: "status-1",
    created_at: "2026-07-18T08:00:00.000Z",
    uri: "https://social.example/users/organizer/statuses/status-1",
    url: "https://social.example/@organizer/status-1",
    visibility,
    spoiler_text: "Prize details",
    content: '<p><span class="h-card">@lucky</span> giveaway</p>',
    account,
    mentions: [botMention],
    ...overrides,
  };
}

describe("Mastodon DTO normalization", () => {
  it("builds origin-scoped fallback identities from normalized origins", () => {
    const accountFallback = buildMastodonAccountFallbackIdentityKey(
      "https://SOCIAL.Example.:443/",
      "account-1",
    );
    expect(accountFallback).toBe(
      "mastodon-account:https://social.example:account-1",
    );
    expect(
      buildMastodonStatusFallbackIdentityKey(instanceOrigin, "status-1"),
    ).toBe("mastodon-status:https://social.example:status-1");
    expect(
      canonicalOrFallbackMastodonIdentity({
        canonicalUri: null,
        fallbackIdentityKey: accountFallback,
      }),
    ).toBe(accountFallback);
    expect(
      canonicalOrFallbackMastodonIdentity({
        canonicalUri: "https://SOCIAL.Example.:443/users/organizer",
        fallbackIdentityKey: accountFallback,
      }),
    ).toBe("https://social.example/users/organizer");
  });

  it("attaches a canonical URI later but refuses canonical rebinding", () => {
    expect(
      attachCanonicalMastodonIdentity(
        null,
        "https://SOCIAL.Example.:443/users/organizer",
        "Actor URI",
      ),
    ).toBe("https://social.example/users/organizer");
    expect(
      attachCanonicalMastodonIdentity(
        "https://social.example/users/organizer",
        null,
        "Actor URI",
      ),
    ).toBe("https://social.example/users/organizer");
    expect(() =>
      attachCanonicalMastodonIdentity(
        "https://social.example/users/organizer",
        "https://social.example/users/someone-else",
        "Actor URI",
      ),
    ).toThrow("Actor URI cannot be rebound");
  });

  it("qualifies bare accounts and preserves already-qualified accounts", () => {
    expect(qualifyMastodonAcct("organizer", "SOCIAL.Example.")).toBe(
      "organizer@social.example",
    );
    expect(
      qualifyMastodonAcct("organizer@identity.example", "social.example"),
    ).toBe("organizer@identity.example");
  });

  it("normalizes canonical HTTPS actor and status URIs by origin", () => {
    expect(
      normalizeCanonicalMastodonUri(
        "https://SOCIAL.Example.:443/users/organizer",
      ),
    ).toBe("https://social.example/users/organizer");
    expect(
      canonicalMastodonUriOrigin(
        "https://social.example/users/organizer/statuses/1",
      ),
    ).toBe(instanceOrigin);
    expect(
      requireCanonicalMastodonUriOnOrigin(
        "https://social.example/users/organizer",
        instanceOrigin,
      ),
    ).toBe("https://social.example/users/organizer");
  });

  it.each([
    "http://social.example/users/organizer",
    "https://user:password@social.example/users/organizer",
    "https://social.example/users/organizer#fragment",
  ])("rejects unsafe canonical URI %s", (uri) => {
    expect(() => normalizeCanonicalMastodonUri(uri)).toThrow(TypeError);
  });

  it("rejects canonical identity from a different bound origin", () => {
    expect(() =>
      requireCanonicalMastodonUriOnOrigin(
        "https://other.example/users/organizer",
        instanceOrigin,
      ),
    ).toThrow("must use the bound instance origin");
  });

  it("normalizes local accounts without leaking transport field names", () => {
    expect(
      normalizeMastodonAccount(organizerAccount, `${instanceOrigin}/`),
    ).toEqual({
      mastodonAccountId: "organizer-1",
      instanceOrigin,
      canonicalActorUri: "https://social.example/users/organizer",
      username: "organizer",
      acct: "organizer",
      displayName: "Organizer",
      url: "https://social.example/@organizer",
    });
  });

  it("normalizes bare local accounts to qualified WebFinger handles", () => {
    expect(
      normalizeMastodonAccount(
        organizerAccount,
        instanceOrigin,
        "identity.example",
      ).acct,
    ).toBe("organizer@identity.example");
  });

  it("normalizes statuses and direct mentions into project-owned shapes", () => {
    expect(normalizeMastodonStatus(createStatus(), instanceOrigin)).toEqual({
      mastodonStatusId: "status-1",
      uri: "https://social.example/users/organizer/statuses/status-1",
      url: "https://social.example/@organizer/status-1",
      visibility: "public",
      contentWarning: "Prize details",
      content: '<p><span class="h-card">@lucky</span> giveaway</p>',
      publishedAt: new Date("2026-07-18T08:00:00.000Z"),
      author: {
        mastodonAccountId: "organizer-1",
        instanceOrigin,
        canonicalActorUri: "https://social.example/users/organizer",
        username: "organizer",
        acct: "organizer",
        displayName: "Organizer",
        url: "https://social.example/@organizer",
      },
      mentions: [
        {
          mastodonAccountId: "bot-1",
          instanceOrigin,
          username: "lucky",
          acct: "lucky",
          url: "https://social.example/@lucky",
        },
      ],
    });
  });

  it("rejects an invalid Mastodon publication timestamp", () => {
    expect(() =>
      normalizeMastodonStatus(
        createStatus("public", organizerAccount, {
          created_at: "not-a-timestamp",
        }),
        instanceOrigin,
      ),
    ).toThrow("Status publication timestamp is invalid");
  });

  it("uses a remote acct domain when normalizing federated accounts", () => {
    expect(
      normalizeMastodonAccount(
        {
          ...organizerAccount,
          acct: "organizer@remote.example",
          url: "https://remote.example/@organizer",
        },
        instanceOrigin,
      ).instanceOrigin,
    ).toBe("https://remote.example");
  });
});

describe("public giveaway mention classification", () => {
  it.each(["public", "unlisted"])(
    "supports a same-instance direct Bot mention with %s visibility",
    (visibility) => {
      const notification = normalizeMastodonMentionNotification(
        {
          id: `notification-${visibility}`,
          type: "mention",
          account: organizerAccount,
          status: createStatus(visibility),
        },
        instanceOrigin,
      );

      expect(
        classifyPublicGiveawayMention(notification, {
          botAccountId: "bot-1",
          supportedInstanceOrigin: instanceOrigin,
        }),
      ).toMatchObject({
        supported: true,
        targetStatus: { visibility },
        organizerClassification: "same_instance",
      });
    },
  );

  it.each(["private", "direct"])(
    "classifies %s visibility as unsupported",
    (visibility) => {
      const notification = normalizeMastodonMentionNotification(
        {
          id: `notification-${visibility}`,
          type: "mention",
          account: organizerAccount,
          status: createStatus(visibility),
        },
        instanceOrigin,
      );

      expect(
        classifyPublicGiveawayMention(notification, {
          botAccountId: "bot-1",
          supportedInstanceOrigin: instanceOrigin,
        }),
      ).toEqual({
        supported: false,
        code: MASTODON_MENTION_CLASSIFICATION_CODES.unsupportedVisibility,
        notificationId: `notification-${visibility}`,
        targetVisibility: visibility,
      });
    },
  );

  it("classifies a remote organizer as unsupported", () => {
    const remoteAccount = {
      ...organizerAccount,
      acct: "organizer@remote.example",
      url: "https://remote.example/@organizer",
    };
    const notification = normalizeMastodonMentionNotification(
      {
        id: "notification-remote",
        type: "mention",
        account: remoteAccount,
        status: createStatus("public", remoteAccount),
      },
      instanceOrigin,
    );

    expect(
      classifyPublicGiveawayMention(notification, {
        botAccountId: "bot-1",
        supportedInstanceOrigin: instanceOrigin,
      }),
    ).toEqual({
      supported: false,
      code: MASTODON_MENTION_CLASSIFICATION_CODES.remoteOrganizer,
      notificationId: "notification-remote",
      organizerClassification: "remote_instance",
    });
  });

  it("supports a remote organizer when canonical actor and status URIs share the home origin", () => {
    const remoteAccount = {
      ...organizerAccount,
      uri: "https://remote.example/users/organizer",
      acct: "organizer@remote.example",
      url: "https://remote.example/@organizer",
    };
    const notification = normalizeMastodonMentionNotification(
      {
        id: "notification-remote-supported",
        type: "mention",
        account: remoteAccount,
        status: createStatus("public", remoteAccount, {
          uri: "https://remote.example/users/organizer/statuses/1",
        }),
      },
      instanceOrigin,
    );

    expect(
      classifyPublicGiveawayMention(notification, {
        botAccountId: "bot-1",
        supportedInstanceOrigin: instanceOrigin,
      }),
    ).toMatchObject({
      supported: true,
      organizerClassification: "remote_instance",
      targetStatus: {
        uri: "https://remote.example/users/organizer/statuses/1",
        author: {
          canonicalActorUri: "https://remote.example/users/organizer",
        },
      },
    });
  });

  it("requires the target status to directly mention the Bot account", () => {
    const notification = normalizeMastodonMentionNotification(
      {
        id: "notification-without-bot",
        type: "mention",
        account: organizerAccount,
        status: { ...createStatus(), mentions: [] },
      },
      instanceOrigin,
    );

    expect(
      classifyPublicGiveawayMention(notification, {
        botAccountId: "bot-1",
        supportedInstanceOrigin: instanceOrigin,
      }),
    ).toEqual({
      supported: false,
      code: MASTODON_MENTION_CLASSIFICATION_CODES.botNotMentioned,
      notificationId: "notification-without-bot",
    });
  });
});

describe("Mastodon OAuth authorization contracts", () => {
  const normalizedOrganizer = normalizeMastodonAccount(
    organizerAccount,
    instanceOrigin,
  );

  it("returns an ephemeral success result for the target author with required scopes", () => {
    expect(
      classifyMastodonOAuthAuthorization({
        authorizedAccount: normalizedOrganizer,
        targetAuthorAccountId: "organizer-1",
        supportedInstanceOrigin: instanceOrigin,
        accessToken: "ephemeral-access-token",
        grantedScopes: ["read:accounts", "read:statuses", "read:favourites"],
        requiredScopes: ["read:accounts", "read:statuses"],
      }),
    ).toEqual({
      ok: true,
      authorizedAccount: normalizedOrganizer,
      accessToken: "ephemeral-access-token",
      grantedScopes: ["read:accounts", "read:statuses", "read:favourites"],
    });
  });

  it("returns stable remote, author mismatch, and insufficient-scope errors", () => {
    const baseInput = {
      authorizedAccount: normalizedOrganizer,
      targetAuthorAccountId: "organizer-1",
      supportedInstanceOrigin: instanceOrigin,
      accessToken: "ephemeral-access-token",
      grantedScopes: ["read:accounts"],
      requiredScopes: ["read:accounts"],
    };
    const remoteOrganizer = normalizeMastodonAccount(
      {
        ...organizerAccount,
        acct: "organizer@remote.example",
        url: "https://remote.example/@organizer",
      },
      instanceOrigin,
    );

    expect(
      classifyMastodonOAuthAuthorization({
        ...baseInput,
        authorizedAccount: remoteOrganizer,
      }),
    ).toEqual({
      ok: false,
      code: MASTODON_OAUTH_ERROR_CODES.remoteOrganizer,
      recoverable: false,
    });
    expect(
      classifyMastodonOAuthAuthorization({
        ...baseInput,
        targetAuthorAccountId: "different-author",
      }),
    ).toEqual({
      ok: false,
      code: MASTODON_OAUTH_ERROR_CODES.authorMismatch,
      recoverable: false,
    });
    expect(
      classifyMastodonOAuthAuthorization({
        ...baseInput,
        requiredScopes: ["read:accounts", "read:blocks"],
      }),
    ).toEqual({
      ok: false,
      code: MASTODON_OAUTH_ERROR_CODES.insufficientScope,
      recoverable: true,
    });
  });
});

describe("Mastodon publication requests", () => {
  it("builds a direct organizer-only creation-link reply", () => {
    expect(
      buildCreationLinkPublicationRequest({
        targetStatusId: "status-1",
        organizerAcct: "organizer",
        message: "Open https://app.example/create/secret",
      }),
    ).toEqual({
      kind: "creation_link",
      status: "@organizer Open https://app.example/create/secret",
      visibility: "direct",
      inReplyToStatusId: "status-1",
      idempotencyKey: "lucky-mastodon:publication:v1:creation_link:status-1",
    });
  });

  it.each(["public", "unlisted"] as const)(
    "preserves %s target visibility for event and result publications",
    (targetVisibility) => {
      const eventRequest = buildEventPublicationRequest({
        eventId: "event-1",
        targetStatusId: "status-1",
        targetVisibility,
        message: "Event details",
      });
      const resultRequest = buildResultPublicationRequest({
        eventId: "event-1",
        eventNotificationStatusId: "event-status-1",
        targetVisibility,
        message: "Result details",
      });

      expect(eventRequest).toEqual({
        kind: "event_notification",
        status: "Event details",
        visibility: targetVisibility,
        inReplyToStatusId: "status-1",
        idempotencyKey:
          "lucky-mastodon:publication:v1:event_notification:event-1",
      });
      expect(resultRequest).toEqual({
        kind: "result_notification",
        status: "Result details",
        visibility: targetVisibility,
        inReplyToStatusId: "event-status-1",
        idempotencyKey:
          "lucky-mastodon:publication:v1:result_notification:event-1",
      });
    },
  );

  it("builds stable, collision-resistant logical publication keys", () => {
    expect(buildPublicationIdempotencyKey("creation_link", "status/one")).toBe(
      buildPublicationIdempotencyKey("creation_link", "status/one"),
    );
    expect(
      buildPublicationIdempotencyKey("creation_link", "status/one"),
    ).not.toBe(buildPublicationIdempotencyKey("creation_link", "status:one"));
    expect(
      buildPublicationIdempotencyKey("creation_link", "status-1"),
    ).not.toBe(
      buildPublicationIdempotencyKey("event_notification", "status-1"),
    );
  });

  it("rejects unsupported target visibility for public notifications", () => {
    expect(() =>
      buildEventPublicationRequest({
        eventId: "event-1",
        targetStatusId: "status-1",
        targetVisibility: "direct" as never,
        message: "Event details",
      }),
    ).toThrowError("Target visibility must be public or unlisted");
  });
});

describe("public giveaway Mastodon REST read contracts", () => {
  it("builds a target-status request with a normalized identifier", () => {
    expect(buildTargetStatusReadRequest(" status-1 ")).toEqual({
      targetStatusId: "status-1",
    });
  });

  it("builds resumable favorite and organizer-block page requests", () => {
    expect(
      buildFavoriteAccountsPageRequest({
        targetStatusId: "status-1",
        cursor: " favorite-page-2 ",
      }),
    ).toEqual({
      targetStatusId: "status-1",
      cursor: "favorite-page-2",
      limit: 80,
    });
    expect(buildOrganizerBlocksPageRequest({ cursor: " ", limit: 40 })).toEqual(
      { cursor: null, limit: 40 },
    );
  });

  it("rejects invalid page limits before reaching a transport adapter", () => {
    expect(() =>
      buildFavoriteAccountsPageRequest({
        targetStatusId: "status-1",
        limit: 0,
      }),
    ).toThrowError("Page limit must be an integer between 1 and 80");
    expect(() => buildOrganizerBlocksPageRequest({ limit: 81 })).toThrowError(
      "Page limit must be an integer between 1 and 80",
    );
  });

  it("normalizes target reads and account pages into immutable owned shapes", () => {
    const target = normalizeTargetStatusReadResult(
      createStatus("unlisted"),
      instanceOrigin,
    );
    const page = normalizeMastodonAccountPage(
      {
        accounts: [
          organizerAccount,
          {
            id: "remote-1",
            username: "remote",
            acct: "remote@elsewhere.example",
            display_name: "Remote",
          },
        ],
        nextCursor: " account-page-2 ",
      },
      instanceOrigin,
    );

    expect(target).toMatchObject({
      mastodonStatusId: "status-1",
      visibility: "unlisted",
      author: { mastodonAccountId: "organizer-1" },
    });
    expect(page).toEqual({
      accounts: [
        {
          mastodonAccountId: "organizer-1",
          instanceOrigin,
          canonicalActorUri: "https://social.example/users/organizer",
          username: "organizer",
          acct: "organizer",
          displayName: "Organizer",
          url: "https://social.example/@organizer",
        },
        {
          mastodonAccountId: "remote-1",
          instanceOrigin: "https://elsewhere.example",
          canonicalActorUri: null,
          username: "remote",
          acct: "remote@elsewhere.example",
          displayName: "Remote",
          url: null,
        },
      ],
      nextCursor: "account-page-2",
    });
    expect(Object.isFrozen(target)).toBe(true);
    expect(Object.isFrozen(page)).toBe(true);
    expect(Object.isFrozen(page.accounts)).toBe(true);
  });

  it("normalizes absent or blank next cursors to the terminal page", () => {
    expect(
      normalizeMastodonAccountPage(
        { accounts: [], nextCursor: " " },
        instanceOrigin,
      ),
    ).toEqual({ accounts: [], nextCursor: null });
  });
});

describe("Mastodon publication result normalization", () => {
  it.each(["public", "unlisted"] as const)(
    "accepts a published result with preserved %s visibility",
    (targetVisibility) => {
      const request = buildResultPublicationRequest({
        eventId: "event-1",
        eventNotificationStatusId: "event-status-1",
        targetVisibility,
        message: "Result details",
      });

      expect(
        normalizeMastodonPublicationResult(
          {
            id: "result-status-1",
            uri: "https://social.example/users/lucky/statuses/result-status-1",
            url: "https://social.example/@lucky/result-status-1",
            visibility: targetVisibility,
          },
          request,
        ),
      ).toEqual({
        statusId: "result-status-1",
        uri: "https://social.example/users/lucky/statuses/result-status-1",
        url: "https://social.example/@lucky/result-status-1",
        visibility: targetVisibility,
        idempotencyKey: request.idempotencyKey,
      });
    },
  );

  it("rejects publication responses that do not preserve requested visibility", () => {
    const request = buildResultPublicationRequest({
      eventId: "event-1",
      eventNotificationStatusId: "event-status-1",
      targetVisibility: "unlisted",
      message: "Result details",
    });

    expect(() =>
      normalizeMastodonPublicationResult(
        { id: "result-status-1", visibility: "public" },
        request,
      ),
    ).toThrowError("Published status visibility does not match the request");
  });
});

describe("Mastodon external error classification", () => {
  it.each([
    [401, MASTODON_ERROR_CODES.unauthorized],
    [403, MASTODON_ERROR_CODES.forbidden],
    [404, MASTODON_ERROR_CODES.notFound],
    [429, MASTODON_ERROR_CODES.rateLimited],
    [503, MASTODON_ERROR_CODES.serverError],
  ] as const)("classifies HTTP %i", (status, code) => {
    expect(classifyMastodonError({ response: { status } })).toBe(code);
  });

  it("classifies abort, network, and unknown errors without exposing messages", () => {
    expect(classifyMastodonError({ name: "AbortError" })).toBe(
      MASTODON_ERROR_CODES.timeout,
    );
    expect(classifyMastodonError(new TypeError("secret endpoint failed"))).toBe(
      MASTODON_ERROR_CODES.networkError,
    );
    expect(classifyMastodonError(new Error("secret token"))).toBe(
      MASTODON_ERROR_CODES.unknownError,
    );
  });
});
