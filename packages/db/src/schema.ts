import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const timestamps = {
  createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
    .defaultNow()
    .notNull(),
};

export const targetPostVisibility = pgEnum("target_post_visibility", [
  "public",
  "unlisted",
  "private",
  "direct",
]);
export const notificationProcessingState = pgEnum(
  "notification_processing_state",
  ["accepted", "ignored", "failed"],
);
export const giveawayState = pgEnum("giveaway_state", [
  "active",
  "freezing",
  "awaiting_randomness",
  "drawn",
  "result_published",
  "failed",
]);
export const snapshotState = pgEnum("snapshot_state", [
  "collecting",
  "complete",
  "failed",
]);
export const randomnessState = pgEnum("randomness_state", [
  "not_required",
  "locked",
  "available",
  "failed",
]);
export const resultOutcome = pgEnum("result_outcome", [
  "no_winner",
  "everyone_wins",
  "selected_winners",
]);
export const publicationKind = pgEnum("publication_kind", [
  "creation_link",
  "event_notification",
  "result_notification",
  "unsupported_feedback",
  "failure_feedback",
  "authorization_renewal",
]);
export const publicationState = pgEnum("publication_state", [
  "pending",
  "published",
  "retry_pending",
  "failed",
]);
export const taskState = pgEnum("task_state", [
  "pending",
  "claimed",
  "succeeded",
  "retry_pending",
  "failed",
]);
export const remoteRegistrationState = pgEnum("remote_registration_state", [
  "active",
  "invalid",
]);
export const instanceConnectionCredentialSource = pgEnum(
  "instance_connection_credential_source",
  ["configured", "dynamic"],
);
export const instanceConnectionStatus = pgEnum("instance_connection_status", [
  "active",
  "retired",
  "invalid",
]);
export const authorizationCredentialState = pgEnum(
  "authorization_credential_state",
  ["active", "cleanup_pending", "deleted"],
);

