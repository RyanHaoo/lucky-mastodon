export const MASTODON_MENTION_CLASSIFICATION_CODES = {
  botNotMentioned: "bot_not_mentioned",
  missingTargetStatus: "missing_target_status",
  unsupportedNotificationType: "unsupported_notification_type",
  unsupportedVisibility: "unsupported_visibility",
} as const;

export type MastodonMentionClassificationCode =
  (typeof MASTODON_MENTION_CLASSIFICATION_CODES)[keyof typeof MASTODON_MENTION_CLASSIFICATION_CODES];

export const MASTODON_OAUTH_ERROR_CODES = {
  accessDenied: "oauth_access_denied",
  accountLookupFailed: "oauth_account_lookup_failed",
  authorMismatch: "oauth_author_mismatch",
  insufficientScope: "oauth_insufficient_scope",
  invalidState: "oauth_invalid_state",
  tokenExchangeFailed: "oauth_token_exchange_failed",
} as const;

export type MastodonOAuthErrorCode =
  (typeof MASTODON_OAUTH_ERROR_CODES)[keyof typeof MASTODON_OAUTH_ERROR_CODES];

export const MASTODON_ERROR_CODES = {
  clientError: "mastodon_client_error",
  forbidden: "mastodon_forbidden",
  invalidResponse: "mastodon_invalid_response",
  networkError: "mastodon_network_error",
  notFound: "mastodon_not_found",
  rateLimited: "mastodon_rate_limited",
  serverError: "mastodon_server_error",
  timeout: "mastodon_timeout",
  unauthorized: "mastodon_unauthorized",
  unknownError: "mastodon_unknown_error",
} as const;

export type MastodonErrorCode =
  (typeof MASTODON_ERROR_CODES)[keyof typeof MASTODON_ERROR_CODES];

export type SupportedPublicGiveawayVisibility = "public" | "unlisted";
export type MastodonPublicationVisibility =
  | SupportedPublicGiveawayVisibility
  | "direct";

export interface MastodonAccountDto {
  readonly id: string;
  readonly uri?: string | null;
  readonly username: string;
  readonly acct: string;
  readonly display_name?: string;
  readonly url?: string | null;
}

export interface MastodonMentionDto {
  readonly id: string;
  readonly username: string;
  readonly acct: string;
  readonly url?: string | null;
}

export interface MastodonStatusDto {
  readonly id: string;
  readonly created_at: string;
  readonly uri?: string | null;
  readonly url?: string | null;
  readonly visibility: string;
  readonly spoiler_text: string;
  readonly content: string;
  readonly account: MastodonAccountDto;
  readonly mentions?: readonly MastodonMentionDto[];
}

export interface MastodonMentionNotificationDto {
  readonly id: string;
  readonly type: string;
  readonly account: MastodonAccountDto;
  readonly status?: MastodonStatusDto | null;
}

export interface NormalizedMastodonAccount {
  readonly mastodonAccountId: string;
  readonly instanceOrigin: string;
  readonly canonicalActorUri: string | null;
  readonly username: string;
  readonly acct: string;
  readonly displayName: string;
  readonly url: string | null;
}

export interface NormalizedMastodonMention {
  readonly mastodonAccountId: string;
  readonly instanceOrigin: string;
  readonly username: string;
  readonly acct: string;
  readonly url: string | null;
}

export interface NormalizedMastodonStatus {
  readonly mastodonStatusId: string;
  readonly uri: string | null;
  readonly url: string | null;
  readonly visibility: string;
  readonly contentWarning: string;
  readonly content: string;
  readonly publishedAt: Date;
  readonly author: NormalizedMastodonAccount;
  readonly mentions: readonly NormalizedMastodonMention[];
}

export interface NormalizedMastodonMentionNotification {
  readonly notificationId: string;
  readonly notificationType: string;
  readonly account: NormalizedMastodonAccount;
  readonly status: NormalizedMastodonStatus | null;
}

