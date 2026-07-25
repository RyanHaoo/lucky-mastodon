import { createHash } from "node:crypto";
import type {
  CapturedMastodonPublication,
  MastodonEngagementScenarioName,
  MastodonFaultConfiguration,
  MastodonFaultPhase,
  MastodonFaultSnapshot,
  MastodonOrganizerOrigin,
  MastodonScenarioName,
  MastodonScenarioSnapshot,
  MastodonVisibility,
} from "../contracts.js";
import { mastodonFaultFamilyForPhase } from "../contracts.js";

export type {
  CapturedMastodonPublication,
  MastodonOrganizerOrigin,
  MastodonScenarioName,
  MastodonScenarioSnapshot,
  MastodonVisibility,
} from "../contracts.js";
export {
  isMastodonOrganizerOrigin,
  isMastodonScenarioName,
  mastodonOrganizerOrigins,
  mastodonScenarioNames,
} from "../contracts.js";

export const mastodonFakeIds = {
  botAccount: "1000",
  organizerAccount: "2000",
  mismatchedAccount: "2001",
  targetStatus: "3000",
  mentionNotification: "4000",
  remoteOrganizerAccount: "2200",
  remoteTargetStatus: "3300",
} as const;

export const mastodonFakeTokens = {
  bot: "compose-bot-token",
  organizer: "fake-organizer-access-token",
} as const;

const AUTHORIZATION_CODE = "fake-authorization-code";
const FIXED_CREATED_AT = "2026-07-18T08:00:00.000Z";
const FIXED_TOKEN_CREATED_AT = 1_752_825_600;
const CONFIGURED_APPLICATION_SCOPES = Object.freeze([
  "read:accounts",
  "read:blocks",
  "read:favourites",
  "read:notifications",
  "read:statuses",
  "write:statuses",
]);

export interface MastodonAccountFixture {
  id: string;
  uri?: string;
  username: string;
  acct: string;
  display_name: string;
  locked: boolean;
  bot: boolean;
  discoverable: boolean;
  group: boolean;
  created_at: string;
  note: string;
  url: string;
  avatar: string;
  avatar_static: string;
  header: string;
  header_static: string;
  followers_count: number;
  following_count: number;
  statuses_count: number;
  last_status_at: string;
  emojis: readonly unknown[];
  fields: readonly unknown[];
}

export interface MastodonStatusFixture {
  id: string;
  created_at: string;
  in_reply_to_id: string | null;
  in_reply_to_account_id: string | null;
  sensitive: boolean;
  spoiler_text: string;
  visibility: MastodonVisibility;
  language: string;
  uri: string;
  url: string;
  replies_count: number;
  reblogs_count: number;
  favourites_count: number;
  edited_at: string | null;
  favourited: boolean;
  reblogged: boolean;
  muted: boolean;
  bookmarked: boolean;
  pinned: boolean;
  content: string;
  filtered: readonly unknown[];
  reblog: null;
  account: MastodonAccountFixture;
  media_attachments: readonly unknown[];
  mentions: readonly {
    id: string;
    username: string;
    url: string;
    acct: string;
  }[];
  tags: readonly unknown[];
  emojis: readonly unknown[];
  card: null;
  poll: null;
}

export interface MastodonNotificationFixture {
  id: string;
  type: "mention";
  created_at: string;
  account: MastodonAccountFixture;
  status: MastodonStatusFixture;
}

interface PendingAuthorization {
  clientId: string;
  redirectUri: string;
  scope: string;
  codeChallenge?: string;
  codeChallengeMethod?: string;
}

interface RegisteredApplication {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly redirectUris: readonly string[];
  readonly scopes: string;
}

export interface OAuthAuthorizationInput {
  clientId: string;
  redirectUri: string;
  scope: string;
  codeChallenge?: string;
  codeChallengeMethod?: string;
}

export interface OAuthTokenInput {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  codeVerifier?: string;
}

export interface PublicationInput {
  status: string;
  inReplyToId: string | null;
  visibility: MastodonVisibility;
  idempotencyKey: string | null;
}

function normalizeOrigin(origin: string): string {
  return origin.replace(/\/$/, "");
}