export const accounts = pgTable(
  "accounts",
  {
    accountId: uuid("account_id").defaultRandom().primaryKey(),
    instanceOrigin: text("instance_origin").notNull(),
    mastodonAccountId: text("mastodon_account_id").notNull(),
    canonicalActorUri: text("canonical_actor_uri"),
    fallbackIdentityKey: text("fallback_identity_key"),
    homeInstanceOrigin: text("home_instance_origin"),
    homeMastodonAccountId: text("home_mastodon_account_id"),
    acct: text("acct").notNull(),
    url: text("url"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    lastSeenAt: timestamp("last_seen_at", {
      mode: "date",
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("accounts_instance_external_id_unique").on(
      table.instanceOrigin,
      table.mastodonAccountId,
    ),
    uniqueIndex("accounts_canonical_actor_uri_unique")
      .on(table.canonicalActorUri)
      .where(sql`${table.canonicalActorUri} IS NOT NULL`),
    uniqueIndex("accounts_fallback_identity_key_unique")
      .on(table.fallbackIdentityKey)
      .where(sql`${table.fallbackIdentityKey} IS NOT NULL`),
    uniqueIndex("accounts_home_external_id_unique")
      .on(table.homeInstanceOrigin, table.homeMastodonAccountId)
      .where(
        sql`${table.homeInstanceOrigin} IS NOT NULL AND ${table.homeMastodonAccountId} IS NOT NULL`,
      ),
  ],
);

export const targetPosts = pgTable(
  "target_posts",
  {
    targetPostId: uuid("target_post_id").defaultRandom().primaryKey(),
    instanceOrigin: text("instance_origin").notNull(),
    mastodonStatusId: text("mastodon_status_id").notNull(),
    canonicalStatusUri: text("canonical_status_uri"),
    fallbackIdentityKey: text("fallback_identity_key"),
    homeInstanceOrigin: text("home_instance_origin"),
    homeMastodonStatusId: text("home_mastodon_status_id"),
    url: text("url").notNull(),
    visibility: targetPostVisibility("visibility").notNull(),
    authorAccountId: uuid("author_account_id")
      .notNull()
      .references(() => accounts.accountId),
    contentSnapshot: text("content_snapshot").notNull(),
    contentWarningSnapshot: text("content_warning_snapshot")
      .default("")
      .notNull(),
    publishedAt: timestamp("published_at", {
      mode: "date",
      withTimezone: true,
    }),
    observedAt: timestamp("observed_at", {
      mode: "date",
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("target_posts_instance_external_id_unique").on(
      table.instanceOrigin,
      table.mastodonStatusId,
    ),
    uniqueIndex("target_posts_canonical_status_uri_unique")
      .on(table.canonicalStatusUri)
      .where(sql`${table.canonicalStatusUri} IS NOT NULL`),
    uniqueIndex("target_posts_fallback_identity_key_unique")
      .on(table.fallbackIdentityKey)
      .where(sql`${table.fallbackIdentityKey} IS NOT NULL`),
    index("target_posts_author_idx").on(table.authorAccountId),
  ],
);

export const inboundNotifications = pgTable(
  "inbound_notifications",
  {
    inboundNotificationId: uuid("inbound_notification_id")
      .defaultRandom()
      .primaryKey(),
    notificationId: text("notification_id").notNull().unique(),
    notificationType: text("notification_type").notNull(),
    targetPostId: uuid("target_post_id").references(
      () => targetPosts.targetPostId,
    ),
    rawReceivedAt: timestamp("raw_received_at", {
      mode: "date",
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
    processingState: notificationProcessingState("processing_state").notNull(),
    reasonCode: text("reason_code"),
  },
  (table) => [index("inbound_notifications_target_idx").on(table.targetPostId)],
);

export const remoteOauthRegistrations = pgTable(
  "remote_oauth_registrations",
  {
    registrationId: uuid("registration_id").defaultRandom().primaryKey(),
    registrationKey: text("registration_key").notNull().unique(),
    instanceOrigin: text("instance_origin").notNull(),
    redirectUri: text("redirect_uri").notNull(),
    scopeSet: text("scope_set").array().notNull(),
    registrationVersion: text("registration_version").notNull(),
    clientId: text("client_id").notNull(),
    encryptedClientSecret: text("encrypted_client_secret").notNull(),
    status: remoteRegistrationState("status").default("active").notNull(),
    createdAt: timestamps.createdAt,
    lastValidatedAt: timestamp("last_validated_at", {
      mode: "date",
      withTimezone: true,
    }),
    invalidatedAt: timestamp("invalidated_at", {
      mode: "date",
      withTimezone: true,
    }),
    lastFailureCode: text("last_failure_code"),
  },
  (table) => [
    index("remote_oauth_registrations_origin_idx").on(table.instanceOrigin),
  ],
);

export const mastodonInstanceConnections = pgTable(
  "mastodon_instance_connections",
  {
    instanceConnectionId: uuid("instance_connection_id")
      .defaultRandom()
      .primaryKey(),
    instanceOrigin: text("instance_origin").notNull(),
    credentialSource:
      instanceConnectionCredentialSource("credential_source").notNull(),
    registrationKey: text("registration_key").notNull().unique(),
    redirectUri: text("redirect_uri").notNull(),
    scopeSet: text("scope_set").array().notNull(),
    registrationVersion: text("registration_version").notNull(),
    clientId: text("client_id"),
    encryptedClientSecret: text("encrypted_client_secret"),
    status: instanceConnectionStatus("status").default("active").notNull(),
    createdAt: timestamps.createdAt,
    lastValidatedAt: timestamp("last_validated_at", {
      mode: "date",
      withTimezone: true,
    }),
    invalidatedAt: timestamp("invalidated_at", {
      mode: "date",
      withTimezone: true,
    }),
    lastFailureCode: text("last_failure_code"),
  },
  (table) => [
    uniqueIndex("mastodon_instance_connections_active_origin_unique")
      .on(table.instanceOrigin)
      .where(sql`${table.status} = 'active'`),
    check(
      "mastodon_instance_connections_credentials_check",
      sql`(${table.credentialSource} = 'configured' AND ${table.clientId} IS NULL AND ${table.encryptedClientSecret} IS NULL) OR (${table.credentialSource} = 'dynamic' AND ${table.clientId} IS NOT NULL AND ${table.encryptedClientSecret} IS NOT NULL)`,
    ),
  ],
);

export const accountRepresentations = pgTable(
  "account_representations",
  {
    accountRepresentationId: uuid("account_representation_id")
      .defaultRandom()
      .primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.accountId, { onDelete: "cascade" }),
    instanceConnectionId: uuid("instance_connection_id")
      .notNull()
      .references(() => mastodonInstanceConnections.instanceConnectionId),
    mastodonAccountId: text("mastodon_account_id").notNull(),
    observedAt: timestamp("observed_at", {
      mode: "date",
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("account_representations_connection_external_id_unique").on(
      table.instanceConnectionId,
      table.mastodonAccountId,
    ),
    uniqueIndex("account_representations_account_connection_unique").on(
      table.accountId,
      table.instanceConnectionId,
    ),
    check(
      "account_representations_external_id_nonempty",
      sql`length(${table.mastodonAccountId}) > 0`,
    ),
  ],
);

export const targetPostRepresentations = pgTable(
  "target_post_representations",
  {
    targetPostRepresentationId: uuid("target_post_representation_id")
      .defaultRandom()
      .primaryKey(),
    targetPostId: uuid("target_post_id")
      .notNull()
      .references(() => targetPosts.targetPostId, { onDelete: "cascade" }),
    instanceConnectionId: uuid("instance_connection_id")
      .notNull()
      .references(() => mastodonInstanceConnections.instanceConnectionId),
    mastodonStatusId: text("mastodon_status_id").notNull(),
    observedAt: timestamp("observed_at", {
      mode: "date",
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("target_post_representations_connection_external_id_unique").on(
      table.instanceConnectionId,
      table.mastodonStatusId,
    ),
    uniqueIndex("target_post_representations_target_connection_unique").on(
      table.targetPostId,
      table.instanceConnectionId,
    ),
    check(
      "target_post_representations_external_id_nonempty",
      sql`length(${table.mastodonStatusId}) > 0`,
    ),
  ],
);

export const creationLinks = pgTable(
  "creation_links",
  {
    creationLinkId: uuid("creation_link_id").defaultRandom().primaryKey(),
    targetPostId: uuid("target_post_id")
      .notNull()
      .references(() => targetPosts.targetPostId)
      .unique(),
    organizerAccountId: uuid("organizer_account_id")
      .notNull()
      .references(() => accounts.accountId),
    instanceConnectionId: uuid("instance_connection_id")
      .notNull()
      .references(() => mastodonInstanceConnections.instanceConnectionId),
    oauthRegistrationId: uuid("oauth_registration_id").references(
      () => remoteOauthRegistrations.registrationId,
    ),
    tokenDigest: text("token_digest").notNull().unique(),
    encryptedToken: text("encrypted_token").notNull(),
    expiresAt: timestamp("expires_at", {
      mode: "date",
      withTimezone: true,
    }).notNull(),
    usedAt: timestamp("used_at", { mode: "date", withTimezone: true }),
    aiAssistanceAttemptCount: integer("ai_assistance_attempt_count")
      .default(0)
      .notNull(),
    deliveryPublicationId: uuid("delivery_publication_id"),
    createdAt: timestamps.createdAt,
  },
  (table) => [
    check(
      "creation_links_ai_assistance_attempt_count_check",
      sql`${table.aiAssistanceAttemptCount} >= 0`,
    ),
    index("creation_links_target_idx").on(table.targetPostId),
  ],
);

export const webSessions = pgTable(
  "web_sessions",
  {
    sessionId: uuid("session_id").defaultRandom().primaryKey(),
    sessionDigest: text("session_digest").notNull().unique(),
    organizerAccountId: uuid("organizer_account_id")
      .notNull()
      .references(() => accounts.accountId),
    createdAt: timestamps.createdAt,
    expiresAt: timestamp("expires_at", {
      mode: "date",
      withTimezone: true,
    }).notNull(),
    lastSeenAt: timestamp("last_seen_at", {
      mode: "date",
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("web_sessions_organizer_idx").on(table.organizerAccountId)],
);

export const publicGiveaways = pgTable(
  "public_giveaways",
  {
    eventId: uuid("event_id").defaultRandom().primaryKey(),
    publicId: text("public_id").notNull().unique(),
    targetPostId: uuid("target_post_id")
      .notNull()
      .references(() => targetPosts.targetPostId)
      .unique(),
    organizerAccountId: uuid("organizer_account_id")
      .notNull()
      .references(() => accounts.accountId),
    title: text("title"),
    deadlineAt: timestamp("deadline_at", {
      mode: "date",
      withTimezone: true,
    }).notNull(),
    displayTimezone: text("display_timezone").notNull(),
    winnerCount: integer("winner_count").notNull(),
    eligibilityRule: text("eligibility_rule")
      .default("favorite_only")
      .notNull(),
    state: giveawayState("state").default("active").notNull(),
    failureCode: text("failure_code"),
    latestEventPublicationId: uuid("latest_event_publication_id"),
    resultPublicationId: uuid("result_publication_id"),
    ...timestamps,
  },
  (table) => [
    check(
      "public_giveaways_winner_count_check",
      sql`${table.winnerCount} BETWEEN 1 AND 20`,
    ),
    check(
      "public_giveaways_eligibility_check",
      sql`${table.eligibilityRule} = 'favorite_only'`,
    ),
    check(
      "public_giveaways_failure_code_check",
      sql`(${table.state} = 'failed' AND ${table.failureCode} IS NOT NULL) OR (${table.state} <> 'failed' AND ${table.failureCode} IS NULL)`,
    ),
    index("public_giveaways_state_deadline_idx").on(
      table.state,
      table.deadlineAt,
    ),
  ],
);

export const eventAuthorizations = pgTable(
  "event_authorizations",
  {
    authorizationId: uuid("authorization_id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => publicGiveaways.eventId, { onDelete: "cascade" })
      .unique(),
    organizerAccountId: uuid("organizer_account_id")
      .notNull()
      .references(() => accounts.accountId),
    instanceConnectionId: uuid("instance_connection_id")
      .notNull()
      .references(() => mastodonInstanceConnections.instanceConnectionId),
    instanceOrigin: text("instance_origin"),
    oauthRegistrationId: uuid("oauth_registration_id").references(
      () => remoteOauthRegistrations.registrationId,
    ),
    scopeSet: text("scope_set").array().notNull(),
    encryptedCredential: text("encrypted_credential"),
    credentialState: authorizationCredentialState("credential_state")
      .default("active")
      .notNull(),
    createdAt: timestamps.createdAt,
    replacedAt: timestamp("replaced_at", {
      mode: "date",
      withTimezone: true,
    }),
    revokedAt: timestamp("revoked_at", { mode: "date", withTimezone: true }),
    revocationAttemptedAt: timestamp("revocation_attempted_at", {
      mode: "date",
      withTimezone: true,
    }),
    revocationOutcomeCode: text("revocation_outcome_code"),
    credentialDeletedAt: timestamp("credential_deleted_at", {
      mode: "date",
      withTimezone: true,
    }),
  },
  (table) => [
    index("event_authorizations_organizer_idx").on(table.organizerAccountId),
    check(
      "event_authorizations_credential_state_check",
      sql`(${table.credentialState} IN ('active', 'cleanup_pending') AND ${table.encryptedCredential} IS NOT NULL AND ${table.credentialDeletedAt} IS NULL) OR (${table.credentialState} = 'deleted' AND ${table.encryptedCredential} IS NULL AND ${table.revocationAttemptedAt} IS NOT NULL AND ${table.revocationOutcomeCode} IS NOT NULL AND ${table.credentialDeletedAt} IS NOT NULL)`,
    ),
  ],
);

export const authorizationRenewalLinks = pgTable(
  "authorization_renewal_links",
  {
    renewalLinkId: uuid("renewal_link_id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => publicGiveaways.eventId, { onDelete: "cascade" })
      .unique(),
    organizerAccountId: uuid("organizer_account_id")
      .notNull()
      .references(() => accounts.accountId),
    oauthRegistrationId: uuid("oauth_registration_id").references(
      () => remoteOauthRegistrations.registrationId,
    ),
    tokenDigest: text("token_digest").notNull().unique(),
    encryptedToken: text("encrypted_token").notNull(),
    expiresAt: timestamp("expires_at", {
      mode: "date",
      withTimezone: true,
    }).notNull(),
    usedAt: timestamp("used_at", { mode: "date", withTimezone: true }),
    deliveryPublicationId: uuid("delivery_publication_id"),
    createdAt: timestamps.createdAt,
  },
  (table) => [
    index("authorization_renewal_links_organizer_idx").on(
      table.organizerAccountId,
    ),
  ],
);

export const candidateSnapshots = pgTable("candidate_snapshots", {
  snapshotId: uuid("snapshot_id").defaultRandom().primaryKey(),
  eventId: uuid("event_id")
    .notNull()
    .references(() => publicGiveaways.eventId, { onDelete: "cascade" })
    .unique(),
  collectionCursor: text("collection_cursor"),
  collectionStartedAt: timestamp("collection_started_at", {
    mode: "date",
    withTimezone: true,
  })
    .defaultNow()
    .notNull(),
  collectionCompletedAt: timestamp("collection_completed_at", {
    mode: "date",
    withTimezone: true,
  }),
  candidateCount: integer("candidate_count"),
  snapshotDigest: text("snapshot_digest"),
  drawRuleVersion: text("draw_rule_version").notNull(),
  status: snapshotState("status").default("collecting").notNull(),
  failureCode: text("failure_code"),
});

export const candidateObservations = pgTable(
  "candidate_observations",
  {
    snapshotId: uuid("snapshot_id")
      .notNull()
      .references(() => candidateSnapshots.snapshotId, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.accountId),
    observedAt: timestamp("observed_at", {
      mode: "date",
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [primaryKey({ columns: [table.snapshotId, table.accountId] })],
);

export const candidateExclusions = pgTable(
  "candidate_exclusions",
  {
    snapshotId: uuid("snapshot_id")
      .notNull()
      .references(() => candidateSnapshots.snapshotId, { onDelete: "cascade" }),
    mastodonAccountId: text("mastodon_account_id").notNull(),
    canonicalActorUri: text("canonical_actor_uri"),
    observedAt: timestamp("observed_at", {
      mode: "date",
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.snapshotId, table.mastodonAccountId] }),
  ],
);

export const candidates = pgTable(
  "candidates",
  {
    snapshotId: uuid("snapshot_id")
      .notNull()
      .references(() => candidateSnapshots.snapshotId, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.accountId),
    canonicalPosition: integer("canonical_position").notNull(),
    canonicalMaterial: text("canonical_material").notNull(),
    displayAcct: text("display_acct").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.snapshotId, table.accountId] }),
    uniqueIndex("candidates_snapshot_position_unique").on(
      table.snapshotId,
      table.canonicalPosition,
    ),
  ],
);

export const randomnessRecords = pgTable("randomness_records", {
  randomnessId: uuid("randomness_id").defaultRandom().primaryKey(),
  eventId: uuid("event_id")
    .notNull()
    .references(() => publicGiveaways.eventId, { onDelete: "cascade" })
    .unique(),
  required: boolean("required").notNull(),
  provider: text("provider"),
  round: text("round"),
  value: text("value"),
  lockedAt: timestamp("locked_at", { mode: "date", withTimezone: true }),
  receivedAt: timestamp("received_at", { mode: "date", withTimezone: true }),
  status: randomnessState("status").notNull(),
});

export const winnerResults = pgTable("winner_results", {
  resultId: uuid("result_id").defaultRandom().primaryKey(),
  eventId: uuid("event_id")
    .notNull()
    .references(() => publicGiveaways.eventId, { onDelete: "cascade" })
    .unique(),
  snapshotId: uuid("snapshot_id")
    .notNull()
    .references(() => candidateSnapshots.snapshotId),
  randomnessId: uuid("randomness_id").references(
    () => randomnessRecords.randomnessId,
  ),
  outcome: resultOutcome("outcome").notNull(),
  winnerCount: integer("winner_count").notNull(),
  determinedAt: timestamp("determined_at", {
    mode: "date",
    withTimezone: true,
  })
    .defaultNow()
    .notNull(),
});

export const winners = pgTable(
  "winners",
  {
    resultId: uuid("result_id")
      .notNull()
      .references(() => winnerResults.resultId, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.accountId),
    winnerPosition: integer("winner_position").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.resultId, table.accountId] }),
    uniqueIndex("winners_result_position_unique").on(
      table.resultId,
      table.winnerPosition,
    ),
  ],
);

export const botPublications = pgTable(
  "bot_publications",
  {
    publicationId: uuid("publication_id").defaultRandom().primaryKey(),
    eventId: uuid("event_id").references(() => publicGiveaways.eventId, {
      onDelete: "cascade",
    }),
    kind: publicationKind("kind").notNull(),
    visibility: targetPostVisibility("visibility").notNull(),
    recipientAccountId: uuid("recipient_account_id").references(
      () => accounts.accountId,
    ),
    replyToStatusId: text("reply_to_status_id"),
    messageKey: text("message_key").notNull(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    mastodonStatusId: text("mastodon_status_id"),
    mastodonStatusUrl: text("mastodon_status_url"),
    state: publicationState("state").default("pending").notNull(),
    attemptCount: integer("attempt_count").default(0).notNull(),
    lastErrorCode: text("last_error_code"),
    ...timestamps,
  },
  (table) => [index("bot_publications_event_idx").on(table.eventId)],
);

export const durableTasks = pgTable(
  "durable_tasks",
  {
    taskId: uuid("task_id").defaultRandom().primaryKey(),
    taskType: text("task_type").notNull(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    runAt: timestamp("run_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    state: taskState("state").default("pending").notNull(),
    attemptCount: integer("attempt_count").default(0).notNull(),
    leaseOwner: text("lease_owner"),
    leaseExpiresAt: timestamp("lease_expires_at", {
      mode: "date",
      withTimezone: true,
    }),
    lastErrorCode: text("last_error_code"),
    ...timestamps,
  },
  (table) => [index("durable_tasks_claim_idx").on(table.state, table.runAt)],
);