export interface SupportedPublicGiveawayMention {
  readonly supported: true;
  readonly notificationId: string;
  readonly targetStatus: NormalizedMastodonStatus & {
    readonly visibility: SupportedPublicGiveawayVisibility;
  };
}

export type UnsupportedPublicGiveawayMention =
  | {
      readonly supported: false;
      readonly code: typeof MASTODON_MENTION_CLASSIFICATION_CODES.unsupportedVisibility;
      readonly notificationId: string;
      readonly targetVisibility: string;
    }
  | {
      readonly supported: false;
      readonly code:
        | typeof MASTODON_MENTION_CLASSIFICATION_CODES.botNotMentioned
        | typeof MASTODON_MENTION_CLASSIFICATION_CODES.missingTargetStatus
        | typeof MASTODON_MENTION_CLASSIFICATION_CODES.unsupportedNotificationType;
      readonly notificationId: string;
    };

export type PublicGiveawayMentionClassification =
  | SupportedPublicGiveawayMention
  | UnsupportedPublicGiveawayMention;

export interface MastodonOAuthAuthorizationInput {
  readonly authorizedAccount: NormalizedMastodonAccount;
  readonly targetAuthorAccountId: string;
  readonly accessToken: string;
  readonly grantedScopes: readonly string[];
  readonly requiredScopes: readonly string[];
}

export interface MastodonOAuthAuthorizationSuccess {
  readonly ok: true;
  readonly authorizedAccount: NormalizedMastodonAccount;
  readonly accessToken: string;
  readonly grantedScopes: readonly string[];
}

export interface MastodonOAuthAuthorizationFailure {
  readonly ok: false;
  readonly code: MastodonOAuthErrorCode;
  readonly recoverable: boolean;
}

export type MastodonOAuthAuthorizationResult =
  | MastodonOAuthAuthorizationSuccess
  | MastodonOAuthAuthorizationFailure;

export type MastodonPublicationKind =
  | "creation_link"
  | "event_notification"
  | "result_notification"
  | "authorization_renewal"
  | "failure_feedback"
  | "unsupported_feedback";

export interface MastodonPublicationRequest {
  readonly kind: MastodonPublicationKind;
  readonly status: string;
  readonly visibility: MastodonPublicationVisibility;
  readonly inReplyToStatusId: string;
  readonly idempotencyKey: string;
}

export interface CreationLinkPublicationInput {
  readonly targetStatusId: string;
  readonly organizerAcct: string;
  readonly message: string;
}

export interface EventPublicationInput {
  readonly eventId: string;
  readonly targetStatusId: string;
  readonly targetVisibility: SupportedPublicGiveawayVisibility;
  readonly message: string;
}

export interface ResultPublicationInput {
  readonly eventId: string;
  readonly eventNotificationStatusId: string;
  readonly targetVisibility: SupportedPublicGiveawayVisibility;
  readonly message: string;
}

export const MASTODON_DEFAULT_PAGE_LIMIT = 80;
export const MASTODON_MAX_PAGE_LIMIT = 80;

export interface MastodonTargetStatusReadRequest {
  readonly targetStatusId: string;
}

export interface MastodonFavoriteAccountsPageRequest {
  readonly targetStatusId: string;
  readonly cursor: string | null;
  readonly limit: number;
}

export interface MastodonBoostAccountsPageRequest {
  readonly targetStatusId: string;
  readonly cursor: string | null;
  readonly limit: number;
}

export interface MastodonReplyContextRequest {
  readonly targetStatusId: string;
}

export interface MastodonOrganizerBlocksPageRequest {
  readonly cursor: string | null;
  readonly limit: number;
}

export interface MastodonAccountPageDto {
  readonly accounts: readonly MastodonAccountDto[];
  readonly nextCursor?: string | null;
}

export interface NormalizedMastodonAccountPage {
  readonly accounts: readonly NormalizedMastodonAccount[];
  readonly nextCursor: string | null;
}