function createAccount(
  id: string,
  username: string,
  acct: string,
  origin: string,
  bot = false,
): MastodonAccountFixture {
  const normalizedOrigin = normalizeOrigin(origin);
  const accountOrigin = acct.includes("@")
    ? `https://${acct.slice(acct.lastIndexOf("@") + 1)}`
    : normalizedOrigin;

  return {
    id,
    uri: accountOrigin.startsWith("https:")
      ? `${accountOrigin}/users/${username}`
      : undefined,
    username,
    acct,
    display_name: username,
    locked: false,
    bot,
    discoverable: true,
    group: false,
    created_at: FIXED_CREATED_AT,
    note: "",
    url: `${accountOrigin}/@${username}`,
    avatar: `${accountOrigin}/avatars/${id}.png`,
    avatar_static: `${accountOrigin}/avatars/${id}.png`,
    header: `${accountOrigin}/headers/${id}.png`,
    header_static: `${accountOrigin}/headers/${id}.png`,
    followers_count: 10,
    following_count: 5,
    statuses_count: 20,
    last_status_at: "2026-07-18",
    emojis: [],
    fields: [],
  };
}

export function isMastodonVisibility(
  value: unknown,
): value is MastodonVisibility {
  return (
    value === "public" ||
    value === "unlisted" ||
    value === "private" ||
    value === "direct"
  );
}

export class MastodonScenarioStore {
  private scenario: MastodonScenarioName = "supported-public";
  private engagementScenario: MastodonEngagementScenarioName = "favorite";
  private organizerOrigin: MastodonOrganizerOrigin = "configured";
  private publications: CapturedMastodonPublication[] = [];
  private readonly publicationsByIdempotencyKey = new Map<
    string,
    CapturedMastodonPublication
  >();
  private pendingAuthorization: PendingAuthorization | undefined;
  private readonly notificationListeners = new Set<() => number>();
  private notificationEmissions = 0;
  private favoritePageReads = 0;
  private boostPageReads = 0;
  private replyContextReads = 0;
  private publicationAttempts = 0;
  private registrationSequence = 0;
  private revocationCount = 0;
  private readonly registrations = new Map<string, RegisteredApplication>();
  private restoreConfiguredCanonicalUris = false;
  private organizerTokenScopes = new Set<string>();
  private readonly faults = new Map<string, MastodonFaultSnapshot>();
  private readonly faultListeners = new Set<
    (fault: MastodonFaultSnapshot) => void
  >();

  constructor(private readonly otherMastodonOrigin = "https://other.example") {}

  reset(
    scenario: MastodonScenarioName = "supported-public",
    organizerOrigin: MastodonOrganizerOrigin = "configured",
    engagementScenario: MastodonEngagementScenarioName = "favorite",
  ): void {
    this.scenario = scenario;
    this.organizerOrigin = organizerOrigin;
    this.engagementScenario = engagementScenario;
    this.publications = [];
    this.publicationsByIdempotencyKey.clear();
    this.pendingAuthorization = undefined;
    this.notificationEmissions = 0;
    this.favoritePageReads = 0;
    this.boostPageReads = 0;
    this.replyContextReads = 0;
    this.publicationAttempts = 0;
    this.registrationSequence = 0;
    this.revocationCount = 0;
    this.registrations.clear();
    this.restoreConfiguredCanonicalUris = false;
    this.organizerTokenScopes.clear();
    this.faults.clear();
  }

  setScenario(
    scenario: MastodonScenarioName,
    organizerOrigin: MastodonOrganizerOrigin = this.organizerOrigin,
    engagementScenario: MastodonEngagementScenarioName = this
      .engagementScenario,
  ): void {
    this.restoreConfiguredCanonicalUris =
      this.scenario === "actor-uri-missing" &&
      scenario !== "actor-uri-missing" &&
      organizerOrigin === "configured";
    this.scenario = scenario;
    this.organizerOrigin = organizerOrigin;
    this.engagementScenario = engagementScenario;
  }