export interface MastodonReplyDescendantDto {
  readonly inReplyToStatusId: string | null;
  readonly visibility: string;
  readonly account: MastodonAccountDto;
}

export interface NormalizedMastodonReplyContext {
  readonly accounts: readonly NormalizedMastodonAccount[];
  readonly asyncRefresh: {
    readonly pending: boolean;
    readonly retryAfterSeconds: number | null;
  };
  readonly saturated: boolean;
}

export interface MastodonPublishedStatusDto {
  readonly id: string;
  readonly created_at: string;
  readonly uri?: string | null;
  readonly url?: string | null;
  readonly visibility: string;
}

export interface MastodonPublicationResult {
  readonly statusId: string;
  readonly uri: string | null;
  readonly url: string | null;
  readonly visibility: MastodonPublicationVisibility;
  readonly idempotencyKey: string;
  readonly acceptedAt: Date;
}

/**
 * Authentication is scoped by the application when constructing an adapter.
 * This keeps credentials and transport-specific client types outside the
 * shared contract.
 */
export interface PublicGiveawayMastodonRestAdapter {
  readTargetStatus(
    request: MastodonTargetStatusReadRequest,
  ): Promise<NormalizedMastodonStatus>;
  listFavoriteAccounts(
    request: MastodonFavoriteAccountsPageRequest,
  ): Promise<NormalizedMastodonAccountPage>;
  listBoostAccounts(
    request: MastodonBoostAccountsPageRequest,
  ): Promise<NormalizedMastodonAccountPage>;
  readReplyContext(
    request: MastodonReplyContextRequest,
  ): Promise<NormalizedMastodonReplyContext>;
  listOrganizerBlocks(
    request: MastodonOrganizerBlocksPageRequest,
  ): Promise<NormalizedMastodonAccountPage>;
  publishStatus(
    request: MastodonPublicationRequest,
  ): Promise<MastodonPublicationResult>;
}

function requireNonEmpty(value: string, fieldName: string): string {
  const normalizedValue = value.trim();

  if (normalizedValue.length === 0) {
    throw new TypeError(`${fieldName} must not be empty`);
  }

  return normalizedValue;
}

interface PlatformUrl {
  hash: string;
  hostname: string;
  readonly origin: string;
  password: string;
  pathname: string;
  port: string;
  readonly protocol: string;
  readonly href: string;
  readonly search: string;
  username: string;
}

const PlatformUrl = (
  globalThis as unknown as {
    readonly URL: new (input: string) => PlatformUrl;
  }
).URL;

function normalizeInstanceOrigin(origin: string): string {
  const parsedOrigin = new PlatformUrl(
    requireNonEmpty(origin, "Instance origin"),
  );

  if (parsedOrigin.protocol !== "https:" && parsedOrigin.protocol !== "http:") {
    throw new TypeError("Instance origin must use HTTP or HTTPS");
  }

  return parsedOrigin.origin.toLowerCase();
}

export function normalizeCanonicalMastodonUri(
  value: string,
  fieldName: string = "Canonical Mastodon URI",
): string {
  const parsed = new PlatformUrl(requireNonEmpty(value, fieldName));
  if (parsed.protocol !== "https:") {
    throw new TypeError(`${fieldName} must use HTTPS`);
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new TypeError(`${fieldName} must not contain credentials`);
  }
  if (parsed.hash.length > 0) {
    throw new TypeError(`${fieldName} must not contain a fragment`);
  }

  parsed.hostname = parsed.hostname.replace(/\.$/, "").toLowerCase();
  if (parsed.port === "443") {
    parsed.port = "";
  }
  return parsed.href;
}

export function canonicalMastodonUriOrigin(value: string): string {
  return new PlatformUrl(normalizeCanonicalMastodonUri(value)).origin;
}

export function requireCanonicalMastodonUriOnOrigin(
  value: string,
  expectedOrigin: string,
  fieldName: string = "Canonical Mastodon URI",
): string {
  const uri = normalizeCanonicalMastodonUri(value, fieldName);
  if (new PlatformUrl(uri).origin !== normalizeInstanceOrigin(expectedOrigin)) {
    throw new TypeError(`${fieldName} must use the bound instance origin`);
  }
  return uri;
}

function normalizeOptionalText(
  value: string | null | undefined,
): string | null {
  if (value === null || value === undefined) {
    return null;
  }

  const normalizedValue = value.trim();
  return normalizedValue.length > 0 ? normalizedValue : null;
}

function normalizePageCursor(cursor: string | null | undefined): string | null {
  return normalizeOptionalText(cursor);
}

function normalizePageLimit(limit: number | undefined): number {
  const normalizedLimit = limit ?? MASTODON_DEFAULT_PAGE_LIMIT;

  if (
    !Number.isInteger(normalizedLimit) ||
    normalizedLimit < 1 ||
    normalizedLimit > MASTODON_MAX_PAGE_LIMIT
  ) {
    throw new RangeError(
      `Page limit must be an integer between 1 and ${MASTODON_MAX_PAGE_LIMIT}`,
    );
  }

  return normalizedLimit;
}

function accountInstanceOrigin(
  acct: string,
  sourceInstanceOrigin: string,
): string {
  const separatorIndex = acct.lastIndexOf("@");

  if (separatorIndex <= 0 || separatorIndex === acct.length - 1) {
    return normalizeInstanceOrigin(sourceInstanceOrigin);
  }

  return normalizeInstanceOrigin(`https://${acct.slice(separatorIndex + 1)}`);
}

export function normalizeMastodonWebfingerDomain(value: string): string {
  const domain = requireNonEmpty(value, "Mastodon WebFinger domain");
  if (domain.includes("://") || /[\s/@]/.test(domain)) {
    throw new TypeError("Mastodon WebFinger domain must be a DNS hostname");
  }

  const parsed = new PlatformUrl(`https://${domain}`);
  if (
    parsed.username.length > 0 ||
    parsed.password.length > 0 ||
    parsed.pathname !== "/" ||
    parsed.search.length > 0 ||
    parsed.hash.length > 0 ||
    (parsed.port.length > 0 && parsed.port !== "443")
  ) {
    throw new TypeError("Mastodon WebFinger domain must be a DNS hostname");
  }

  parsed.hostname = parsed.hostname.replace(/\.$/, "").toLowerCase();
  parsed.port = "";
  return parsed.hostname;
}

export function qualifyMastodonAcct(
  value: string,
  webfingerDomain: string,
): string {
  const acct = requireNonEmpty(value, "Mastodon acct").replace(/^@+/, "");
  if (/\s/.test(acct)) {
    throw new TypeError("Mastodon acct must not contain whitespace");
  }

  const separatorIndex = acct.lastIndexOf("@");
  if (separatorIndex > 0 && separatorIndex < acct.length - 1) {
    return acct;
  }
  if (separatorIndex >= 0) {
    throw new TypeError("Mastodon acct must contain a valid username");
  }

  return `${acct}@${normalizeMastodonWebfingerDomain(webfingerDomain)}`;
}

export function normalizeMastodonAccount(
  account: MastodonAccountDto,
  sourceInstanceOrigin: string,
  webfingerDomain?: string,
): NormalizedMastodonAccount {
  const rawAcct = requireNonEmpty(account.acct, "Account acct").replace(
    /^@+/,
    "",
  );
  const acct =
    webfingerDomain === undefined
      ? rawAcct
      : qualifyMastodonAcct(rawAcct, webfingerDomain);

  return Object.freeze({
    mastodonAccountId: requireNonEmpty(account.id, "Account id"),
    instanceOrigin: accountInstanceOrigin(acct, sourceInstanceOrigin),
    canonicalActorUri:
      normalizeOptionalText(account.uri) === null
        ? null
        : normalizeCanonicalMastodonUri(
            requireNonEmpty(account.uri ?? "", "Account URI"),
            "Account URI",
          ),
    username: requireNonEmpty(account.username, "Account username"),
    acct,
    displayName: account.display_name?.trim() ?? "",
    url: normalizeOptionalText(account.url),
  });
}