  snapshot(): MastodonScenarioSnapshot {
    return {
      scenario: this.scenario,
      engagementScenario: this.engagementScenario,
      organizerOrigin: this.organizerOrigin,
      notificationEmissions: this.notificationEmissions,
      favoritePageReads: this.favoritePageReads,
      boostPageReads: this.boostPageReads,
      replyContextReads: this.replyContextReads,
      replyRefreshPending:
        this.engagementScenario === "reply-refresh" &&
        this.replyContextReads === 0,
      publicationAttempts: this.publicationAttempts,
      publications: structuredClone(this.publications),
      registrations: this.registrations.size,
      revocations: this.revocationCount,
      faults: [...this.faults.values()].map((fault) => structuredClone(fault)),
    };
  }

  configureFault(input: MastodonFaultConfiguration): MastodonFaultSnapshot {
    const fault: MastodonFaultSnapshot = {
      ...input,
      family: mastodonFaultFamilyForPhase(input.phase),
      hits: 0,
    };
    this.faults.set(this.faultKey(input.origin, input.phase), fault);
    for (const listener of this.faultListeners) listener(fault);
    return structuredClone(fault);
  }

  clearFault(input?: {
    origin?: MastodonOrganizerOrigin;
    phase?: MastodonFaultPhase;
  }): void {
    for (const [key, fault] of this.faults) {
      if (
        (input?.origin === undefined || fault.origin === input.origin) &&
        (input?.phase === undefined || fault.phase === input.phase)
      ) {
        this.faults.delete(key);
      }
    }
  }

  consumeFault(
    origin: MastodonOrganizerOrigin,
    phase: MastodonFaultPhase,
    cursor?: string | null,
  ): MastodonFaultSnapshot | undefined {
    const key = this.faultKey(origin, phase);
    const fault = this.faults.get(key);
    if (
      !fault ||
      (fault.cursor !== undefined && fault.cursor !== (cursor ?? null))
    ) {
      return undefined;
    }
    const consumed = { ...fault, hits: fault.hits + 1 };
    if (fault.remaining === undefined) {
      this.faults.set(key, consumed);
    } else if (fault.remaining > 1) {
      this.faults.set(key, {
        ...consumed,
        remaining: fault.remaining - 1,
      });
    } else {
      this.faults.delete(key);
    }
    if (fault.kind === "idempotency_expired") {
      this.publicationsByIdempotencyKey.clear();
    }
    return consumed;
  }

  originKind(origin: string): MastodonOrganizerOrigin {
    return normalizeOrigin(origin) === this.otherMastodonOrigin
      ? "other"
      : "configured";
  }

  subscribeToFaults(
    listener: (fault: MastodonFaultSnapshot) => void,
  ): () => void {
    this.faultListeners.add(listener);
    return () => this.faultListeners.delete(listener);
  }

  private faultKey(
    origin: MastodonOrganizerOrigin,
    phase: MastodonFaultPhase,
  ): string {
    return `${origin}:${phase}`;
  }

  isExternalFailure(): boolean {
    return this.scenario === "external-failure";
  }

  shouldFailFavoriteCollection(): boolean {
    return (
      this.scenario === "favorite-collection-failure" ||
      this.isExternalFailure()
    );
  }

  shouldFailPublication(): boolean {
    this.publicationAttempts += 1;
    return this.scenario === "publication-failure" || this.isExternalFailure();
  }

  isBotToken(token: string | undefined): boolean {
    return (
      token === mastodonFakeTokens.bot || token === "fake-bot-access-token"
    );
  }

  isOrganizerToken(token: string | undefined): boolean {
    return (
      this.scenario !== "authorization-invalid" &&
      token === mastodonFakeTokens.organizer
    );
  }

  organizerTokenHasScope(scope: string): boolean {
    return this.organizerTokenScopes.has(scope);
  }

  getAccount(id: string, origin: string): MastodonAccountFixture | undefined {
    const accounts = [
      this.getBotAccount(origin),
      this.getTargetAuthor(origin),
      this.getAuthorizedAccount(origin),
      ...this.getFavouriteAccounts(origin),
      ...this.getBoostAccounts(origin),
      ...this.getReplyAccounts(origin),
    ];

    return accounts.find((account) => account.id === id);
  }