function normalizeMastodonMention(
  mention: MastodonMentionDto,
  sourceInstanceOrigin: string,
  webfingerDomain?: string,
): NormalizedMastodonMention {
  const rawAcct = requireNonEmpty(mention.acct, "Mention acct").replace(
    /^@+/,
    "",
  );
  const acct =
    webfingerDomain === undefined
      ? rawAcct
      : qualifyMastodonAcct(rawAcct, webfingerDomain);

  return Object.freeze({
    mastodonAccountId: requireNonEmpty(mention.id, "Mention account id"),
    instanceOrigin: accountInstanceOrigin(acct, sourceInstanceOrigin),
    username: requireNonEmpty(mention.username, "Mention username"),
    acct,
    url: normalizeOptionalText(mention.url),
  });
}

export function normalizeMastodonStatus(
  status: MastodonStatusDto,
  sourceInstanceOrigin: string,
  webfingerDomain?: string,
): NormalizedMastodonStatus {
  const publishedAt = new Date(status.created_at);
  if (Number.isNaN(publishedAt.getTime())) {
    throw new TypeError("Status publication timestamp is invalid");
  }

  return Object.freeze({
    mastodonStatusId: requireNonEmpty(status.id, "Status id"),
    uri:
      normalizeOptionalText(status.uri) === null
        ? null
        : normalizeCanonicalMastodonUri(
            requireNonEmpty(status.uri ?? "", "Status URI"),
            "Status URI",
          ),
    url: normalizeOptionalText(status.url),
    visibility: requireNonEmpty(
      status.visibility,
      "Status visibility",
    ).toLowerCase(),
    contentWarning: status.spoiler_text,
    content: status.content,
    publishedAt,
    author: normalizeMastodonAccount(
      status.account,
      sourceInstanceOrigin,
      webfingerDomain,
    ),
    mentions: Object.freeze(
      (status.mentions ?? []).map((mention) =>
        normalizeMastodonMention(
          mention,
          sourceInstanceOrigin,
          webfingerDomain,
        ),
      ),
    ),
  });
}

export function normalizeTargetStatusReadResult(
  status: MastodonStatusDto,
  sourceInstanceOrigin: string,
  webfingerDomain?: string,
): NormalizedMastodonStatus {
  return normalizeMastodonStatus(status, sourceInstanceOrigin, webfingerDomain);
}

export function normalizeMastodonAccountPage(
  page: MastodonAccountPageDto,
  sourceInstanceOrigin: string,
  webfingerDomain?: string,
): NormalizedMastodonAccountPage {
  return Object.freeze({
    accounts: Object.freeze(
      page.accounts.map((account) =>
        normalizeMastodonAccount(
          account,
          sourceInstanceOrigin,
          webfingerDomain,
        ),
      ),
    ),
    nextCursor: normalizePageCursor(page.nextCursor),
  });
}

export function normalizeMastodonReplyContext(input: {
  readonly descendants: readonly MastodonReplyDescendantDto[];
  readonly targetStatusId: string;
  readonly sourceInstanceOrigin: string;
  readonly webfingerDomain?: string;
  readonly asyncRefreshPending: boolean;
  readonly retryAfterSeconds?: number | null;
  readonly descendantLimit: number;
}): NormalizedMastodonReplyContext {
  const targetStatusId = requireNonEmpty(
    input.targetStatusId,
    "Target status id",
  );
  const accounts = input.descendants
    .filter(
      (descendant) =>
        descendant.inReplyToStatusId === targetStatusId &&
        (descendant.visibility === "public" ||
          descendant.visibility === "unlisted"),
    )
    .map((descendant) =>
      normalizeMastodonAccount(
        descendant.account,
        input.sourceInstanceOrigin,
        input.webfingerDomain,
      ),
    );
  return Object.freeze({
    accounts: Object.freeze(accounts),
    asyncRefresh: Object.freeze({
      pending: input.asyncRefreshPending,
      retryAfterSeconds:
        input.retryAfterSeconds === undefined ||
        input.retryAfterSeconds === null ||
        !Number.isSafeInteger(input.retryAfterSeconds) ||
        input.retryAfterSeconds < 0
          ? null
          : input.retryAfterSeconds,
    }),
    saturated: input.descendants.length >= input.descendantLimit,
  });
}

export function normalizeMastodonMentionNotification(
  notification: MastodonMentionNotificationDto,
  sourceInstanceOrigin: string,
  webfingerDomain?: string,
): NormalizedMastodonMentionNotification {
  return Object.freeze({
    notificationId: requireNonEmpty(notification.id, "Notification id"),
    notificationType: requireNonEmpty(
      notification.type,
      "Notification type",
    ).toLowerCase(),
    account: normalizeMastodonAccount(
      notification.account,
      sourceInstanceOrigin,
      webfingerDomain,
    ),
    status:
      notification.status === null || notification.status === undefined
        ? null
        : normalizeMastodonStatus(
            notification.status,
            sourceInstanceOrigin,
            webfingerDomain,
          ),
  });
}

function isSupportedVisibility(
  visibility: string,
): visibility is SupportedPublicGiveawayVisibility {
  return visibility === "public" || visibility === "unlisted";
}

export function classifyPublicGiveawayMention(
  notification: NormalizedMastodonMentionNotification,
  options: {
    readonly botAccountId: string;
  },
): PublicGiveawayMentionClassification {
  if (notification.notificationType !== "mention") {
    return {
      supported: false,
      code: MASTODON_MENTION_CLASSIFICATION_CODES.unsupportedNotificationType,
      notificationId: notification.notificationId,
    };
  }

  const targetStatus = notification.status;
  if (targetStatus === null) {
    return {
      supported: false,
      code: MASTODON_MENTION_CLASSIFICATION_CODES.missingTargetStatus,
      notificationId: notification.notificationId,
    };
  }

  if (!isSupportedVisibility(targetStatus.visibility)) {
    return {
      supported: false,
      code: MASTODON_MENTION_CLASSIFICATION_CODES.unsupportedVisibility,
      notificationId: notification.notificationId,
      targetVisibility: targetStatus.visibility,
    };
  }

  const botAccountId = requireNonEmpty(options.botAccountId, "Bot account id");
  if (
    !targetStatus.mentions.some(
      (mention) => mention.mastodonAccountId === botAccountId,
    )
  ) {
    return {
      supported: false,
      code: MASTODON_MENTION_CLASSIFICATION_CODES.botNotMentioned,
      notificationId: notification.notificationId,
    };
  }

  return {
    supported: true,
    notificationId: notification.notificationId,
    targetStatus: targetStatus as NormalizedMastodonStatus & {
      readonly visibility: SupportedPublicGiveawayVisibility;
    },
  };
}

function normalizedScopes(scopes: readonly string[]): readonly string[] {
  const uniqueScopes = new Set<string>();

  for (const scope of scopes) {
    const normalizedScope = scope.trim();
    if (normalizedScope.length > 0) {
      uniqueScopes.add(normalizedScope);
    }
  }

  return Object.freeze([...uniqueScopes]);
}

export function classifyMastodonOAuthAuthorization(
  input: MastodonOAuthAuthorizationInput,
): MastodonOAuthAuthorizationResult {
  if (
    input.authorizedAccount.mastodonAccountId !==
    requireNonEmpty(input.targetAuthorAccountId, "Target author account id")
  ) {
    return {
      ok: false,
      code: MASTODON_OAUTH_ERROR_CODES.authorMismatch,
      recoverable: false,
    };
  }

  const grantedScopes = normalizedScopes(input.grantedScopes);
  const requiredScopes = normalizedScopes(input.requiredScopes);
  const grantedScopeSet = new Set(grantedScopes);
  if (requiredScopes.some((scope) => !grantedScopeSet.has(scope))) {
    return {
      ok: false,
      code: MASTODON_OAUTH_ERROR_CODES.insufficientScope,
      recoverable: true,
    };
  }

  return {
    ok: true,
    authorizedAccount: input.authorizedAccount,
    accessToken: requireNonEmpty(input.accessToken, "OAuth access token"),
    grantedScopes,
  };
}