  getBotAccount(_origin: string): MastodonAccountFixture {
    return createAccount(
      mastodonFakeIds.botAccount,
      "lucky_bot",
      "lucky_bot@configured.test",
      "https://configured.test",
      true,
    );
  }

  getTargetAuthor(origin: string): MastodonAccountFixture {
    const usesOtherOrigin = this.organizerOrigin === "other";
    const account = createAccount(
      usesOtherOrigin && normalizeOrigin(origin) === this.otherMastodonOrigin
        ? mastodonFakeIds.remoteOrganizerAccount
        : mastodonFakeIds.organizerAccount,
      "organizer",
      usesOtherOrigin
        ? `organizer@${new URL(this.otherMastodonOrigin).hostname}`
        : "organizer",
      usesOtherOrigin ? this.otherMastodonOrigin : origin,
    );
    if (this.restoreConfiguredCanonicalUris) {
      account.uri = `https://configured.test/users/${account.username}`;
    }
    if (this.scenario === "actor-uri-missing") {
      delete account.uri;
    }
    return account;
  }

  getAuthorizedAccount(origin: string): MastodonAccountFixture {
    if (this.scenario === "oauth-author-mismatch") {
      return createAccount(
        mastodonFakeIds.mismatchedAccount,
        "different_author",
        this.organizerOrigin === "other"
          ? `different_author@${new URL(this.otherMastodonOrigin).hostname}`
          : "different_author",
        this.organizerOrigin === "other" ? this.otherMastodonOrigin : origin,
      );
    }

    return this.getTargetAuthor(origin);
  }

  getStatus(origin: string): MastodonStatusFixture {
    const normalizedOrigin = normalizeOrigin(origin);
    const author = this.getTargetAuthor(origin);
    const bot = this.getBotAccount(origin);
    const visibility = this.getVisibility();

    return {
      id:
        this.organizerOrigin === "other" &&
        normalizedOrigin === this.otherMastodonOrigin
          ? mastodonFakeIds.remoteTargetStatus
          : mastodonFakeIds.targetStatus,
      created_at: FIXED_CREATED_AT,
      in_reply_to_id: null,
      in_reply_to_account_id: null,
      sensitive: false,
      spoiler_text: "奖品详情",
      visibility,
      language: "en",
      uri: `${
        this.organizerOrigin === "other"
          ? this.otherMastodonOrigin
          : this.restoreConfiguredCanonicalUris
            ? "https://configured.test"
            : normalizedOrigin
      }/users/${author.username}/statuses/${mastodonFakeIds.targetStatus}`,
      url: `${
        this.organizerOrigin === "other"
          ? this.otherMastodonOrigin
          : normalizedOrigin
      }/@${author.username}/${mastodonFakeIds.targetStatus}`,
      replies_count: 0,
      reblogs_count: 0,
      favourites_count: 3,
      edited_at: null,
      favourited: false,
      reblogged: false,
      muted: false,
      bookmarked: false,
      pinned: false,
      content: `<p><span class="h-card"><a href="${bot.url}" class="u-url mention">@<span>${bot.username}</span></a></span> giveaway</p>`,
      filtered: [],
      reblog: null,
      account: author,
      media_attachments: [],
      mentions: [
        {
          id: bot.id,
          username: bot.username,
          url: bot.url,
          acct: bot.acct,
        },
      ],
      tags: [],
      emojis: [],
      card: null,
      poll: null,
    };
  }

  getNotification(origin: string): MastodonNotificationFixture {
    const status = this.getStatus(origin);
    return {
      id: mastodonFakeIds.mentionNotification,
      type: "mention",
      created_at: FIXED_CREATED_AT,
      account: status.account,
      status,
    };
  }

  issueAuthorization(
    input: OAuthAuthorizationInput,
  ):
    | { readonly kind: "ok"; readonly code: string }
    | { readonly kind: "invalid_client" | "invalid_scope" } {
    if (!this.isKnownApplication(input.clientId, input.redirectUri)) {
      return { kind: "invalid_client" };
    }
    const registeredScopes =
      input.clientId === "compose-client"
        ? CONFIGURED_APPLICATION_SCOPES
        : (this.registrations.get(input.clientId)?.scopes.split(/\s+/) ?? []);
    if (
      !input.scope
        .split(/\s+/)
        .filter(Boolean)
        .every((scope) => registeredScopes.includes(scope))
    ) {
      return { kind: "invalid_scope" };
    }
    this.pendingAuthorization = { ...input };
    return { kind: "ok", code: AUTHORIZATION_CODE };
  }