export function buildTargetStatusReadRequest(
  targetStatusId: string,
): MastodonTargetStatusReadRequest {
  return Object.freeze({
    targetStatusId: requireNonEmpty(targetStatusId, "Target status id"),
  });
}

export function buildFavoriteAccountsPageRequest(input: {
  readonly targetStatusId: string;
  readonly cursor?: string | null;
  readonly limit?: number;
}): MastodonFavoriteAccountsPageRequest {
  return Object.freeze({
    targetStatusId: requireNonEmpty(input.targetStatusId, "Target status id"),
    cursor: normalizePageCursor(input.cursor),
    limit: normalizePageLimit(input.limit),
  });
}

export function buildOrganizerBlocksPageRequest(
  input: { readonly cursor?: string | null; readonly limit?: number } = {},
): MastodonOrganizerBlocksPageRequest {
  return Object.freeze({
    cursor: normalizePageCursor(input.cursor),
    limit: normalizePageLimit(input.limit),
  });
}

export function buildPublicationIdempotencyKey(
  kind: MastodonPublicationKind,
  logicalId: string,
): string {
  return `lucky-mastodon:publication:v1:${kind}:${encodeURIComponent(
    requireNonEmpty(logicalId, "Publication logical id"),
  )}`;
}

function requireMessage(message: string): string {
  if (message.trim().length === 0) {
    throw new TypeError("Publication message must not be empty");
  }

  return message;
}

function requireSupportedVisibility(
  visibility: string,
): SupportedPublicGiveawayVisibility {
  if (!isSupportedVisibility(visibility)) {
    throw new TypeError("Target visibility must be public or unlisted");
  }

  return visibility;
}

export function buildCreationLinkPublicationRequest(
  input: CreationLinkPublicationInput,
): MastodonPublicationRequest {
  const targetStatusId = requireNonEmpty(
    input.targetStatusId,
    "Target status id",
  );
  const organizerAcct = requireNonEmpty(
    input.organizerAcct,
    "Organizer acct",
  ).replace(/^@+/, "");

  if (/\s/.test(organizerAcct)) {
    throw new TypeError("Organizer acct must not contain whitespace");
  }

  return Object.freeze({
    kind: "creation_link",
    status: `@${organizerAcct} ${requireMessage(input.message)}`,
    visibility: "direct",
    inReplyToStatusId: targetStatusId,
    idempotencyKey: buildPublicationIdempotencyKey(
      "creation_link",
      targetStatusId,
    ),
  });
}

export function buildEventPublicationRequest(
  input: EventPublicationInput,
): MastodonPublicationRequest {
  return Object.freeze({
    kind: "event_notification",
    status: requireMessage(input.message),
    visibility: requireSupportedVisibility(input.targetVisibility),
    inReplyToStatusId: requireNonEmpty(
      input.targetStatusId,
      "Target status id",
    ),
    idempotencyKey: buildPublicationIdempotencyKey(
      "event_notification",
      input.eventId,
    ),
  });
}

export function buildResultPublicationRequest(
  input: ResultPublicationInput,
): MastodonPublicationRequest {
  return Object.freeze({
    kind: "result_notification",
    status: requireMessage(input.message),
    visibility: requireSupportedVisibility(input.targetVisibility),
    inReplyToStatusId: requireNonEmpty(
      input.eventNotificationStatusId,
      "Event notification status id",
    ),
    idempotencyKey: buildPublicationIdempotencyKey(
      "result_notification",
      input.eventId,
    ),
  });
}

export function normalizeMastodonPublicationResult(
  status: MastodonPublishedStatusDto,
  request: MastodonPublicationRequest,
): MastodonPublicationResult {
  const visibility = requireNonEmpty(
    status.visibility,
    "Published status visibility",
  ).toLowerCase();

  if (visibility !== request.visibility) {
    throw new TypeError(
      "Published status visibility does not match the request",
    );
  }
  const acceptedAt = new Date(status.created_at);
  if (Number.isNaN(acceptedAt.getTime())) {
    throw new TypeError("Published status timestamp is invalid");
  }

  return Object.freeze({
    statusId: requireNonEmpty(status.id, "Published status id"),
    uri: normalizeOptionalText(status.uri),
    url: normalizeOptionalText(status.url),
    visibility: visibility as MastodonPublicationVisibility,
    idempotencyKey: requireNonEmpty(
      request.idempotencyKey,
      "Publication idempotency key",
    ),
    acceptedAt,
  });
}

function errorStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }

  const errorRecord = error as Record<string, unknown>;
  if (typeof errorRecord.status === "number") {
    return errorRecord.status;
  }

  if (typeof errorRecord.statusCode === "number") {
    return errorRecord.statusCode;
  }

  const response = errorRecord.response;
  if (typeof response === "object" && response !== null) {
    const responseStatus = (response as Record<string, unknown>).status;
    if (typeof responseStatus === "number") {
      return responseStatus;
    }
  }

  return undefined;
}

export function classifyMastodonError(error: unknown): MastodonErrorCode {
  const instanceOutcome =
    typeof error === "object" && error !== null && "instanceOutcome" in error
      ? (
          error as {
            readonly instanceOutcome?: {
              readonly code?: string;
            };
          }
        ).instanceOutcome
      : undefined;
  if (instanceOutcome?.code === "instance_authorization_invalid") {
    return MASTODON_ERROR_CODES.unauthorized;
  }
  if (instanceOutcome?.code === "instance_permission_denied") {
    return MASTODON_ERROR_CODES.forbidden;
  }
  if (instanceOutcome?.code === "instance_resource_missing") {
    return MASTODON_ERROR_CODES.notFound;
  }
  if (instanceOutcome?.code === "instance_timeout") {
    return MASTODON_ERROR_CODES.timeout;
  }
  if (instanceOutcome?.code === "instance_rate_limited") {
    return MASTODON_ERROR_CODES.rateLimited;
  }
  if (instanceOutcome?.code === "instance_server_unavailable") {
    return MASTODON_ERROR_CODES.serverError;
  }
  if (instanceOutcome?.code === "instance_response_invalid") {
    return MASTODON_ERROR_CODES.invalidResponse;
  }
  if (instanceOutcome?.code === "instance_connection_failed") {
    return MASTODON_ERROR_CODES.networkError;
  }

  if (
    typeof error === "object" &&
    error !== null &&
    (error as Record<string, unknown>).name === "AbortError"
  ) {
    return MASTODON_ERROR_CODES.timeout;
  }

  const status = errorStatus(error);
  if (status === 401) {
    return MASTODON_ERROR_CODES.unauthorized;
  }
  if (status === 403) {
    return MASTODON_ERROR_CODES.forbidden;
  }
  if (status === 404) {
    return MASTODON_ERROR_CODES.notFound;
  }
  if (status === 408) {
    return MASTODON_ERROR_CODES.timeout;
  }
  if (status === 429) {
    return MASTODON_ERROR_CODES.rateLimited;
  }
  if (status !== undefined && status >= 500 && status <= 599) {
    return MASTODON_ERROR_CODES.serverError;
  }
  if (status !== undefined && status >= 400 && status <= 499) {
    return MASTODON_ERROR_CODES.clientError;
  }
  if (error instanceof SyntaxError) {
    return MASTODON_ERROR_CODES.invalidResponse;
  }
  if (error instanceof TypeError) {
    return MASTODON_ERROR_CODES.networkError;
  }

  return MASTODON_ERROR_CODES.unknownError;
}