  exchangeAuthorizationCode(input: OAuthTokenInput):
    | {
        access_token: string;
        token_type: "Bearer";
        scope: string;
        created_at: number;
      }
    | undefined {
    const pending = this.pendingAuthorization;
    if (
      !pending ||
      input.code !== AUTHORIZATION_CODE ||
      input.clientId !== pending.clientId ||
      !this.isValidClientSecret(input.clientId, input.clientSecret) ||
      input.redirectUri !== pending.redirectUri ||
      !this.isValidCodeVerifier(pending, input.codeVerifier)
    ) {
      return undefined;
    }

    this.pendingAuthorization = undefined;
    this.organizerTokenScopes = new Set(
      pending.scope.split(/\s+/).filter(Boolean),
    );
    return {
      access_token: mastodonFakeTokens.organizer,
      token_type: "Bearer",
      scope: pending.scope,
      created_at: FIXED_TOKEN_CREATED_AT,
    };
  }

  registerApplication(input: {
    redirectUris: readonly string[];
    scopes: string;
  }): { client_id: string; client_secret: string } {
    this.registrationSequence += 1;
    const clientId = `instance-client-${this.registrationSequence}`;
    const clientSecret = `instance-secret-${this.registrationSequence}`;
    this.registrations.set(clientId, {
      clientId,
      clientSecret,
      redirectUris: [...input.redirectUris],
      scopes: input.scopes,
    });
    return { client_id: clientId, client_secret: clientSecret };
  }

  configuredApplication(callbackUri: string) {
    return {
      id: "compose-application",
      name: "Lucky Mastodon",
      scopes: CONFIGURED_APPLICATION_SCOPES,
      redirect_uri: callbackUri,
      redirect_uris: [callbackUri],
    };
  }

  revokeToken(token: string | undefined): boolean {
    if (!this.isOrganizerToken(token)) return false;
    this.revocationCount += 1;
    return true;
  }

  getSearchStatus(origin: string): MastodonStatusFixture {
    const status = this.getStatus(origin);
    return this.scenario === "status-mismatch"
      ? {
          ...status,
          uri: `${
            this.organizerOrigin === "other"
              ? this.otherMastodonOrigin
              : normalizeOrigin(origin)
          }/users/organizer/statuses/wrong`,
        }
      : status;
  }

  private isKnownApplication(clientId: string, redirectUri: string): boolean {
    if (clientId === "compose-client") return true;
    return (
      this.registrations.get(clientId)?.redirectUris.includes(redirectUri) ===
      true
    );
  }

  private isValidClientSecret(clientId: string, clientSecret: string): boolean {
    if (clientId === "compose-client")
      return clientSecret === "compose-client-secret";
    return this.registrations.get(clientId)?.clientSecret === clientSecret;
  }

  subscribeToNotifications(listener: () => number): () => void {
    this.notificationListeners.add(listener);
    return () => this.notificationListeners.delete(listener);
  }

  emitNotification(): number {
    this.notificationEmissions += 1;
    let recipients = 0;
    for (const listener of this.notificationListeners) {
      recipients += listener();
    }
    return recipients;
  }

  hasEmittedNotification(): boolean {
    return this.notificationEmissions > 0;
  }

  capturePublication(
    input: PublicationInput,
    origin: string,
  ): {
    capture: CapturedMastodonPublication;
    status: MastodonStatusFixture;
  } {
    const existing = input.idempotencyKey
      ? this.publicationsByIdempotencyKey.get(input.idempotencyKey)
      : undefined;
    const capture =
      existing ??
      ({
        id: String(5_000 + this.publications.length),
        createdAt: new Date().toISOString(),
        status: input.status,
        inReplyToId: input.inReplyToId,
        visibility: input.visibility,
        idempotencyKey: input.idempotencyKey,
      } satisfies CapturedMastodonPublication);

    if (!existing) {
      this.publications.push(capture);
      if (input.idempotencyKey) {
        this.publicationsByIdempotencyKey.set(input.idempotencyKey, capture);
      }
    }

    const status = this.getStatus(origin);
    return {
      capture,
      status: {
        ...status,
        id: capture.id,
        created_at: capture.createdAt,
        in_reply_to_id: capture.inReplyToId,
        in_reply_to_account_id: capture.inReplyToId
          ? mastodonFakeIds.organizerAccount
          : null,
        visibility: capture.visibility,
        uri: `${normalizeOrigin(origin)}/users/lucky_bot/statuses/${capture.id}`,
        url: `${normalizeOrigin(origin)}/@lucky_bot/${capture.id}`,
        content: `<p>${capture.status}</p>`,
        account: this.getBotAccount(origin),
        mentions: [],
      },
    };
  }

  listPublicationStatuses(origin: string): readonly MastodonStatusFixture[] {
    return this.publications.map((publication) => {
      const status = this.getStatus(origin);
      return {
        ...status,
        id: publication.id,
        created_at: publication.createdAt,
        in_reply_to_id: publication.inReplyToId,
        in_reply_to_account_id: publication.inReplyToId
          ? mastodonFakeIds.organizerAccount
          : null,
        visibility: publication.visibility,
        uri: `${normalizeOrigin(origin)}/users/lucky_bot/statuses/${publication.id}`,
        url: `${normalizeOrigin(origin)}/@lucky_bot/${publication.id}`,
        content: `<p>${publication.status}</p>`,
        account: this.getBotAccount(origin),
        mentions: [],
      };
    });
  }

  getFavouritePage(
    cursor: string | undefined,
    origin: string,
  ): { accounts: readonly MastodonAccountFixture[]; nextCursor?: string } {
    this.favoritePageReads += 1;
    const accounts = this.getFavouriteAccounts(origin);
    return this.paginateAccounts(
      accounts,
      cursor,
      "favorite-page-2",
      this.engagementScenario !== "limit-4095" &&
        this.engagementScenario !== "limit-4096",
    );
  }

  getBoostPage(
    cursor: string | undefined,
    origin: string,
  ): { accounts: readonly MastodonAccountFixture[]; nextCursor?: string } {
    this.boostPageReads += 1;
    return this.paginateAccounts(
      this.getBoostAccounts(origin),
      cursor,
      "boost-page-2",
    );
  }

  getReplyContext(origin: string): {
    readonly descendants: readonly MastodonStatusFixture[];
    readonly asyncRefreshPending: boolean;
  } {
    this.replyContextReads += 1;
    const target = this.getStatus(origin);
    const accounts = this.getReplyAccounts(origin);
    const directReply = (
      account: MastodonAccountFixture,
      index: number,
      visibility: MastodonVisibility = "public",
      parentId = target.id,
    ): MastodonStatusFixture => ({
      ...target,
      id: `reply-${index}`,
      uri: `${normalizeOrigin(origin)}/users/${account.username}/statuses/reply-${index}`,
      url: `${normalizeOrigin(origin)}/@${account.username}/reply-${index}`,
      in_reply_to_id: parentId,
      in_reply_to_account_id: target.account.id,
      visibility,
      account,
      content: `<p>private-reply-fixture-${index}</p>`,
      mentions: [],
    });
    const descendants =
      this.engagementScenario === "reply-saturated"
        ? Array.from({ length: 4_096 }, (_, index) =>
            directReply(
              accounts[index] ?? this.createParticipant(origin, index),
              index,
            ),
          )
        : [
            directReply(accounts[0] ?? this.createParticipant(origin, 0), 0),
            directReply(
              accounts[1] ?? this.createParticipant(origin, 1),
              1,
              "unlisted",
            ),
            directReply(
              accounts[2] ?? this.createParticipant(origin, 2),
              2,
              "public",
              "reply-0",
            ),
            directReply(
              accounts[2] ?? this.createParticipant(origin, 2),
              3,
              "private",
            ),
            directReply(
              accounts[3] ?? this.createParticipant(origin, 3),
              4,
              "direct",
            ),
            directReply(accounts[0] ?? this.createParticipant(origin, 0), 5),
          ];
    return {
      descendants,
      asyncRefreshPending:
        this.engagementScenario === "reply-refresh" &&
        this.replyContextReads === 1,
    };
  }

  private paginateAccounts(
    accounts: readonly MastodonAccountFixture[],
    cursor: string | undefined,
    nextCursor: string,
    overlapBoundary = true,
  ): { accounts: readonly MastodonAccountFixture[]; nextCursor?: string } {
    if (accounts.length === 0) {
      return { accounts: [] };
    }

    if (cursor === nextCursor) {
      return { accounts: accounts.slice(overlapBoundary ? 1 : 2) };
    }

    if (accounts.length === 1) {
      return { accounts };
    }

    return {
      accounts: accounts.slice(0, 2),
      nextCursor,
    };
  }

  getBlockedAccounts(origin: string): readonly MastodonAccountFixture[] {
    if (this.scenario !== "candidate-requires-randomness") {
      return [];
    }

    const blockedAccount = this.getFavouriteAccounts(origin)[1];
    return blockedAccount ? [blockedAccount] : [];
  }

  private getVisibility(): MastodonVisibility {
    switch (this.scenario) {
      case "supported-unlisted":
        return "unlisted";
      case "private-unsupported":
        return "private";
      case "direct-unsupported":
        return "direct";
      default:
        return "public";
    }
  }

  private getFavouriteAccounts(
    origin: string,
  ): readonly MastodonAccountFixture[] {
    if (this.scenario === "candidate-zero") {
      return [];
    }

    if (
      this.engagementScenario === "limit-4095" ||
      this.engagementScenario === "limit-4096"
    ) {
      const count = this.engagementScenario === "limit-4095" ? 4_095 : 4_096;
      return Array.from({ length: count }, (_, index) =>
        this.createParticipant(origin, index),
      );
    }

    const accounts = [
      this.createParticipant(origin, 0),
      this.createParticipant(origin, 1),
    ];

    if (
      this.scenario === "candidate-requires-randomness" ||
      this.scenario === "supported-public" ||
      this.scenario === "supported-unlisted"
    ) {
      accounts.push(
        createAccount("2102", "participant_three", "participant_three", origin),
      );
    }

    if (this.scenario === "candidate-requires-randomness") {
      accounts.push(
        createAccount("2103", "participant_four", "participant_four", origin),
      );
    }

    if (this.engagementScenario === "all-overlap") {
      accounts.push(this.getTargetAuthor(origin), this.getBotAccount(origin));
    }

    return accounts;
  }

  private getBoostAccounts(origin: string): readonly MastodonAccountFixture[] {
    const accounts = [
      this.createParticipant(origin, 0),
      this.createParticipant(origin, 2),
    ];
    return this.engagementScenario === "all-overlap"
      ? [...accounts, this.createParticipant(origin, 1)]
      : accounts;
  }

  private getReplyAccounts(origin: string): readonly MastodonAccountFixture[] {
    if (this.engagementScenario === "reply-saturated") {
      return Array.from({ length: 4_096 }, (_, index) =>
        this.createParticipant(origin, index),
      );
    }
    return [
      this.createParticipant(origin, 0),
      this.createParticipant(origin, 3),
      this.createParticipant(origin, 2),
      this.createParticipant(origin, 1),
    ];
  }

  private createParticipant(
    origin: string,
    index: number,
  ): MastodonAccountFixture {
    const suffix = ["one", "two", "three", "four"][index] ?? String(index + 1);
    return createAccount(
      String(2_100 + index),
      `participant_${suffix}`,
      `participant_${suffix}`,
      origin,
    );
  }

  private isValidCodeVerifier(
    pending: PendingAuthorization,
    codeVerifier: string | undefined,
  ): boolean {
    if (!pending.codeChallenge) {
      return true;
    }

    if (!codeVerifier || pending.codeChallengeMethod !== "S256") {
      return false;
    }

    return (
      createHash("sha256").update(codeVerifier).digest("base64url") ===
      pending.codeChallenge
    );
  }
}
