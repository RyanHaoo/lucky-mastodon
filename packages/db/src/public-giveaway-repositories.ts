import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import {
  enqueueJob,
  type JobTaskType,
  type LuckyMastodonJobPayload,
  type LuckyMastodonJobQueue,
} from "./job-queue.js";
import {
  CONFIRMATION_DRAFT_SCHEMA_VERSION,
  type ConfirmationDraftValues,
  type ConfirmationDraftValuesV2,
  type PersistedEligibilityRuleSet,
  parsePersistedEligibilityRuleSet,
  validateConfirmationDraftValues,
} from "./public-giveaway-security.js";
import * as schema from "./schema.js";

const MAX_AUTHORIZATION_CHECK_LEAD_TIME_MS = 2_147_483_647 * 1_000;

export type PublicGiveawayDatabase = NodePgDatabase<typeof schema>;
export type AccountRecord = typeof schema.accounts.$inferSelect;
export type TargetPostRecord = typeof schema.targetPosts.$inferSelect;
export type CreationLinkRecord = typeof schema.creationLinks.$inferSelect;
export type WebSessionRecord = typeof schema.webSessions.$inferSelect;
type StoredConfirmationDraftRecord =
  typeof schema.confirmationDrafts.$inferSelect;
export type ConfirmationDraftRecord = Omit<
  StoredConfirmationDraftRecord,
  "eligibilityRules"
> & {
  readonly eligibilityRules: readonly ("favorite" | "boost" | "reply")[];
  readonly eligibilityRule: string;
};

function projectConfirmationDraftRecord(
  draft: StoredConfirmationDraftRecord,
): ConfirmationDraftRecord {
  return {
    ...draft,
    eligibilityRules: draft.eligibilityRules as readonly (
      | "favorite"
      | "boost"
      | "reply"
    )[],
    eligibilityRule:
      draft.eligibilityRules.length === 1 &&
      draft.eligibilityRules[0] === "favorite"
        ? "favorite_only"
        : "",
  };
}
export type PublicGiveawayRecord = typeof schema.publicGiveaways.$inferSelect;
export type CandidateSnapshotRecord =
  typeof schema.candidateSnapshots.$inferSelect;
export type CandidateRecord = typeof schema.candidates.$inferSelect;
export type RandomnessRecord = typeof schema.randomnessRecords.$inferSelect;
export type WinnerResultRecord = typeof schema.winnerResults.$inferSelect;
export type WinnerRecord = typeof schema.winners.$inferSelect;
export type EventAuthorizationRecord =
  typeof schema.eventAuthorizations.$inferSelect;
export type MastodonInstanceConnectionRecord =
  typeof schema.mastodonInstanceConnections.$inferSelect;
export type AccountRepresentationRecord =
  typeof schema.accountRepresentations.$inferSelect;
export type TargetPostRepresentationRecord =
  typeof schema.targetPostRepresentations.$inferSelect;
export type AuthorizationRenewalLinkRecord =
  typeof schema.authorizationRenewalLinks.$inferSelect;
export type BotPublicationRecord = typeof schema.botPublications.$inferSelect;
export type DurableTaskRecord = typeof schema.durableTasks.$inferSelect;
export type InboundNotificationRecord =
  typeof schema.inboundNotifications.$inferSelect;
export type NotificationCheckpointRecord =
  typeof schema.notificationCheckpoints.$inferSelect;
export type InstanceOperationRecoveryRecord =
  typeof schema.instanceOperationRecoveries.$inferSelect;

export interface NotificationSnapshotAccount {
  readonly mastodonAccountId: string;
  readonly canonicalActorUri: string | null;
  readonly username: string;
  readonly acct: string;
  readonly displayName: string;
  readonly url: string | null;
  readonly instanceOrigin: string;
}

export interface NotificationSnapshotStatus {
  readonly mastodonStatusId: string;
  readonly uri: string | null;
  readonly url: string | null;
  readonly visibility: string;
  readonly contentWarning: string;
  readonly content: string;
  readonly publishedAt: Date;
  readonly author: NotificationSnapshotAccount;
  readonly mentions: readonly NotificationSnapshotMention[];
}

export interface NotificationSnapshotMention {
  readonly mastodonAccountId: string;
  readonly username: string;
  readonly acct: string;
  readonly url: string | null;
  readonly instanceOrigin: string;
}

export interface NotificationSnapshot {
  readonly notificationId: string;
  readonly notificationType: string;
  readonly account: NotificationSnapshotAccount;
  readonly status: NotificationSnapshotStatus | null;
}

export interface IngestNotificationInput {
  readonly botInstanceConnectionId: string;
  readonly notification: NotificationSnapshot;
  readonly receivedVia: "stream" | "catchup";
  readonly receivedAt?: Date;
}

export interface IngestNotificationResult {
  readonly receipt: InboundNotificationRecord;
  readonly created: boolean;
}

export interface AccountIdentity {
  readonly account: AccountRecord;
  readonly representation: AccountRepresentationRecord;
}

export interface TargetPostIdentity {
  readonly targetPost: TargetPostRecord;
  readonly representation: TargetPostRepresentationRecord;
}

export type IdentityConflictReason =
  | "canonical_representation_conflict"
  | "canonical_uri_rebinding"
  | "connection_representation_conflict"
  | "representation_rebinding"
  | "target_author_mismatch";

export type AccountIdentityUpsertResult =
  | ({ readonly kind: "resolved" } & AccountIdentity)
  | {
      readonly kind: "identity_conflict";
      readonly reason: IdentityConflictReason;
    };

export type TargetPostIdentityUpsertResult =
  | ({ readonly kind: "resolved" } & TargetPostIdentity)
  | {
      readonly kind: "identity_conflict";
      readonly reason: IdentityConflictReason;
    };

export interface UpsertAccountIdentityInput {
  readonly instanceConnectionId: string;
  readonly mastodonAccountId: string;
  readonly canonicalActorUri?: string | null;
  readonly acct: string;
  readonly url?: string | null;
  readonly observedAt?: Date;
}

export interface UpsertTargetPostIdentityInput {
  readonly instanceConnectionId: string;
  readonly mastodonStatusId: string;
  readonly canonicalStatusUri?: string | null;
  readonly url: string;
  readonly visibility: "public" | "unlisted" | "private" | "direct";
  readonly authorAccountId: string;
  readonly contentSnapshot: string;
  readonly contentWarningSnapshot?: string;
  readonly publishedAt?: Date | null;
  readonly observedAt?: Date;
}

export interface BindResolvedInstanceRepresentationsInput {
  readonly instanceConnectionId: string;
  readonly account: {
    readonly accountId: string;
    readonly mastodonAccountId: string;
    readonly canonicalActorUri?: string | null;
    readonly acct?: string;
    readonly url?: string | null;
  };
  readonly targetPost: {
    readonly targetPostId: string;
    readonly mastodonStatusId: string;
    readonly canonicalStatusUri?: string | null;
  };
  readonly observedAt?: Date;
}

export type BindResolvedInstanceRepresentationsResult =
  | {
      readonly kind: "resolved";
      readonly organizer: AccountIdentity;
      readonly target: TargetPostIdentity;
    }
  | {
      readonly kind: "identity_conflict";
      readonly reason: IdentityConflictReason;
    };

export type CreateEventWithAuthorizationResult =
  | { readonly kind: "created"; readonly event: PublicGiveawayRecord }
  | {
      readonly kind: "already_created";
      readonly event: PublicGiveawayRecord;
    };

export type ReserveAiAssistanceAttemptResult =
  | {
      readonly kind: "reserved";
      readonly creationLinkId: string;
      readonly targetPostId: string;
      readonly attemptNumber: number;
      readonly attemptsRemaining: number;
    }
  | { readonly kind: "limit_reached" }
  | { readonly kind: "invalid_link" };

export interface PublicGiveawayDatabaseConnection {
  database: PublicGiveawayDatabase;
  close(): Promise<void>;
}

export function openPublicGiveawayDatabase(
  connectionString: string,
): PublicGiveawayDatabaseConnection {
  const pool = new Pool({ connectionString });
  return {
    database: createPublicGiveawayDatabase(pool),
    close: () => pool.end(),
  };
}

export function createPublicGiveawayDatabase(
  client: Pool | PoolClient,
): PublicGiveawayDatabase {
  return drizzle(client, { schema });
}

export class PublicGiveawayRepository {
  constructor(
    private readonly database: PublicGiveawayDatabase,
    private readonly jobQueue?: LuckyMastodonJobQueue,
    private readonly ensureJobQueueReady: () => Promise<unknown> = () =>
      Promise.resolve(),
  ) {}

  private async enqueueInTransaction(
    transaction: PublicGiveawayDatabase,
    payload: LuckyMastodonJobPayload,
    startAfter?: Date,
  ): Promise<string> {
    if (!this.jobQueue) {
      throw new Error("JOB_QUEUE_NOT_CONFIGURED");
    }
    await this.ensureJobQueueReady();
    return enqueueJob(this.jobQueue, transaction, payload, { startAfter });
  }

  async createOrGetMastodonInstanceConnection(
    input: typeof schema.mastodonInstanceConnections.$inferInsert,
  ): Promise<MastodonInstanceConnectionRecord> {
    assertConnectionCredentialBoundary(input);
    return this.database.transaction(async (transaction) => {
      await takeIdentityLocks(transaction, [
        `mastodon-instance:${input.instanceOrigin}`,
      ]);

      const [byKey] = await transaction
        .select()
        .from(schema.mastodonInstanceConnections)
        .where(
          eq(
            schema.mastodonInstanceConnections.registrationKey,
            input.registrationKey,
          ),
        )
        .limit(1);
      if (byKey) {
        if (byKey.status !== "active") {
          throw new Error("Retired instance connection cannot be reactivated.");
        }
        return byKey;
      }

      const [active] = await transaction
        .select()
        .from(schema.mastodonInstanceConnections)
        .where(
          and(
            eq(
              schema.mastodonInstanceConnections.instanceOrigin,
              input.instanceOrigin,
            ),
            eq(schema.mastodonInstanceConnections.status, "active"),
          ),
        )
        .limit(1);
      if (active) {
        await transaction
          .update(schema.mastodonInstanceConnections)
          .set({ status: "retired" })
          .where(
            eq(
              schema.mastodonInstanceConnections.instanceConnectionId,
              active.instanceConnectionId,
            ),
          );
      }

      const [created] = await transaction
        .insert(schema.mastodonInstanceConnections)
        .values(input)
        .returning();
      if (!created) {
        throw new Error("Instance connection insert returned no row.");
      }
      return created;
    });
  }

  async reconcileConfiguredMastodonInstanceConnection(
    input: typeof schema.mastodonInstanceConnections.$inferInsert,
  ): Promise<MastodonInstanceConnectionRecord> {
    assertConnectionCredentialBoundary(input);
    if (input.credentialSource !== "configured") {
      throw new Error(
        "Configured connection reconciliation requires configured credentials.",
      );
    }
    return this.database.transaction(async (transaction) => {
      await takeIdentityLocks(transaction, [
        `mastodon-instance:${input.instanceOrigin}`,
      ]);

      const [active] = await transaction
        .select()
        .from(schema.mastodonInstanceConnections)
        .where(
          and(
            eq(
              schema.mastodonInstanceConnections.instanceOrigin,
              input.instanceOrigin,
            ),
            eq(schema.mastodonInstanceConnections.status, "active"),
          ),
        )
        .limit(1);
      if (!active) {
        const [created] = await transaction
          .insert(schema.mastodonInstanceConnections)
          .values(input)
          .returning();
        if (!created) {
          throw new Error(
            "Configured instance connection insert returned no row.",
          );
        }
        return created;
      }
      if (
        active.credentialSource !== "configured" ||
        active.clientId !== null ||
        active.encryptedClientSecret !== null
      ) {
        throw new Error(
          "Active instance connection cannot be reconciled as configured.",
        );
      }
      const [reconciled] = await transaction
        .update(schema.mastodonInstanceConnections)
        .set({
          registrationKey: input.registrationKey,
          redirectUri: input.redirectUri,
          scopeSet: input.scopeSet,
          registrationVersion: input.registrationVersion,
          lastValidatedAt: input.lastValidatedAt ?? null,
          invalidatedAt: null,
          lastFailureCode: null,
        })
        .where(
          eq(
            schema.mastodonInstanceConnections.instanceConnectionId,
            active.instanceConnectionId,
          ),
        )
        .returning();
      if (!reconciled) {
        throw new Error(
          "Configured instance connection reconciliation returned no row.",
        );
      }
      return reconciled;
    });
  }

  async findMastodonInstanceConnection(
    instanceConnectionId: string,
  ): Promise<MastodonInstanceConnectionRecord | null> {
    const [connection] = await this.database
      .select()
      .from(schema.mastodonInstanceConnections)
      .where(
        eq(
          schema.mastodonInstanceConnections.instanceConnectionId,
          instanceConnectionId,
        ),
      )
      .limit(1);
    return connection ?? null;
  }

  async findMastodonInstanceConnectionByKey(
    registrationKey: string,
  ): Promise<MastodonInstanceConnectionRecord | null> {
    const [connection] = await this.database
      .select()
      .from(schema.mastodonInstanceConnections)
      .where(
        eq(schema.mastodonInstanceConnections.registrationKey, registrationKey),
      )
      .limit(1);
    return connection ?? null;
  }

  async findActiveMastodonInstanceConnectionByOrigin(
    instanceOrigin: string,
  ): Promise<MastodonInstanceConnectionRecord | null> {
    const [connection] = await this.database
      .select()
      .from(schema.mastodonInstanceConnections)
      .where(
        and(
          eq(schema.mastodonInstanceConnections.instanceOrigin, instanceOrigin),
          eq(schema.mastodonInstanceConnections.status, "active"),
        ),
      )
      .limit(1);
    return connection ?? null;
  }

  async invalidateMastodonInstanceConnection(input: {
    readonly instanceConnectionId: string;
    readonly failureCode: string;
    readonly invalidatedAt: Date;
  }): Promise<void> {
    await this.database
      .update(schema.mastodonInstanceConnections)
      .set({
        status: "invalid",
        invalidatedAt: input.invalidatedAt,
        lastFailureCode: input.failureCode,
      })
      .where(
        eq(
          schema.mastodonInstanceConnections.instanceConnectionId,
          input.instanceConnectionId,
        ),
      );
  }

  async upsertAccountIdentity(
    input: UpsertAccountIdentityInput,
    existingTransaction?: PublicGiveawayDatabase,
  ): Promise<AccountIdentityUpsertResult> {
    if (input.mastodonAccountId.length === 0) {
      throw new Error("Mastodon account ID must not be empty.");
    }
    const observedAt = input.observedAt ?? new Date();
    const operation = async (
      transaction: PublicGiveawayDatabase,
    ): Promise<AccountIdentityUpsertResult> => {
      const [connection] = await transaction
        .select()
        .from(schema.mastodonInstanceConnections)
        .where(
          eq(
            schema.mastodonInstanceConnections.instanceConnectionId,
            input.instanceConnectionId,
          ),
        )
        .limit(1);
      if (!connection) {
        throw new Error("Mastodon instance connection does not exist.");
      }

      await takeIdentityLocks(transaction, [
        `account-representation:${input.instanceConnectionId}:${input.mastodonAccountId}`,
        ...(input.canonicalActorUri
          ? [`account-canonical:${input.canonicalActorUri}`]
          : []),
      ]);

      const [canonicalAccount] = input.canonicalActorUri
        ? await transaction
            .select()
            .from(schema.accounts)
            .where(
              eq(schema.accounts.canonicalActorUri, input.canonicalActorUri),
            )
            .limit(1)
        : [undefined];
      const [representation] = await transaction
        .select()
        .from(schema.accountRepresentations)
        .where(
          and(
            eq(
              schema.accountRepresentations.instanceConnectionId,
              input.instanceConnectionId,
            ),
            eq(
              schema.accountRepresentations.mastodonAccountId,
              input.mastodonAccountId,
            ),
          ),
        )
        .limit(1);
      const [representedAccount] = representation
        ? await transaction
            .select()
            .from(schema.accounts)
            .where(eq(schema.accounts.accountId, representation.accountId))
            .limit(1)
        : [undefined];

      if (
        canonicalAccount &&
        representedAccount &&
        canonicalAccount.accountId !== representedAccount.accountId
      ) {
        return {
          kind: "identity_conflict",
          reason: "canonical_representation_conflict",
        };
      }

      let account = canonicalAccount ?? representedAccount;
      if (!account) {
        const fallbackIdentityKey = `mastodon-account:${connection.instanceOrigin}:${input.mastodonAccountId}`;
        const [created] = await transaction
          .insert(schema.accounts)
          .values({
            canonicalActorUri: input.canonicalActorUri ?? null,
            fallbackIdentityKey,
            acct: input.acct,
            url: input.url ?? null,
            lastSeenAt: observedAt,
            createdAt: observedAt,
          })
          .returning();
        if (!created) {
          throw new Error("Global account insert returned no row.");
        }
        account = created;
      } else {
        if (
          input.canonicalActorUri &&
          account.canonicalActorUri &&
          account.canonicalActorUri !== input.canonicalActorUri
        ) {
          return {
            kind: "identity_conflict",
            reason: "canonical_uri_rebinding",
          };
        }
        const [otherRepresentation] = await transaction
          .select()
          .from(schema.accountRepresentations)
          .where(
            and(
              eq(schema.accountRepresentations.accountId, account.accountId),
              eq(
                schema.accountRepresentations.instanceConnectionId,
                input.instanceConnectionId,
              ),
            ),
          )
          .limit(1);
        if (
          otherRepresentation &&
          otherRepresentation.mastodonAccountId !== input.mastodonAccountId
        ) {
          return {
            kind: "identity_conflict",
            reason: "connection_representation_conflict",
          };
        }
        const [updated] = await transaction
          .update(schema.accounts)
          .set({
            canonicalActorUri: sql`COALESCE(${schema.accounts.canonicalActorUri}, ${input.canonicalActorUri ?? null})`,
            acct: input.acct,
            url: input.url ?? null,
            lastSeenAt: observedAt,
          })
          .where(eq(schema.accounts.accountId, account.accountId))
          .returning();
        if (!updated) {
          throw new Error("Global account update returned no row.");
        }
        account = updated;
      }

      const [insertedRepresentation] = await transaction
        .insert(schema.accountRepresentations)
        .values({
          accountId: account.accountId,
          instanceConnectionId: input.instanceConnectionId,
          mastodonAccountId: input.mastodonAccountId,
          observedAt,
        })
        .onConflictDoNothing()
        .returning();
      const [resolvedRepresentation] = insertedRepresentation
        ? [insertedRepresentation]
        : await transaction
            .select()
            .from(schema.accountRepresentations)
            .where(
              and(
                eq(
                  schema.accountRepresentations.instanceConnectionId,
                  input.instanceConnectionId,
                ),
                eq(
                  schema.accountRepresentations.mastodonAccountId,
                  input.mastodonAccountId,
                ),
              ),
            )
            .limit(1);
      if (!resolvedRepresentation) {
        return {
          kind: "identity_conflict",
          reason: "connection_representation_conflict",
        };
      }
      if (resolvedRepresentation.accountId !== account.accountId) {
        return {
          kind: "identity_conflict",
          reason: "representation_rebinding",
        };
      }
      if (!insertedRepresentation) {
        await transaction
          .update(schema.accountRepresentations)
          .set({ observedAt })
          .where(
            eq(
              schema.accountRepresentations.accountRepresentationId,
              resolvedRepresentation.accountRepresentationId,
            ),
          );
      }
      return {
        kind: "resolved",
        account,
        representation: { ...resolvedRepresentation, observedAt },
      };
    };
    return existingTransaction
      ? operation(existingTransaction)
      : this.database.transaction(operation);
  }

  async upsertTargetPostIdentity(
    input: UpsertTargetPostIdentityInput,
    existingTransaction?: PublicGiveawayDatabase,
  ): Promise<TargetPostIdentityUpsertResult> {
    if (input.mastodonStatusId.length === 0) {
      throw new Error("Mastodon status ID must not be empty.");
    }
    const observedAt = input.observedAt ?? new Date();
    const operation = async (
      transaction: PublicGiveawayDatabase,
    ): Promise<TargetPostIdentityUpsertResult> => {
      const [connection] = await transaction
        .select()
        .from(schema.mastodonInstanceConnections)
        .where(
          eq(
            schema.mastodonInstanceConnections.instanceConnectionId,
            input.instanceConnectionId,
          ),
        )
        .limit(1);
      if (!connection) {
        throw new Error("Mastodon instance connection does not exist.");
      }

      await takeIdentityLocks(transaction, [
        `target-representation:${input.instanceConnectionId}:${input.mastodonStatusId}`,
        ...(input.canonicalStatusUri
          ? [`target-canonical:${input.canonicalStatusUri}`]
          : []),
      ]);

      const [canonicalTarget] = input.canonicalStatusUri
        ? await transaction
            .select()
            .from(schema.targetPosts)
            .where(
              eq(
                schema.targetPosts.canonicalStatusUri,
                input.canonicalStatusUri,
              ),
            )
            .limit(1)
        : [undefined];
      const [representation] = await transaction
        .select()
        .from(schema.targetPostRepresentations)
        .where(
          and(
            eq(
              schema.targetPostRepresentations.instanceConnectionId,
              input.instanceConnectionId,
            ),
            eq(
              schema.targetPostRepresentations.mastodonStatusId,
              input.mastodonStatusId,
            ),
          ),
        )
        .limit(1);
      const [representedTarget] = representation
        ? await transaction
            .select()
            .from(schema.targetPosts)
            .where(
              eq(schema.targetPosts.targetPostId, representation.targetPostId),
            )
            .limit(1)
        : [undefined];

      if (
        canonicalTarget &&
        representedTarget &&
        canonicalTarget.targetPostId !== representedTarget.targetPostId
      ) {
        return {
          kind: "identity_conflict",
          reason: "canonical_representation_conflict",
        };
      }

      let targetPost = canonicalTarget ?? representedTarget;
      if (targetPost && targetPost.authorAccountId !== input.authorAccountId) {
        return { kind: "identity_conflict", reason: "target_author_mismatch" };
      }
      if (!targetPost) {
        const fallbackIdentityKey = `mastodon-status:${connection.instanceOrigin}:${input.mastodonStatusId}`;
        const [created] = await transaction
          .insert(schema.targetPosts)
          .values({
            canonicalStatusUri: input.canonicalStatusUri ?? null,
            fallbackIdentityKey,
            url: input.url,
            visibility: input.visibility,
            authorAccountId: input.authorAccountId,
            contentSnapshot: input.contentSnapshot,
            contentWarningSnapshot: input.contentWarningSnapshot ?? "",
            publishedAt: input.publishedAt ?? null,
            observedAt,
            createdAt: observedAt,
          })
          .returning();
        if (!created) {
          throw new Error("Global target post insert returned no row.");
        }
        targetPost = created;
      } else {
        if (
          input.canonicalStatusUri &&
          targetPost.canonicalStatusUri &&
          targetPost.canonicalStatusUri !== input.canonicalStatusUri
        ) {
          return {
            kind: "identity_conflict",
            reason: "canonical_uri_rebinding",
          };
        }
        const [otherRepresentation] = await transaction
          .select()
          .from(schema.targetPostRepresentations)
          .where(
            and(
              eq(
                schema.targetPostRepresentations.targetPostId,
                targetPost.targetPostId,
              ),
              eq(
                schema.targetPostRepresentations.instanceConnectionId,
                input.instanceConnectionId,
              ),
            ),
          )
          .limit(1);
        if (
          otherRepresentation &&
          otherRepresentation.mastodonStatusId !== input.mastodonStatusId
        ) {
          return {
            kind: "identity_conflict",
            reason: "connection_representation_conflict",
          };
        }
        const [updated] = await transaction
          .update(schema.targetPosts)
          .set({
            canonicalStatusUri: sql`COALESCE(${schema.targetPosts.canonicalStatusUri}, ${input.canonicalStatusUri ?? null})`,
            observedAt,
          })
          .where(eq(schema.targetPosts.targetPostId, targetPost.targetPostId))
          .returning();
        if (!updated) {
          throw new Error("Global target post update returned no row.");
        }
        targetPost = updated;
      }

      const [insertedRepresentation] = await transaction
        .insert(schema.targetPostRepresentations)
        .values({
          targetPostId: targetPost.targetPostId,
          instanceConnectionId: input.instanceConnectionId,
          mastodonStatusId: input.mastodonStatusId,
          observedAt,
        })
        .onConflictDoNothing()
        .returning();
      const [resolvedRepresentation] = insertedRepresentation
        ? [insertedRepresentation]
        : await transaction
            .select()
            .from(schema.targetPostRepresentations)
            .where(
              and(
                eq(
                  schema.targetPostRepresentations.instanceConnectionId,
                  input.instanceConnectionId,
                ),
                eq(
                  schema.targetPostRepresentations.mastodonStatusId,
                  input.mastodonStatusId,
                ),
              ),
            )
            .limit(1);
      if (!resolvedRepresentation) {
        return {
          kind: "identity_conflict",
          reason: "connection_representation_conflict",
        };
      }
      if (resolvedRepresentation.targetPostId !== targetPost.targetPostId) {
        return {
          kind: "identity_conflict",
          reason: "representation_rebinding",
        };
      }
      if (!insertedRepresentation) {
        await transaction
          .update(schema.targetPostRepresentations)
          .set({ observedAt })
          .where(
            eq(
              schema.targetPostRepresentations.targetPostRepresentationId,
              resolvedRepresentation.targetPostRepresentationId,
            ),
          );
      }
      return {
        kind: "resolved",
        targetPost,
        representation: { ...resolvedRepresentation, observedAt },
      };
    };
    return existingTransaction
      ? operation(existingTransaction)
      : this.database.transaction(operation);
  }

  async bindResolvedInstanceRepresentations(
    input: BindResolvedInstanceRepresentationsInput,
  ): Promise<BindResolvedInstanceRepresentationsResult> {
    if (
      input.account.mastodonAccountId.length === 0 ||
      input.targetPost.mastodonStatusId.length === 0
    ) {
      throw new Error("Mastodon representation IDs must not be empty.");
    }
    const observedAt = input.observedAt ?? new Date();
    return this.database.transaction(async (transaction) => {
      await takeIdentityLocks(transaction, [
        `account:${input.account.accountId}`,
        `target:${input.targetPost.targetPostId}`,
        `account-representation:${input.instanceConnectionId}:${input.account.mastodonAccountId}`,
        `target-representation:${input.instanceConnectionId}:${input.targetPost.mastodonStatusId}`,
        ...(input.account.canonicalActorUri
          ? [`account-canonical:${input.account.canonicalActorUri}`]
          : []),
        ...(input.targetPost.canonicalStatusUri
          ? [`target-canonical:${input.targetPost.canonicalStatusUri}`]
          : []),
      ]);

      const [[connection], [organizer], [targetPost]] = await Promise.all([
        transaction
          .select()
          .from(schema.mastodonInstanceConnections)
          .where(
            eq(
              schema.mastodonInstanceConnections.instanceConnectionId,
              input.instanceConnectionId,
            ),
          )
          .limit(1),
        transaction
          .select()
          .from(schema.accounts)
          .where(eq(schema.accounts.accountId, input.account.accountId))
          .limit(1),
        transaction
          .select()
          .from(schema.targetPosts)
          .where(
            eq(schema.targetPosts.targetPostId, input.targetPost.targetPostId),
          )
          .limit(1),
      ]);
      if (!connection || !organizer || !targetPost) {
        throw new Error("Creation source binding does not exist.");
      }
      if (targetPost.authorAccountId !== organizer.accountId) {
        return { kind: "identity_conflict", reason: "target_author_mismatch" };
      }
      if (
        input.account.canonicalActorUri &&
        organizer.canonicalActorUri &&
        organizer.canonicalActorUri !== input.account.canonicalActorUri
      ) {
        return { kind: "identity_conflict", reason: "canonical_uri_rebinding" };
      }
      if (
        input.targetPost.canonicalStatusUri &&
        targetPost.canonicalStatusUri &&
        targetPost.canonicalStatusUri !== input.targetPost.canonicalStatusUri
      ) {
        return { kind: "identity_conflict", reason: "canonical_uri_rebinding" };
      }

      const [canonicalOrganizer] = input.account.canonicalActorUri
        ? await transaction
            .select({ accountId: schema.accounts.accountId })
            .from(schema.accounts)
            .where(
              eq(
                schema.accounts.canonicalActorUri,
                input.account.canonicalActorUri,
              ),
            )
            .limit(1)
        : [undefined];
      if (
        canonicalOrganizer &&
        canonicalOrganizer.accountId !== organizer.accountId
      ) {
        return {
          kind: "identity_conflict",
          reason: "canonical_representation_conflict",
        };
      }
      const [canonicalTarget] = input.targetPost.canonicalStatusUri
        ? await transaction
            .select({ targetPostId: schema.targetPosts.targetPostId })
            .from(schema.targetPosts)
            .where(
              eq(
                schema.targetPosts.canonicalStatusUri,
                input.targetPost.canonicalStatusUri,
              ),
            )
            .limit(1)
        : [undefined];
      if (
        canonicalTarget &&
        canonicalTarget.targetPostId !== targetPost.targetPostId
      ) {
        return {
          kind: "identity_conflict",
          reason: "canonical_representation_conflict",
        };
      }

      const [[accountRepresentation], [targetRepresentation]] =
        await Promise.all([
          transaction
            .select()
            .from(schema.accountRepresentations)
            .where(
              and(
                eq(
                  schema.accountRepresentations.instanceConnectionId,
                  input.instanceConnectionId,
                ),
                eq(
                  schema.accountRepresentations.mastodonAccountId,
                  input.account.mastodonAccountId,
                ),
              ),
            )
            .limit(1),
          transaction
            .select()
            .from(schema.targetPostRepresentations)
            .where(
              and(
                eq(
                  schema.targetPostRepresentations.instanceConnectionId,
                  input.instanceConnectionId,
                ),
                eq(
                  schema.targetPostRepresentations.mastodonStatusId,
                  input.targetPost.mastodonStatusId,
                ),
              ),
            )
            .limit(1),
        ]);
      if (
        accountRepresentation &&
        accountRepresentation.accountId !== organizer.accountId
      ) {
        return {
          kind: "identity_conflict",
          reason: "representation_rebinding",
        };
      }
      if (
        targetRepresentation &&
        targetRepresentation.targetPostId !== targetPost.targetPostId
      ) {
        return {
          kind: "identity_conflict",
          reason: "representation_rebinding",
        };
      }

      const [[otherAccountRepresentation], [otherTargetRepresentation]] =
        await Promise.all([
          transaction
            .select()
            .from(schema.accountRepresentations)
            .where(
              and(
                eq(
                  schema.accountRepresentations.accountId,
                  organizer.accountId,
                ),
                eq(
                  schema.accountRepresentations.instanceConnectionId,
                  input.instanceConnectionId,
                ),
              ),
            )
            .limit(1),
          transaction
            .select()
            .from(schema.targetPostRepresentations)
            .where(
              and(
                eq(
                  schema.targetPostRepresentations.targetPostId,
                  targetPost.targetPostId,
                ),
                eq(
                  schema.targetPostRepresentations.instanceConnectionId,
                  input.instanceConnectionId,
                ),
              ),
            )
            .limit(1),
        ]);
      if (
        otherAccountRepresentation &&
        otherAccountRepresentation.mastodonAccountId !==
          input.account.mastodonAccountId
      ) {
        return {
          kind: "identity_conflict",
          reason: "connection_representation_conflict",
        };
      }
      if (
        otherTargetRepresentation &&
        otherTargetRepresentation.mastodonStatusId !==
          input.targetPost.mastodonStatusId
      ) {
        return {
          kind: "identity_conflict",
          reason: "connection_representation_conflict",
        };
      }

      const [[updatedOrganizer], [updatedTarget]] = await Promise.all([
        transaction
          .update(schema.accounts)
          .set({
            canonicalActorUri: sql`COALESCE(${schema.accounts.canonicalActorUri}, ${input.account.canonicalActorUri ?? null})`,
            acct: input.account.acct ?? organizer.acct,
            url:
              input.account.url === undefined
                ? organizer.url
                : input.account.url,
            lastSeenAt: observedAt,
          })
          .where(eq(schema.accounts.accountId, organizer.accountId))
          .returning(),
        transaction
          .update(schema.targetPosts)
          .set({
            canonicalStatusUri: sql`COALESCE(${schema.targetPosts.canonicalStatusUri}, ${input.targetPost.canonicalStatusUri ?? null})`,
            observedAt,
          })
          .where(eq(schema.targetPosts.targetPostId, targetPost.targetPostId))
          .returning(),
      ]);
      if (!updatedOrganizer || !updatedTarget) {
        throw new Error("Creation source enrichment returned no row.");
      }

      const [resolvedAccountRepresentation] = accountRepresentation
        ? [accountRepresentation]
        : await transaction
            .insert(schema.accountRepresentations)
            .values({
              accountId: organizer.accountId,
              instanceConnectionId: input.instanceConnectionId,
              mastodonAccountId: input.account.mastodonAccountId,
              observedAt,
            })
            .returning();
      const [resolvedTargetRepresentation] = targetRepresentation
        ? [targetRepresentation]
        : await transaction
            .insert(schema.targetPostRepresentations)
            .values({
              targetPostId: targetPost.targetPostId,
              instanceConnectionId: input.instanceConnectionId,
              mastodonStatusId: input.targetPost.mastodonStatusId,
              observedAt,
            })
            .returning();
      if (!resolvedAccountRepresentation || !resolvedTargetRepresentation) {
        throw new Error(
          "Creation source representation insert returned no row.",
        );
      }
      if (accountRepresentation) {
        await transaction
          .update(schema.accountRepresentations)
          .set({ observedAt })
          .where(
            eq(
              schema.accountRepresentations.accountRepresentationId,
              accountRepresentation.accountRepresentationId,
            ),
          );
      }
      if (targetRepresentation) {
        await transaction
          .update(schema.targetPostRepresentations)
          .set({ observedAt })
          .where(
            eq(
              schema.targetPostRepresentations.targetPostRepresentationId,
              targetRepresentation.targetPostRepresentationId,
            ),
          );
      }

      return {
        kind: "resolved",
        organizer: {
          account: updatedOrganizer,
          representation: {
            ...resolvedAccountRepresentation,
            observedAt,
          },
        },
        target: {
          targetPost: updatedTarget,
          representation: {
            ...resolvedTargetRepresentation,
            observedAt,
          },
        },
      };
    });
  }

  async findAccountRepresentation(input: {
    readonly instanceConnectionId: string;
    readonly mastodonAccountId: string;
  }): Promise<AccountIdentity | null> {
    const [row] = await this.database
      .select({
        account: schema.accounts,
        representation: schema.accountRepresentations,
      })
      .from(schema.accountRepresentations)
      .innerJoin(
        schema.accounts,
        eq(schema.accountRepresentations.accountId, schema.accounts.accountId),
      )
      .where(
        and(
          eq(
            schema.accountRepresentations.instanceConnectionId,
            input.instanceConnectionId,
          ),
          eq(
            schema.accountRepresentations.mastodonAccountId,
            input.mastodonAccountId,
          ),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async findAccountRepresentationForConnection(input: {
    readonly accountId: string;
    readonly instanceConnectionId: string;
  }): Promise<AccountIdentity | null> {
    const [row] = await this.database
      .select({
        account: schema.accounts,
        representation: schema.accountRepresentations,
      })
      .from(schema.accountRepresentations)
      .innerJoin(
        schema.accounts,
        eq(schema.accountRepresentations.accountId, schema.accounts.accountId),
      )
      .where(
        and(
          eq(schema.accountRepresentations.accountId, input.accountId),
          eq(
            schema.accountRepresentations.instanceConnectionId,
            input.instanceConnectionId,
          ),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async findTargetPostRepresentation(input: {
    readonly instanceConnectionId: string;
    readonly mastodonStatusId: string;
  }): Promise<TargetPostIdentity | null> {
    const [row] = await this.database
      .select({
        targetPost: schema.targetPosts,
        representation: schema.targetPostRepresentations,
      })
      .from(schema.targetPostRepresentations)
      .innerJoin(
        schema.targetPosts,
        eq(
          schema.targetPostRepresentations.targetPostId,
          schema.targetPosts.targetPostId,
        ),
      )
      .where(
        and(
          eq(
            schema.targetPostRepresentations.instanceConnectionId,
            input.instanceConnectionId,
          ),
          eq(
            schema.targetPostRepresentations.mastodonStatusId,
            input.mastodonStatusId,
          ),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async findTargetPostRepresentationForConnection(input: {
    readonly targetPostId: string;
    readonly instanceConnectionId: string;
  }): Promise<TargetPostIdentity | null> {
    const [row] = await this.database
      .select({
        targetPost: schema.targetPosts,
        representation: schema.targetPostRepresentations,
      })
      .from(schema.targetPostRepresentations)
      .innerJoin(
        schema.targetPosts,
        eq(
          schema.targetPostRepresentations.targetPostId,
          schema.targetPosts.targetPostId,
        ),
      )
      .where(
        and(
          eq(schema.targetPostRepresentations.targetPostId, input.targetPostId),
          eq(
            schema.targetPostRepresentations.instanceConnectionId,
            input.instanceConnectionId,
          ),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async findAccount(accountId: string): Promise<AccountRecord | null> {
    const [account] = await this.database
      .select()
      .from(schema.accounts)
      .where(eq(schema.accounts.accountId, accountId))
      .limit(1);
    return account ?? null;
  }

  async findTargetPost(targetPostId: string): Promise<TargetPostRecord | null> {
    const [targetPost] = await this.database
      .select()
      .from(schema.targetPosts)
      .where(eq(schema.targetPosts.targetPostId, targetPostId))
      .limit(1);
    return targetPost ?? null;
  }

  async recordInboundNotification(
    input: typeof schema.inboundNotifications.$inferInsert,
  ): Promise<typeof schema.inboundNotifications.$inferSelect> {
    const [created] = await this.database
      .insert(schema.inboundNotifications)
      .values(input)
      .onConflictDoNothing({
        target: schema.inboundNotifications.notificationId,
      })
      .returning();

    if (created) {
      return created;
    }

    const [existing] = await this.database
      .select()
      .from(schema.inboundNotifications)
      .where(
        eq(schema.inboundNotifications.notificationId, input.notificationId),
      )
      .limit(1);

    if (!existing) {
      throw new Error("Notification conflict returned no existing row.");
    }

    return existing;
  }

  async findNotificationCheckpoint(
    botInstanceConnectionId: string,
  ): Promise<NotificationCheckpointRecord | null> {
    const [checkpoint] = await this.database
      .select()
      .from(schema.notificationCheckpoints)
      .where(
        eq(
          schema.notificationCheckpoints.botInstanceConnectionId,
          botInstanceConnectionId,
        ),
      )
      .limit(1);
    return checkpoint ?? null;
  }

  async findNewestStoredInboundNotificationId(
    botInstanceConnectionId: string,
  ): Promise<string | null> {
    const [stored] = await this.database
      .select({ notificationId: schema.inboundNotifications.notificationId })
      .from(schema.inboundNotifications)
      .where(
        or(
          eq(
            schema.inboundNotifications.botInstanceConnectionId,
            botInstanceConnectionId,
          ),
          isNull(schema.inboundNotifications.botInstanceConnectionId),
        ),
      )
      .orderBy(desc(schema.inboundNotifications.rawReceivedAt))
      .limit(1);
    return stored?.notificationId ?? null;
  }

  async initializeNotificationCheckpoint(input: {
    botInstanceConnectionId: string;
    apiBaselineNotificationId: string | null;
    now?: Date;
  }): Promise<NotificationCheckpointRecord> {
    const now = input.now ?? new Date();
    return this.database.transaction(async (transaction) => {
      await takeIdentityLocks(transaction, [
        `notification-checkpoint:${input.botInstanceConnectionId}`,
      ]);
      const [existing] = await transaction
        .select()
        .from(schema.notificationCheckpoints)
        .where(
          eq(
            schema.notificationCheckpoints.botInstanceConnectionId,
            input.botInstanceConnectionId,
          ),
        )
        .limit(1);
      if (existing) {
        return existing;
      }

      const [stored] = await transaction
        .select({ notificationId: schema.inboundNotifications.notificationId })
        .from(schema.inboundNotifications)
        .where(
          or(
            eq(
              schema.inboundNotifications.botInstanceConnectionId,
              input.botInstanceConnectionId,
            ),
            isNull(schema.inboundNotifications.botInstanceConnectionId),
          ),
        )
        .orderBy(desc(schema.inboundNotifications.rawReceivedAt))
        .limit(1);
      const [created] = await transaction
        .insert(schema.notificationCheckpoints)
        .values({
          botInstanceConnectionId: input.botInstanceConnectionId,
          lastCommittedNotificationId:
            stored?.notificationId ?? input.apiBaselineNotificationId,
          initializedAt: now,
          updatedAt: now,
        })
        .returning();
      if (!created) {
        throw new Error("Notification checkpoint insert returned no row.");
      }
      return created;
    });
  }

  async markNotificationCatchupStarted(input: {
    botInstanceConnectionId: string;
    now?: Date;
  }): Promise<void> {
    const now = input.now ?? new Date();
    await this.database
      .update(schema.notificationCheckpoints)
      .set({ lastCatchupStartedAt: now, updatedAt: now })
      .where(
        eq(
          schema.notificationCheckpoints.botInstanceConnectionId,
          input.botInstanceConnectionId,
        ),
      );
  }

  async markNotificationCatchupCompleted(input: {
    botInstanceConnectionId: string;
    now?: Date;
  }): Promise<void> {
    const now = input.now ?? new Date();
    await this.database
      .update(schema.notificationCheckpoints)
      .set({ lastCatchupCompletedAt: now, updatedAt: now })
      .where(
        eq(
          schema.notificationCheckpoints.botInstanceConnectionId,
          input.botInstanceConnectionId,
        ),
      );
  }

  async ingestNotification(
    input: IngestNotificationInput,
  ): Promise<IngestNotificationResult> {
    const receivedAt = input.receivedAt ?? new Date();
    return this.database.transaction(async (transaction) => {
      await takeIdentityLocks(transaction, [
        `notification:${input.notification.notificationId}`,
      ]);
      const [existing] = await transaction
        .select()
        .from(schema.inboundNotifications)
        .where(
          eq(
            schema.inboundNotifications.notificationId,
            input.notification.notificationId,
          ),
        )
        .limit(1);
      if (existing) {
        if (
          existing.processingJobId === null &&
          isNonterminalNotificationState(existing.processingState)
        ) {
          const processingJobId = await this.enqueueInTransaction(transaction, {
            taskType: "process_mention_notification",
            entityId: existing.inboundNotificationId,
          });
          const [updated] = await transaction
            .update(schema.inboundNotifications)
            .set({ processingJobId })
            .where(
              eq(
                schema.inboundNotifications.inboundNotificationId,
                existing.inboundNotificationId,
              ),
            )
            .returning();
          return { receipt: updated ?? existing, created: false };
        }
        return { receipt: existing, created: false };
      }

      const organizerSnapshot =
        input.notification.status?.author ?? input.notification.account;
      const organizer = await this.upsertAccountIdentity(
        {
          instanceConnectionId: input.botInstanceConnectionId,
          mastodonAccountId: organizerSnapshot.mastodonAccountId,
          canonicalActorUri: organizerSnapshot.canonicalActorUri,
          acct: organizerSnapshot.acct,
          url: organizerSnapshot.url,
          observedAt: receivedAt,
        },
        transaction,
      );

      let organizerAccountId: string | null = null;
      let targetPostId: string | null = null;
      let failureCode: string | null = null;
      if (organizer.kind === "identity_conflict") {
        failureCode = "identity_conflict";
      } else {
        organizerAccountId = organizer.account.accountId;
      }

      const status = input.notification.status;
      if (!failureCode && status) {
        const targetUrl = status.url ?? status.uri;
        if (
          !targetUrl ||
          Number.isNaN(status.publishedAt.getTime()) ||
          !isTargetVisibility(status.visibility)
        ) {
          failureCode = !targetUrl
            ? "target_status_url_missing"
            : Number.isNaN(status.publishedAt.getTime())
              ? "target_status_publication_time_invalid"
              : "target_status_visibility_invalid";
        } else {
          const target = await this.upsertTargetPostIdentity(
            {
              instanceConnectionId: input.botInstanceConnectionId,
              mastodonStatusId: status.mastodonStatusId,
              canonicalStatusUri: status.uri,
              url: targetUrl,
              visibility: status.visibility,
              authorAccountId: organizerAccountId as string,
              contentSnapshot: status.content,
              contentWarningSnapshot: status.contentWarning,
              publishedAt: status.publishedAt,
              observedAt: receivedAt,
            },
            transaction,
          );
          if (target.kind === "identity_conflict") {
            failureCode = "identity_conflict";
          } else {
            targetPostId = target.targetPost.targetPostId;
          }
        }
      }

      const [receipt] = await transaction
        .insert(schema.inboundNotifications)
        .values({
          notificationId: input.notification.notificationId,
          notificationType: input.notification.notificationType,
          botInstanceConnectionId: input.botInstanceConnectionId,
          organizerAccountId,
          targetPostId,
          mentionedAccountIds:
            status?.mentions.map((mention) => mention.mastodonAccountId) ?? [],
          rawReceivedAt: receivedAt,
          receivedVia: input.receivedVia,
          processingState: failureCode ? "failed" : "received",
          reasonCode: failureCode,
          lastFailureCode: failureCode,
          processedAt: failureCode ? receivedAt : null,
        })
        .returning();
      if (!receipt) {
        throw new Error("Inbound notification insert returned no row.");
      }

      let persistedReceipt = receipt;
      if (!failureCode) {
        const processingJobId = await this.enqueueInTransaction(transaction, {
          taskType: "process_mention_notification",
          entityId: receipt.inboundNotificationId,
        });
        const [updated] = await transaction
          .update(schema.inboundNotifications)
          .set({ processingJobId })
          .where(
            eq(
              schema.inboundNotifications.inboundNotificationId,
              receipt.inboundNotificationId,
            ),
          )
          .returning();
        persistedReceipt = updated ?? receipt;
      }

      await transaction
        .insert(schema.notificationCheckpoints)
        .values({
          botInstanceConnectionId: input.botInstanceConnectionId,
          lastCommittedNotificationId: input.notification.notificationId,
          initializedAt: receivedAt,
          updatedAt: receivedAt,
        })
        .onConflictDoUpdate({
          target: schema.notificationCheckpoints.botInstanceConnectionId,
          set: {
            lastCommittedNotificationId: input.notification.notificationId,
            updatedAt: receivedAt,
          },
        });

      return { receipt: persistedReceipt, created: true };
    });
  }

  async loadInboundNotificationSnapshot(
    inboundNotificationId: string,
  ): Promise<{
    readonly receipt: InboundNotificationRecord;
    readonly notification: NotificationSnapshot;
  } | null> {
    const [receipt] = await this.database
      .select()
      .from(schema.inboundNotifications)
      .where(
        eq(
          schema.inboundNotifications.inboundNotificationId,
          inboundNotificationId,
        ),
      )
      .limit(1);
    if (!receipt?.organizerAccountId || !receipt.botInstanceConnectionId) {
      return null;
    }

    const [organizer, organizerRepresentation, connection] = await Promise.all([
      this.findAccount(receipt.organizerAccountId),
      this.findAccountRepresentationForConnection({
        accountId: receipt.organizerAccountId,
        instanceConnectionId: receipt.botInstanceConnectionId,
      }),
      this.findMastodonInstanceConnection(receipt.botInstanceConnectionId),
    ]);
    if (!organizer || !organizerRepresentation || !connection) {
      return null;
    }
    const account = snapshotAccount(
      organizer,
      organizerRepresentation.representation.mastodonAccountId,
      connection.instanceOrigin,
    );

    let status: NotificationSnapshotStatus | null = null;
    if (receipt.targetPostId) {
      const [target, targetRepresentation] = await Promise.all([
        this.findTargetPost(receipt.targetPostId),
        this.findTargetPostRepresentationForConnection({
          targetPostId: receipt.targetPostId,
          instanceConnectionId: receipt.botInstanceConnectionId,
        }),
      ]);
      if (!target || !targetRepresentation || !target.publishedAt) {
        return null;
      }
      status = {
        mastodonStatusId: targetRepresentation.representation.mastodonStatusId,
        uri: target.canonicalStatusUri,
        url: target.url,
        visibility: target.visibility,
        contentWarning: target.contentWarningSnapshot,
        content: target.contentSnapshot,
        publishedAt: target.publishedAt,
        author: account,
        mentions: receipt.mentionedAccountIds.map((mastodonAccountId) => ({
          mastodonAccountId,
          username: mastodonAccountId,
          acct: mastodonAccountId,
          url: null,
          instanceOrigin: connection.instanceOrigin,
        })),
      };
    }

    return {
      receipt,
      notification: {
        notificationId: receipt.notificationId,
        notificationType: receipt.notificationType,
        account,
        status,
      },
    };
  }

  async claimInboundNotification(
    inboundNotificationId: string,
  ): Promise<InboundNotificationRecord | null> {
    return this.database.transaction(async (transaction) => {
      await takeIdentityLocks(transaction, [
        `inbound-notification:${inboundNotificationId}`,
      ]);
      const [existing] = await transaction
        .select()
        .from(schema.inboundNotifications)
        .where(
          eq(
            schema.inboundNotifications.inboundNotificationId,
            inboundNotificationId,
          ),
        )
        .limit(1);
      if (
        !existing ||
        !isNonterminalNotificationState(existing.processingState) ||
        existing.processingState === "processing"
      ) {
        return existing ?? null;
      }
      const [claimed] = await transaction
        .update(schema.inboundNotifications)
        .set({ processingState: "processing", lastFailureCode: null })
        .where(
          eq(
            schema.inboundNotifications.inboundNotificationId,
            inboundNotificationId,
          ),
        )
        .returning();
      return claimed ?? null;
    });
  }

  async completeInboundNotification(input: {
    inboundNotificationId: string;
    processingState: "accepted" | "ignored" | "failed";
    reasonCode?: string | null;
    now?: Date;
  }): Promise<InboundNotificationRecord | null> {
    const [completed] = await this.database
      .update(schema.inboundNotifications)
      .set({
        processingState: input.processingState,
        reasonCode: input.reasonCode ?? null,
        lastFailureCode:
          input.processingState === "failed"
            ? (input.reasonCode ?? null)
            : null,
        processedAt: input.now ?? new Date(),
      })
      .where(
        eq(
          schema.inboundNotifications.inboundNotificationId,
          input.inboundNotificationId,
        ),
      )
      .returning();
    return completed ?? null;
  }

  async deferInboundNotification(input: {
    inboundNotificationId: string;
    failureCode: string;
  }): Promise<InboundNotificationRecord | null> {
    const [deferred] = await this.database
      .update(schema.inboundNotifications)
      .set({
        processingState: "deferred",
        lastFailureCode: input.failureCode,
      })
      .where(
        eq(
          schema.inboundNotifications.inboundNotificationId,
          input.inboundNotificationId,
        ),
      )
      .returning();
    return deferred ?? null;
  }

  async recordInstanceRecoveryFailure(input: {
    instanceConnectionId: string;
    operationFamily:
      | "bot_notifications"
      | "bot_publication"
      | "organizer_setup"
      | "organizer_authorization"
      | "organizer_freeze";
    failureCode: string;
    retryAfterAt?: Date | null;
    now?: Date;
    random?: () => number;
  }): Promise<InstanceOperationRecoveryRecord> {
    const now = input.now ?? new Date();
    return this.database.transaction(async (transaction) => {
      await takeIdentityLocks(transaction, [
        `instance-recovery:${input.instanceConnectionId}:${input.operationFamily}`,
      ]);
      const [active] = await transaction
        .select()
        .from(schema.instanceOperationRecoveries)
        .where(
          and(
            eq(
              schema.instanceOperationRecoveries.instanceConnectionId,
              input.instanceConnectionId,
            ),
            eq(
              schema.instanceOperationRecoveries.operationFamily,
              input.operationFamily,
            ),
            inArray(schema.instanceOperationRecoveries.state, [
              "waiting",
              "probing",
            ]),
          ),
        )
        .limit(1);
      const failureCount = (active?.consecutiveProbeFailures ?? 0) + 1;
      const nextProbeAt = calculateRecoveryProbeAt({
        now,
        failureCount,
        retryAfterAt: input.retryAfterAt,
        random: input.random,
      });
      if (active) {
        const [updated] = await transaction
          .update(schema.instanceOperationRecoveries)
          .set({
            state: "waiting",
            lastFailureAt: now,
            nextProbeAt,
            retryAfterAt: input.retryAfterAt ?? null,
            consecutiveProbeFailures: failureCount,
            lastFailureCode: input.failureCode,
            recoveredAt: null,
            updatedAt: now,
          })
          .where(
            eq(
              schema.instanceOperationRecoveries.recoveryId,
              active.recoveryId,
            ),
          )
          .returning();
        if (!updated) {
          throw new Error("Instance recovery update returned no row.");
        }
        return updated;
      }
      const [created] = await transaction
        .insert(schema.instanceOperationRecoveries)
        .values({
          instanceConnectionId: input.instanceConnectionId,
          operationFamily: input.operationFamily,
          state: "waiting",
          firstFailureAt: now,
          lastFailureAt: now,
          nextProbeAt,
          retryAfterAt: input.retryAfterAt ?? null,
          consecutiveProbeFailures: failureCount,
          lastFailureCode: input.failureCode,
          updatedAt: now,
        })
        .returning();
      if (!created) {
        throw new Error("Instance recovery insert returned no row.");
      }
      return created;
    });
  }

  async markInstanceRecoveryRecovered(input: {
    instanceConnectionId: string;
    operationFamily:
      | "bot_notifications"
      | "bot_publication"
      | "organizer_setup"
      | "organizer_authorization"
      | "organizer_freeze";
    now?: Date;
  }): Promise<void> {
    const now = input.now ?? new Date();
    await this.database
      .update(schema.instanceOperationRecoveries)
      .set({
        state: "recovered",
        nextProbeAt: null,
        recoveredAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(
            schema.instanceOperationRecoveries.instanceConnectionId,
            input.instanceConnectionId,
          ),
          eq(
            schema.instanceOperationRecoveries.operationFamily,
            input.operationFamily,
          ),
          inArray(schema.instanceOperationRecoveries.state, [
            "waiting",
            "probing",
          ]),
        ),
      );
  }

  async findInstanceOperationRecovery(
    recoveryId: string,
  ): Promise<InstanceOperationRecoveryRecord | null> {
    const [recovery] = await this.database
      .select()
      .from(schema.instanceOperationRecoveries)
      .where(eq(schema.instanceOperationRecoveries.recoveryId, recoveryId))
      .limit(1);
    return recovery ?? null;
  }

  async listDeferredBotPublications(): Promise<BotPublicationRecord[]> {
    return this.database
      .select()
      .from(schema.botPublications)
      .where(eq(schema.botPublications.state, "deferred"));
  }

  async findInboundNotification(
    inboundNotificationId: string,
  ): Promise<typeof schema.inboundNotifications.$inferSelect | null> {
    const [notification] = await this.database
      .select()
      .from(schema.inboundNotifications)
      .where(
        eq(
          schema.inboundNotifications.inboundNotificationId,
          inboundNotificationId,
        ),
      )
      .limit(1);
    return notification ?? null;
  }

  async createCreationLink(
    input: typeof schema.creationLinks.$inferInsert,
  ): Promise<CreationLinkRecord> {
    const preparedAt = input.createdAt ?? new Date();
    const values =
      input.expiresAt && !input.deliveredAt
        ? {
            ...input,
            deliveredAt: preparedAt,
            validitySecondsApplied: Math.max(
              1,
              Math.ceil(
                (input.expiresAt.getTime() - preparedAt.getTime()) / 1_000,
              ),
            ),
          }
        : input;
    return this.database.transaction(async (transaction) => {
      await takeIdentityLocks(transaction, [`target:${input.targetPostId}`]);
      const [binding] = await transaction
        .select({
          targetAuthorAccountId: schema.targetPosts.authorAccountId,
          connectionStatus: schema.mastodonInstanceConnections.status,
        })
        .from(schema.targetPosts)
        .innerJoin(
          schema.mastodonInstanceConnections,
          eq(
            schema.mastodonInstanceConnections.instanceConnectionId,
            input.instanceConnectionId,
          ),
        )
        .where(eq(schema.targetPosts.targetPostId, input.targetPostId))
        .limit(1);
      if (
        !binding ||
        binding.connectionStatus !== "active" ||
        binding.targetAuthorAccountId !== input.organizerAccountId
      ) {
        throw new Error("CREATION_LINK_BINDING_INVALID");
      }
      const [created] = await transaction
        .insert(schema.creationLinks)
        .values(values)
        .onConflictDoNothing({ target: schema.creationLinks.targetPostId })
        .returning();
      if (created) {
        return created;
      }

      const [existing] = await transaction
        .select()
        .from(schema.creationLinks)
        .where(eq(schema.creationLinks.targetPostId, input.targetPostId))
        .limit(1);
      if (!existing) {
        throw new Error("Creation-link conflict returned no existing row.");
      }
      if (
        existing.organizerAccountId !== input.organizerAccountId ||
        existing.instanceConnectionId !== input.instanceConnectionId ||
        existing.boundBotAccountId !== (input.boundBotAccountId ?? null)
      ) {
        throw new Error("CREATION_LINK_BINDING_CONFLICT");
      }
      return existing;
    });
  }

  async findValidCreationLink(
    tokenDigest: string,
    now: Date,
  ): Promise<CreationLinkRecord | null> {
    const [link] = await this.database
      .select()
      .from(schema.creationLinks)
      .where(
        and(
          eq(schema.creationLinks.tokenDigest, tokenDigest),
          isNull(schema.creationLinks.usedAt),
          gt(schema.creationLinks.expiresAt, now),
        ),
      )
      .limit(1);

    return link ?? null;
  }

  async reconcileUnusedCreationLinkBotBindings(
    boundBotAccountId: string,
  ): Promise<number> {
    const updated = await this.database
      .update(schema.creationLinks)
      .set({ boundBotAccountId })
      .where(
        and(
          isNull(schema.creationLinks.boundBotAccountId),
          isNull(schema.creationLinks.usedAt),
        ),
      )
      .returning({ creationLinkId: schema.creationLinks.creationLinkId });
    return updated.length;
  }

  async findCreationLink(
    creationLinkId: string,
  ): Promise<CreationLinkRecord | null> {
    const [link] = await this.database
      .select()
      .from(schema.creationLinks)
      .where(eq(schema.creationLinks.creationLinkId, creationLinkId))
      .limit(1);
    return link ?? null;
  }

  async findCreationLinkByDeliveryPublication(
    publicationId: string,
  ): Promise<CreationLinkRecord | null> {
    const [link] = await this.database
      .select()
      .from(schema.creationLinks)
      .where(eq(schema.creationLinks.deliveryPublicationId, publicationId))
      .limit(1);
    return link ?? null;
  }

  async findCreationLinkByTokenDigest(
    tokenDigest: string,
  ): Promise<CreationLinkRecord | null> {
    const [link] = await this.database
      .select()
      .from(schema.creationLinks)
      .where(eq(schema.creationLinks.tokenDigest, tokenDigest))
      .limit(1);
    return link ?? null;
  }

  async upsertConfirmationDraft(input: {
    creationLinkId: string;
    organizerAccountId: string;
    values:
      | (Omit<ConfirmationDraftValuesV2, "eligibilityRules"> & {
          eligibilityRules: readonly unknown[];
        })
      | ConfirmationDraftValues;
    now: Date;
  }): Promise<ConfirmationDraftRecord> {
    const validatedValues = validateConfirmationDraftValues(
      "eligibilityRules" in input.values
        ? input.values
        : {
            title: input.values.title,
            deadline: input.values.deadline,
            displayTimezone: input.values.displayTimezone,
            winnerCount: input.values.winnerCount,
            eligibilityRules:
              input.values.eligibilityRule === "favorite_only"
                ? ["favorite"]
                : input.values.eligibilityRule === ""
                  ? []
                  : [input.values.eligibilityRule],
          },
    );
    const values = {
      ...validatedValues,
      eligibilityRules: [...validatedValues.eligibilityRules],
    };
    return this.database.transaction(async (transaction) => {
      const [link] = await transaction
        .select()
        .from(schema.creationLinks)
        .where(eq(schema.creationLinks.creationLinkId, input.creationLinkId))
        .for("update")
        .limit(1);
      if (
        !link ||
        link.organizerAccountId !== input.organizerAccountId ||
        link.usedAt !== null ||
        link.expiresAt === null ||
        link.expiresAt.getTime() <= input.now.getTime()
      ) {
        throw new Error("CONFIRMATION_DRAFT_BINDING_INVALID");
      }

      const [draft] = await transaction
        .insert(schema.confirmationDrafts)
        .values({
          creationLinkId: link.creationLinkId,
          organizerAccountId: link.organizerAccountId,
          schemaVersion: CONFIRMATION_DRAFT_SCHEMA_VERSION,
          ...values,
          expiresAt: link.expiresAt,
          createdAt: input.now,
          updatedAt: input.now,
        })
        .onConflictDoUpdate({
          target: schema.confirmationDrafts.creationLinkId,
          set: {
            organizerAccountId: link.organizerAccountId,
            schemaVersion: CONFIRMATION_DRAFT_SCHEMA_VERSION,
            ...values,
            expiresAt: link.expiresAt,
            updatedAt: input.now,
          },
        })
        .returning();
      if (!draft) throw new Error("Confirmation draft upsert returned no row.");
      return projectConfirmationDraftRecord(draft);
    });
  }

  async findConfirmationDraft(input: {
    creationLinkId: string;
    organizerAccountId: string;
    now: Date;
  }): Promise<ConfirmationDraftRecord | null> {
    const [draft] = await this.database
      .select()
      .from(schema.confirmationDrafts)
      .where(
        and(
          eq(schema.confirmationDrafts.creationLinkId, input.creationLinkId),
          eq(
            schema.confirmationDrafts.organizerAccountId,
            input.organizerAccountId,
          ),
          gt(schema.confirmationDrafts.expiresAt, input.now),
        ),
      )
      .limit(1);
    return draft ? projectConfirmationDraftRecord(draft) : null;
  }

  async deleteConfirmationDraft(input: {
    creationLinkId: string;
    organizerAccountId: string;
  }): Promise<boolean> {
    const deleted = await this.database
      .delete(schema.confirmationDrafts)
      .where(
        and(
          eq(schema.confirmationDrafts.creationLinkId, input.creationLinkId),
          eq(
            schema.confirmationDrafts.organizerAccountId,
            input.organizerAccountId,
          ),
        ),
      )
      .returning({
        confirmationDraftId: schema.confirmationDrafts.confirmationDraftId,
      });
    return deleted.length > 0;
  }

  async deleteExpiredConfirmationDrafts(now: Date): Promise<number> {
    const deleted = await this.database
      .delete(schema.confirmationDrafts)
      .where(sql`${schema.confirmationDrafts.expiresAt} <= ${now}`)
      .returning({
        confirmationDraftId: schema.confirmationDrafts.confirmationDraftId,
      });
    return deleted.length;
  }

  async reserveAiAssistanceAttempt(
    tokenDigest: string,
    now: Date,
    maximum: number,
  ): Promise<ReserveAiAssistanceAttemptResult> {
    if (!Number.isSafeInteger(maximum) || maximum < 0) {
      throw new RangeError(
        "AI assistance attempt maximum must be non-negative.",
      );
    }

    const [reserved] = await this.database
      .update(schema.creationLinks)
      .set({
        aiAssistanceAttemptCount: sql`${schema.creationLinks.aiAssistanceAttemptCount} + 1`,
      })
      .where(
        and(
          eq(schema.creationLinks.tokenDigest, tokenDigest),
          isNull(schema.creationLinks.usedAt),
          gt(schema.creationLinks.expiresAt, now),
          sql`${schema.creationLinks.aiAssistanceAttemptCount} < ${maximum}`,
        ),
      )
      .returning({
        creationLinkId: schema.creationLinks.creationLinkId,
        targetPostId: schema.creationLinks.targetPostId,
        attemptNumber: schema.creationLinks.aiAssistanceAttemptCount,
      });

    if (reserved) {
      return {
        kind: "reserved",
        ...reserved,
        attemptsRemaining: maximum - reserved.attemptNumber,
      };
    }

    const link = await this.findCreationLinkByTokenDigest(tokenDigest);
    if (
      !link ||
      link.usedAt !== null ||
      link.expiresAt === null ||
      link.expiresAt.getTime() <= now.getTime()
    ) {
      return { kind: "invalid_link" };
    }
    return { kind: "limit_reached" };
  }

  async createWebSession(
    input: typeof schema.webSessions.$inferInsert,
  ): Promise<WebSessionRecord> {
    const [session] = await this.database
      .insert(schema.webSessions)
      .values(input)
      .returning();

    if (!session) {
      throw new Error("Web-session insert returned no row.");
    }

    return session;
  }

  async findWebSession(
    sessionDigest: string,
    now: Date,
  ): Promise<WebSessionRecord | null> {
    const [session] = await this.database
      .select()
      .from(schema.webSessions)
      .where(
        and(
          eq(schema.webSessions.sessionDigest, sessionDigest),
          gt(schema.webSessions.expiresAt, now),
        ),
      )
      .limit(1);

    return session ?? null;
  }

  async createEventWithAuthorization(input: {
    creationLinkId: string;
    instanceConnectionId: string;
    publicId: string;
    title?: string | null;
    deadlineAt: Date;
    displayTimezone: string;
    winnerCount: number;
    eligibilityRule?: "favorite_only";
    eligibilityRules?: readonly unknown[];
    scopeSet: string[];
    encryptedCredential: string;
    authorizationCheckLeadTimeMs: number;
    closeTaskIdempotencyKey: string;
    eventPublicationTaskIdempotencyKey: string;
    now: Date;
  }): Promise<CreateEventWithAuthorizationResult> {
    let eligibilityRules: PersistedEligibilityRuleSet;
    let candidatePolicyVersion: "legacy_favorite_v1" | "engagement_or_v1";
    if (input.eligibilityRules !== undefined) {
      try {
        eligibilityRules = parsePersistedEligibilityRuleSet(
          input.eligibilityRules,
        );
      } catch {
        throw new Error("ELIGIBILITY_RULES_INVALID");
      }
      candidatePolicyVersion = "engagement_or_v1";
    } else if (input.eligibilityRule === "favorite_only") {
      eligibilityRules = parsePersistedEligibilityRuleSet(["favorite"]);
      candidatePolicyVersion = "legacy_favorite_v1";
    } else {
      throw new Error("ELIGIBILITY_RULES_INVALID");
    }

    if (
      !Number.isSafeInteger(input.authorizationCheckLeadTimeMs) ||
      input.authorizationCheckLeadTimeMs < 1 ||
      input.authorizationCheckLeadTimeMs > MAX_AUTHORIZATION_CHECK_LEAD_TIME_MS
    ) {
      throw new Error("EVENT_AUTHORIZATION_CHECK_LEAD_TIME_INVALID");
    }

    return this.database.transaction(async (transaction) => {
      const [link] = await transaction
        .select()
        .from(schema.creationLinks)
        .where(eq(schema.creationLinks.creationLinkId, input.creationLinkId))
        .for("update")
        .limit(1);

      if (!link) {
        throw new Error("CREATION_LINK_INVALID");
      }

      if (link.usedAt) {
        const [existingEvent] = await transaction
          .select()
          .from(schema.publicGiveaways)
          .where(eq(schema.publicGiveaways.targetPostId, link.targetPostId))
          .limit(1);
        if (!existingEvent) {
          throw new Error("CREATION_LINK_INTEGRITY_ERROR");
        }
        await transaction
          .delete(schema.confirmationDrafts)
          .where(
            eq(schema.confirmationDrafts.creationLinkId, link.creationLinkId),
          );
        return { kind: "already_created", event: existingEvent };
      }

      if (
        link.expiresAt === null ||
        link.deliveredAt === null ||
        link.expiresAt.getTime() <= input.now.getTime()
      ) {
        throw new Error("CREATION_LINK_INVALID");
      }
      if (!input.encryptedCredential || input.scopeSet.length === 0) {
        throw new Error("CREATION_AUTHORIZATION_REQUIRED");
      }

      if (link.instanceConnectionId !== input.instanceConnectionId) {
        throw new Error("CREATION_AUTHORIZATION_BINDING_INVALID");
      }
      if (
        candidatePolicyVersion === "engagement_or_v1" &&
        link.boundBotAccountId === null
      ) {
        throw new Error("CREATION_LINK_BOT_BINDING_UNAVAILABLE");
      }
      if (
        candidatePolicyVersion === "engagement_or_v1" &&
        link.boundBotAccountId !== null
      ) {
        const [botRepresentation] = await transaction
          .select({
            accountId: schema.accountRepresentations.accountId,
          })
          .from(schema.accountRepresentations)
          .where(
            and(
              eq(
                schema.accountRepresentations.accountId,
                link.boundBotAccountId,
              ),
              eq(
                schema.accountRepresentations.instanceConnectionId,
                link.instanceConnectionId,
              ),
            ),
          )
          .limit(1);
        if (!botRepresentation) {
          throw new Error("CREATION_LINK_BOT_BINDING_UNAVAILABLE");
        }
      }
      const [[targetPost], [organizer], [connection]] = await Promise.all([
        transaction
          .select()
          .from(schema.targetPosts)
          .where(eq(schema.targetPosts.targetPostId, link.targetPostId))
          .limit(1),
        transaction
          .select()
          .from(schema.accounts)
          .where(eq(schema.accounts.accountId, link.organizerAccountId))
          .limit(1),
        transaction
          .select()
          .from(schema.mastodonInstanceConnections)
          .where(
            eq(
              schema.mastodonInstanceConnections.instanceConnectionId,
              link.instanceConnectionId,
            ),
          )
          .limit(1),
      ]);
      if (
        !targetPost ||
        !organizer ||
        !connection ||
        connection.status !== "active" ||
        targetPost.authorAccountId !== organizer.accountId
      ) {
        throw new Error("CREATION_AUTHORIZATION_BINDING_INVALID");
      }
      const [[organizerRepresentation], [targetRepresentation]] =
        await Promise.all([
          transaction
            .select()
            .from(schema.accountRepresentations)
            .where(
              and(
                eq(
                  schema.accountRepresentations.accountId,
                  organizer.accountId,
                ),
                eq(
                  schema.accountRepresentations.instanceConnectionId,
                  connection.instanceConnectionId,
                ),
              ),
            )
            .limit(1),
          transaction
            .select()
            .from(schema.targetPostRepresentations)
            .where(
              and(
                eq(
                  schema.targetPostRepresentations.targetPostId,
                  targetPost.targetPostId,
                ),
                eq(
                  schema.targetPostRepresentations.instanceConnectionId,
                  connection.instanceConnectionId,
                ),
              ),
            )
            .limit(1),
        ]);
      if (!organizerRepresentation || !targetRepresentation) {
        throw new Error("CREATION_AUTHORIZATION_BINDING_INVALID");
      }

      const [event] = await transaction
        .insert(schema.publicGiveaways)
        .values({
          publicId: input.publicId,
          targetPostId: link.targetPostId,
          organizerAccountId: link.organizerAccountId,
          title: input.title,
          deadlineAt: input.deadlineAt,
          displayTimezone: input.displayTimezone,
          winnerCount: input.winnerCount,
          eligibilityRules: [...eligibilityRules],
          candidatePolicyVersion,
          boundBotAccountId:
            candidatePolicyVersion === "engagement_or_v1"
              ? link.boundBotAccountId
              : null,
        })
        .returning();

      if (!event) {
        throw new Error("Event insert returned no row.");
      }

      await transaction.insert(schema.eventAuthorizations).values({
        eventId: event.eventId,
        organizerAccountId: event.organizerAccountId,
        instanceConnectionId: connection.instanceConnectionId,
        scopeSet: input.scopeSet,
        encryptedCredential: input.encryptedCredential,
      });

      await transaction
        .update(schema.creationLinks)
        .set({ usedAt: input.now })
        .where(eq(schema.creationLinks.creationLinkId, link.creationLinkId));

      await transaction
        .delete(schema.confirmationDrafts)
        .where(
          eq(schema.confirmationDrafts.creationLinkId, link.creationLinkId),
        );

      await this.enqueueInTransaction(
        transaction,
        {
          taskType: "close_public_giveaway",
          entityId: event.eventId,
        },
        input.deadlineAt,
      );

      if (
        input.deadlineAt.getTime() - input.now.getTime() >=
        input.authorizationCheckLeadTimeMs
      ) {
        await this.enqueueInTransaction(
          transaction,
          {
            taskType: "check_event_authorization",
            entityId: event.eventId,
          },
          new Date(
            input.deadlineAt.getTime() - input.authorizationCheckLeadTimeMs,
          ),
        );
      }

      await this.enqueueInTransaction(
        transaction,
        {
          taskType: "publish_event_notification",
          entityId: event.eventId,
        },
        input.now,
      );

      return { kind: "created", event };
    });
  }

  async findEvent(eventId: string): Promise<PublicGiveawayRecord | null> {
    const [event] = await this.database
      .select()
      .from(schema.publicGiveaways)
      .where(eq(schema.publicGiveaways.eventId, eventId))
      .limit(1);
    return event ?? null;
  }

  async markCreationLinkDelivered(
    creationLinkId: string,
    publicationId: string,
  ): Promise<void> {
    await this.database
      .update(schema.creationLinks)
      .set({ deliveryPublicationId: publicationId })
      .where(eq(schema.creationLinks.creationLinkId, creationLinkId));
  }

  async markEventPublication(
    eventId: string,
    publicationId: string,
  ): Promise<void> {
    await this.database
      .update(schema.publicGiveaways)
      .set({ latestEventPublicationId: publicationId, updatedAt: new Date() })
      .where(eq(schema.publicGiveaways.eventId, eventId));
  }

  async failEvent(eventId: string, failureCode: string): Promise<boolean> {
    return this.database.transaction(async (transaction) => {
      const now = new Date();
      const [event] = await transaction
        .update(schema.publicGiveaways)
        .set({ state: "failed", failureCode, updatedAt: now })
        .where(
          and(
            eq(schema.publicGiveaways.eventId, eventId),
            inArray(schema.publicGiveaways.state, [
              "active",
              "freezing",
              "awaiting_randomness",
              "drawn",
            ]),
          ),
        )
        .returning({ eventId: schema.publicGiveaways.eventId });
      if (event) {
        await transaction
          .update(schema.eventAuthorizations)
          .set({ credentialState: "cleanup_pending", revokedAt: now })
          .where(
            and(
              eq(schema.eventAuthorizations.eventId, eventId),
              eq(schema.eventAuthorizations.credentialState, "active"),
            ),
          );
        await this.enqueueInTransaction(
          transaction,
          {
            taskType: "cleanup_event_authorization",
            entityId: eventId,
          },
          now,
        );
      }
      return event !== undefined;
    });
  }

  async findEventAuthorization(
    eventId: string,
  ): Promise<EventAuthorizationRecord | null> {
    const [authorization] = await this.database
      .select()
      .from(schema.eventAuthorizations)
      .where(eq(schema.eventAuthorizations.eventId, eventId))
      .limit(1);
    return authorization ?? null;
  }

  async markEventAuthorizationCleanupPending(
    eventId: string,
    now = new Date(),
  ): Promise<boolean> {
    const [authorization] = await this.database
      .update(schema.eventAuthorizations)
      .set({ credentialState: "cleanup_pending", revokedAt: now })
      .where(
        and(
          eq(schema.eventAuthorizations.eventId, eventId),
          eq(schema.eventAuthorizations.credentialState, "active"),
        ),
      )
      .returning({
        authorizationId: schema.eventAuthorizations.authorizationId,
      });
    return authorization !== undefined;
  }

  async deleteEventAuthorizationCredential(input: {
    eventId: string;
    outcomeCode: string;
    attemptedAt: Date;
  }): Promise<boolean> {
    const [authorization] = await this.database
      .update(schema.eventAuthorizations)
      .set({
        encryptedCredential: null,
        credentialState: "deleted",
        revocationAttemptedAt: input.attemptedAt,
        revocationOutcomeCode: input.outcomeCode,
        credentialDeletedAt: input.attemptedAt,
        revokedAt: input.attemptedAt,
      })
      .where(
        and(
          eq(schema.eventAuthorizations.eventId, input.eventId),
          eq(schema.eventAuthorizations.credentialState, "cleanup_pending"),
        ),
      )
      .returning({
        authorizationId: schema.eventAuthorizations.authorizationId,
      });
    if (authorization) {
      return true;
    }
    const existing = await this.findEventAuthorization(input.eventId);
    return existing?.credentialState === "deleted";
  }

  async createOrGetAuthorizationRenewalLink(
    input: typeof schema.authorizationRenewalLinks.$inferInsert & {
      publicationTaskRunAt?: Date;
    },
  ): Promise<AuthorizationRenewalLinkRecord> {
    return this.database.transaction(async (transaction) => {
      const { publicationTaskRunAt: _publicationTaskRunAt, ...values } = input;
      const [authorization] = await transaction
        .select()
        .from(schema.eventAuthorizations)
        .where(eq(schema.eventAuthorizations.eventId, input.eventId))
        .for("update")
        .limit(1);
      if (
        !authorization ||
        authorization.organizerAccountId !== input.organizerAccountId ||
        authorization.instanceConnectionId !== input.instanceConnectionId ||
        authorization.credentialState !== "active"
      ) {
        throw new Error("AUTHORIZATION_RENEWAL_BINDING_INVALID");
      }
      const [created] = await transaction
        .insert(schema.authorizationRenewalLinks)
        .values(values)
        .onConflictDoNothing({
          target: schema.authorizationRenewalLinks.eventId,
        })
        .returning();
      const link =
        created ??
        (
          await transaction
            .select()
            .from(schema.authorizationRenewalLinks)
            .where(eq(schema.authorizationRenewalLinks.eventId, input.eventId))
            .limit(1)
        )[0];
      if (!link) {
        throw new Error("Renewal-link conflict returned no row.");
      }
      if (
        link.organizerAccountId !== input.organizerAccountId ||
        link.instanceConnectionId !== input.instanceConnectionId
      ) {
        throw new Error("AUTHORIZATION_RENEWAL_BINDING_INVALID");
      }
      if (created && input.publicationTaskRunAt) {
        await this.enqueueInTransaction(
          transaction,
          {
            taskType: "publish_authorization_renewal",
            entityId: link.renewalLinkId,
          },
          input.publicationTaskRunAt,
        );
      }
      return link;
    });
  }

  async findAuthorizationRenewalLink(
    renewalLinkId: string,
  ): Promise<AuthorizationRenewalLinkRecord | null> {
    const [link] = await this.database
      .select()
      .from(schema.authorizationRenewalLinks)
      .where(eq(schema.authorizationRenewalLinks.renewalLinkId, renewalLinkId))
      .limit(1);
    return link ?? null;
  }

  async findAuthorizationRenewalLinkByDeliveryPublication(
    publicationId: string,
  ): Promise<AuthorizationRenewalLinkRecord | null> {
    const [link] = await this.database
      .select()
      .from(schema.authorizationRenewalLinks)
      .where(
        eq(
          schema.authorizationRenewalLinks.deliveryPublicationId,
          publicationId,
        ),
      )
      .limit(1);
    return link ?? null;
  }

  async findAuthorizationRenewalLinkByEventId(
    eventId: string,
  ): Promise<AuthorizationRenewalLinkRecord | null> {
    const [link] = await this.database
      .select()
      .from(schema.authorizationRenewalLinks)
      .where(eq(schema.authorizationRenewalLinks.eventId, eventId))
      .limit(1);
    return link ?? null;
  }

  async findAuthorizationRenewalLinkByTokenDigest(
    tokenDigest: string,
  ): Promise<AuthorizationRenewalLinkRecord | null> {
    const [link] = await this.database
      .select()
      .from(schema.authorizationRenewalLinks)
      .where(eq(schema.authorizationRenewalLinks.tokenDigest, tokenDigest))
      .limit(1);
    return link ?? null;
  }

  async findAuthorizationRenewalContextByTokenDigest(tokenDigest: string) {
    const link =
      await this.findAuthorizationRenewalLinkByTokenDigest(tokenDigest);
    if (!link) return null;
    const [event, authorization, organizer, connection] = await Promise.all([
      this.findEvent(link.eventId),
      this.findEventAuthorization(link.eventId),
      this.findAccount(link.organizerAccountId),
      this.findMastodonInstanceConnection(link.instanceConnectionId),
    ]);
    if (
      !event ||
      !authorization ||
      !organizer ||
      !connection ||
      authorization.instanceConnectionId !== link.instanceConnectionId
    ) {
      return null;
    }
    return { link, event, authorization, organizer, connection };
  }

  async markAuthorizationRenewalLinkDelivered(
    renewalLinkId: string,
    publicationId: string,
  ): Promise<void> {
    await this.database
      .update(schema.authorizationRenewalLinks)
      .set({ deliveryPublicationId: publicationId })
      .where(eq(schema.authorizationRenewalLinks.renewalLinkId, renewalLinkId));
  }

  async replaceEventAuthorizationFromRenewal(input: {
    tokenDigest: string;
    organizerAccountId: string;
    instanceConnectionId: string;
    encryptedCredential: string;
    scopeSet: string[];
    now: Date;
  }): Promise<boolean> {
    return this.database.transaction(async (transaction) => {
      const [link] = await transaction
        .select()
        .from(schema.authorizationRenewalLinks)
        .where(
          eq(schema.authorizationRenewalLinks.tokenDigest, input.tokenDigest),
        )
        .for("update")
        .limit(1);
      if (
        !link ||
        link.usedAt !== null ||
        link.expiresAt.getTime() <= input.now.getTime() ||
        link.organizerAccountId !== input.organizerAccountId ||
        link.instanceConnectionId !== input.instanceConnectionId
      ) {
        return false;
      }
      const [event] = await transaction
        .select()
        .from(schema.publicGiveaways)
        .where(eq(schema.publicGiveaways.eventId, link.eventId))
        .for("update")
        .limit(1);
      if (
        !event ||
        event.state !== "active" ||
        event.deadlineAt.getTime() <= input.now.getTime()
      ) {
        return false;
      }
      const [updated] = await transaction
        .update(schema.eventAuthorizations)
        .set({
          encryptedCredential: input.encryptedCredential,
          scopeSet: input.scopeSet,
          credentialState: "active",
          replacedAt: input.now,
        })
        .where(
          and(
            eq(schema.eventAuthorizations.eventId, link.eventId),
            eq(
              schema.eventAuthorizations.organizerAccountId,
              input.organizerAccountId,
            ),
            eq(
              schema.eventAuthorizations.instanceConnectionId,
              input.instanceConnectionId,
            ),
            eq(schema.eventAuthorizations.credentialState, "active"),
          ),
        )
        .returning({
          authorizationId: schema.eventAuthorizations.authorizationId,
        });
      if (!updated) {
        return false;
      }
      await transaction
        .update(schema.authorizationRenewalLinks)
        .set({ usedAt: input.now })
        .where(
          eq(
            schema.authorizationRenewalLinks.renewalLinkId,
            link.renewalLinkId,
          ),
        );
      return true;
    });
  }

  async findCandidateSnapshot(
    eventId: string,
  ): Promise<CandidateSnapshotRecord | null> {
    const [snapshot] = await this.database
      .select()
      .from(schema.candidateSnapshots)
      .where(eq(schema.candidateSnapshots.eventId, eventId))
      .limit(1);
    return snapshot ?? null;
  }

  async findCandidateSnapshotById(
    snapshotId: string,
  ): Promise<CandidateSnapshotRecord | null> {
    const [snapshot] = await this.database
      .select()
      .from(schema.candidateSnapshots)
      .where(eq(schema.candidateSnapshots.snapshotId, snapshotId))
      .limit(1);
    return snapshot ?? null;
  }

  async startCandidateFreeze(input: {
    eventId: string;
    drawRuleVersion: string;
    initialCursor: string;
    now: Date;
  }): Promise<CandidateSnapshotRecord> {
    return this.database.transaction(async (transaction) => {
      const [event] = await transaction
        .select()
        .from(schema.publicGiveaways)
        .where(eq(schema.publicGiveaways.eventId, input.eventId))
        .for("update")
        .limit(1);
      if (!event || !["active", "freezing"].includes(event.state)) {
        throw new Error("EVENT_NOT_FREEZABLE");
      }

      const [existing] = await transaction
        .select()
        .from(schema.candidateSnapshots)
        .where(eq(schema.candidateSnapshots.eventId, input.eventId))
        .limit(1);
      const snapshot =
        existing ??
        (
          await transaction
            .insert(schema.candidateSnapshots)
            .values({
              eventId: input.eventId,
              collectionCursor: input.initialCursor,
              collectionStartedAt: input.now,
              drawRuleVersion: input.drawRuleVersion,
              status: "collecting",
            })
            .returning()
        )[0];
      if (!snapshot) {
        throw new Error("Candidate snapshot insert returned no row.");
      }
      if (
        event.candidatePolicyVersion === "engagement_or_v1" &&
        event.boundBotAccountId !== null
      ) {
        await transaction
          .insert(schema.candidateExclusions)
          .values(
            [event.organizerAccountId, event.boundBotAccountId].map(
              (accountId) => ({
                snapshotId: snapshot.snapshotId,
                accountId,
                observedAt: input.now,
              }),
            ),
          )
          .onConflictDoNothing();
      }

      if (event.state === "active") {
        await transaction
          .update(schema.publicGiveaways)
          .set({
            state: "freezing",
            freezeStartedAt: input.now,
            updatedAt: input.now,
          })
          .where(eq(schema.publicGiveaways.eventId, input.eventId));
      }
      await this.enqueueInTransaction(
        transaction,
        {
          taskType: "freeze_favorite_candidates",
          entityId: input.eventId,
          secondaryId: snapshot.snapshotId,
        },
        input.now,
      );
      return snapshot;
    });
  }

  async persistFreezePage(input: {
    snapshotId: string;
    expectedCursor: string;
    nextCursor: string;
    blockedAccountIds: string[];
    candidateAccountIds: string[];
    now: Date;
  }): Promise<{
    applied: boolean;
    observationCount: number;
    eligibleCount: number;
  }> {
    return this.database.transaction(async (transaction) => {
      const [snapshot] = await transaction
        .select()
        .from(schema.candidateSnapshots)
        .where(eq(schema.candidateSnapshots.snapshotId, input.snapshotId))
        .for("update")
        .limit(1);
      if (
        !snapshot ||
        snapshot.status !== "collecting" ||
        snapshot.collectionCursor !== input.expectedCursor
      ) {
        return {
          applied: false,
          observationCount: await countCandidateObservations(
            transaction,
            input.snapshotId,
          ),
          eligibleCount: await countEligibleCandidateObservations(
            transaction,
            input.snapshotId,
          ),
        };
      }

      const blockedAccountIds = [...new Set(input.blockedAccountIds)];
      if (blockedAccountIds.length > 0) {
        await transaction
          .insert(schema.candidateExclusions)
          .values(
            blockedAccountIds.map((accountId) => ({
              snapshotId: input.snapshotId,
              accountId,
              observedAt: input.now,
            })),
          )
          .onConflictDoNothing();
      }

      const candidateAccountIds = [...new Set(input.candidateAccountIds)];
      if (candidateAccountIds.length > 0) {
        await transaction
          .insert(schema.candidateObservations)
          .values(
            candidateAccountIds.map((accountId) => ({
              snapshotId: input.snapshotId,
              accountId,
              observedAt: input.now,
            })),
          )
          .onConflictDoNothing();
      }

      await transaction
        .update(schema.candidateSnapshots)
        .set({ collectionCursor: input.nextCursor })
        .where(eq(schema.candidateSnapshots.snapshotId, input.snapshotId));

      return {
        applied: true,
        observationCount: await countCandidateObservations(
          transaction,
          input.snapshotId,
        ),
        eligibleCount: await countEligibleCandidateObservations(
          transaction,
          input.snapshotId,
        ),
      };
    });
  }

  async deferCandidateFreeze(input: {
    eventId: string;
    instanceConnectionId: string;
    failureCode: string;
    recoveryWindowSeconds: number;
    retryAfterAt?: Date | null;
    now: Date;
    random?: () => number;
  }): Promise<
    | {
        kind: "deferred";
        recoveryId: string;
        freezeRecoveryExpiresAt: Date;
      }
    | { kind: "expired" | "no_op" }
  > {
    if (
      !Number.isSafeInteger(input.recoveryWindowSeconds) ||
      input.recoveryWindowSeconds <= 0
    ) {
      throw new RangeError("Freeze recovery window must be positive.");
    }
    return this.database.transaction(async (transaction) => {
      await takeIdentityLocks(transaction, [
        `instance-recovery:${input.instanceConnectionId}:organizer_freeze`,
      ]);
      const [event] = await transaction
        .select()
        .from(schema.publicGiveaways)
        .where(eq(schema.publicGiveaways.eventId, input.eventId))
        .for("update")
        .limit(1);
      const [snapshot] = await transaction
        .select()
        .from(schema.candidateSnapshots)
        .where(eq(schema.candidateSnapshots.eventId, input.eventId))
        .for("update")
        .limit(1);
      if (
        !event ||
        !snapshot ||
        snapshot.status !== "collecting" ||
        !["freezing", "freeze_delayed"].includes(event.state)
      ) {
        return { kind: "no_op" };
      }
      const freezeBlockedAt = event.freezeBlockedAt ?? input.now;
      const freezeRecoverySecondsApplied =
        event.freezeRecoverySecondsApplied ?? input.recoveryWindowSeconds;
      const freezeRecoveryExpiresAt =
        event.freezeRecoveryExpiresAt ??
        new Date(
          freezeBlockedAt.getTime() + freezeRecoverySecondsApplied * 1_000,
        );
      if (input.now.getTime() >= freezeRecoveryExpiresAt.getTime()) {
        await this.expireCandidateFreezeInTransaction(
          transaction,
          input.eventId,
          input.now,
        );
        return { kind: "expired" };
      }

      await transaction
        .update(schema.publicGiveaways)
        .set({
          state: "freeze_delayed",
          freezeStartedAt:
            event.freezeStartedAt ?? snapshot.collectionStartedAt,
          freezeBlockedAt,
          freezeRecoverySecondsApplied,
          freezeRecoveryExpiresAt,
          updatedAt: input.now,
        })
        .where(eq(schema.publicGiveaways.eventId, input.eventId));

      const [active] = await transaction
        .select()
        .from(schema.instanceOperationRecoveries)
        .where(
          and(
            eq(
              schema.instanceOperationRecoveries.instanceConnectionId,
              input.instanceConnectionId,
            ),
            eq(
              schema.instanceOperationRecoveries.operationFamily,
              "organizer_freeze",
            ),
            inArray(schema.instanceOperationRecoveries.state, [
              "waiting",
              "probing",
            ]),
          ),
        )
        .limit(1);
      const failureCount = (active?.consecutiveProbeFailures ?? 0) + 1;
      const calculatedProbeAt = calculateRecoveryProbeAt({
        now: input.now,
        failureCount,
        retryAfterAt: input.retryAfterAt,
        random: input.random,
      });
      const nextProbeAt = [
        calculatedProbeAt,
        freezeRecoveryExpiresAt,
        ...(active?.nextProbeAt &&
        active.nextProbeAt.getTime() > input.now.getTime()
          ? [active.nextProbeAt]
          : []),
      ].sort((left, right) => left.getTime() - right.getTime())[0];
      if (!nextProbeAt) {
        throw new Error("Freeze recovery probe time is missing.");
      }
      const [recovery] = active
        ? await transaction
            .update(schema.instanceOperationRecoveries)
            .set({
              state: "waiting",
              lastFailureAt: input.now,
              nextProbeAt,
              retryAfterAt: input.retryAfterAt ?? null,
              consecutiveProbeFailures: failureCount,
              lastFailureCode: input.failureCode,
              recoveredAt: null,
              updatedAt: input.now,
            })
            .where(
              eq(
                schema.instanceOperationRecoveries.recoveryId,
                active.recoveryId,
              ),
            )
            .returning()
        : await transaction
            .insert(schema.instanceOperationRecoveries)
            .values({
              instanceConnectionId: input.instanceConnectionId,
              operationFamily: "organizer_freeze",
              state: "waiting",
              firstFailureAt: input.now,
              lastFailureAt: input.now,
              nextProbeAt,
              retryAfterAt: input.retryAfterAt ?? null,
              consecutiveProbeFailures: failureCount,
              lastFailureCode: input.failureCode,
              updatedAt: input.now,
            })
            .returning();
      if (!recovery) {
        throw new Error("Freeze recovery persistence returned no row.");
      }
      await this.enqueueInTransaction(
        transaction,
        {
          taskType: "recover_instance_operation",
          entityId: recovery.recoveryId,
        },
        nextProbeAt,
      );
      return {
        kind: "deferred",
        recoveryId: recovery.recoveryId,
        freezeRecoveryExpiresAt,
      };
    });
  }

  async listDelayedCandidateFreezes(instanceConnectionId: string): Promise<
    {
      eventId: string;
      snapshotId: string;
      freezeRecoveryExpiresAt: Date;
    }[]
  > {
    const rows = await this.database
      .select({
        eventId: schema.publicGiveaways.eventId,
        snapshotId: schema.candidateSnapshots.snapshotId,
        freezeRecoveryExpiresAt: schema.publicGiveaways.freezeRecoveryExpiresAt,
      })
      .from(schema.publicGiveaways)
      .innerJoin(
        schema.candidateSnapshots,
        eq(schema.publicGiveaways.eventId, schema.candidateSnapshots.eventId),
      )
      .innerJoin(
        schema.eventAuthorizations,
        eq(schema.publicGiveaways.eventId, schema.eventAuthorizations.eventId),
      )
      .where(
        and(
          eq(schema.publicGiveaways.state, "freeze_delayed"),
          eq(schema.candidateSnapshots.status, "collecting"),
          eq(
            schema.eventAuthorizations.instanceConnectionId,
            instanceConnectionId,
          ),
        ),
      );
    return rows.flatMap((row) =>
      row.freezeRecoveryExpiresAt
        ? [
            {
              eventId: row.eventId,
              snapshotId: row.snapshotId,
              freezeRecoveryExpiresAt: row.freezeRecoveryExpiresAt,
            },
          ]
        : [],
    );
  }

  async resumeCandidateFreeze(input: {
    eventId: string;
    now: Date;
    enqueueJob?: boolean;
  }): Promise<"resumed" | "expired" | "no_op"> {
    return this.database.transaction(async (transaction) => {
      const [event] = await transaction
        .select()
        .from(schema.publicGiveaways)
        .where(eq(schema.publicGiveaways.eventId, input.eventId))
        .for("update")
        .limit(1);
      const [snapshot] = await transaction
        .select()
        .from(schema.candidateSnapshots)
        .where(eq(schema.candidateSnapshots.eventId, input.eventId))
        .for("update")
        .limit(1);
      if (
        !event ||
        event.state !== "freeze_delayed" ||
        !event.freezeRecoveryExpiresAt ||
        !snapshot ||
        snapshot.status !== "collecting"
      ) {
        return "no_op";
      }
      if (input.now.getTime() >= event.freezeRecoveryExpiresAt.getTime()) {
        await this.expireCandidateFreezeInTransaction(
          transaction,
          input.eventId,
          input.now,
        );
        return "expired";
      }
      await transaction
        .update(schema.publicGiveaways)
        .set({ state: "freezing", updatedAt: input.now })
        .where(eq(schema.publicGiveaways.eventId, input.eventId));
      if (input.enqueueJob !== false) {
        await this.enqueueInTransaction(
          transaction,
          {
            taskType: "freeze_favorite_candidates",
            entityId: input.eventId,
            secondaryId: snapshot.snapshotId,
          },
          input.now,
        );
      }
      return "resumed";
    });
  }

  private async expireCandidateFreezeInTransaction(
    transaction: PublicGiveawayDatabase,
    eventId: string,
    now: Date,
  ): Promise<boolean> {
    await transaction
      .update(schema.candidateSnapshots)
      .set({
        status: "failed",
        failureCode: "freeze_instance_unavailable",
      })
      .where(
        and(
          eq(schema.candidateSnapshots.eventId, eventId),
          eq(schema.candidateSnapshots.status, "collecting"),
        ),
      );
    const [event] = await transaction
      .update(schema.publicGiveaways)
      .set({
        state: "failed",
        failureCode: "freeze_instance_unavailable",
        updatedAt: now,
      })
      .where(
        and(
          eq(schema.publicGiveaways.eventId, eventId),
          inArray(schema.publicGiveaways.state, ["freezing", "freeze_delayed"]),
        ),
      )
      .returning({ eventId: schema.publicGiveaways.eventId });
    if (!event) return false;
    await transaction
      .update(schema.eventAuthorizations)
      .set({ credentialState: "cleanup_pending", revokedAt: now })
      .where(
        and(
          eq(schema.eventAuthorizations.eventId, eventId),
          eq(schema.eventAuthorizations.credentialState, "active"),
        ),
      );
    await this.enqueueInTransaction(
      transaction,
      { taskType: "cleanup_event_authorization", entityId: eventId },
      now,
    );
    await this.enqueueInTransaction(
      transaction,
      { taskType: "publish_failure_feedback", entityId: eventId },
      now,
    );
    return true;
  }

  async listEligibleCandidateInputs(snapshotId: string): Promise<
    {
      accountId: string;
      canonicalMaterial: string;
      displayAcct: string;
    }[]
  > {
    const rows = await this.database
      .select({
        accountId: schema.accounts.accountId,
        displayAcct: schema.accounts.acct,
        canonicalActorUri: schema.accounts.canonicalActorUri,
        instanceOrigin: schema.mastodonInstanceConnections.instanceOrigin,
        mastodonAccountId: schema.accountRepresentations.mastodonAccountId,
      })
      .from(schema.candidateObservations)
      .innerJoin(
        schema.accounts,
        eq(schema.candidateObservations.accountId, schema.accounts.accountId),
      )
      .innerJoin(
        schema.candidateSnapshots,
        eq(
          schema.candidateObservations.snapshotId,
          schema.candidateSnapshots.snapshotId,
        ),
      )
      .innerJoin(
        schema.eventAuthorizations,
        eq(
          schema.candidateSnapshots.eventId,
          schema.eventAuthorizations.eventId,
        ),
      )
      .innerJoin(
        schema.accountRepresentations,
        and(
          eq(
            schema.accountRepresentations.accountId,
            schema.accounts.accountId,
          ),
          eq(
            schema.accountRepresentations.instanceConnectionId,
            schema.eventAuthorizations.instanceConnectionId,
          ),
        ),
      )
      .innerJoin(
        schema.mastodonInstanceConnections,
        eq(
          schema.eventAuthorizations.instanceConnectionId,
          schema.mastodonInstanceConnections.instanceConnectionId,
        ),
      )
      .leftJoin(
        schema.candidateExclusions,
        and(
          eq(
            schema.candidateExclusions.snapshotId,
            schema.candidateObservations.snapshotId,
          ),
          eq(schema.candidateExclusions.accountId, schema.accounts.accountId),
        ),
      )
      .where(
        and(
          eq(schema.candidateObservations.snapshotId, snapshotId),
          isNull(schema.candidateExclusions.snapshotId),
        ),
      )
      .orderBy(
        asc(schema.mastodonInstanceConnections.instanceOrigin),
        asc(schema.accountRepresentations.mastodonAccountId),
      );
    return rows.map((row) => ({
      accountId: row.accountId,
      canonicalMaterial:
        row.canonicalActorUri ??
        `mastodon-account:${row.instanceOrigin}:${row.mastodonAccountId}`,
      displayAcct: row.displayAcct,
    }));
  }

  async completeCandidateSnapshot(input: {
    eventId: string;
    snapshotId: string;
    expectedCursor: string;
    candidates: {
      accountId: string;
      canonicalPosition: number;
      canonicalMaterial: string;
      displayAcct: string;
    }[];
    snapshotDigest: string;
    completedAt: Date;
  }): Promise<CandidateSnapshotRecord> {
    return this.database.transaction(async (transaction) => {
      const [snapshot] = await transaction
        .select()
        .from(schema.candidateSnapshots)
        .where(eq(schema.candidateSnapshots.snapshotId, input.snapshotId))
        .for("update")
        .limit(1);
      if (!snapshot || snapshot.eventId !== input.eventId) {
        throw new Error("CANDIDATE_SNAPSHOT_NOT_FOUND");
      }
      if (snapshot.status === "complete") {
        return snapshot;
      }
      if (
        snapshot.status !== "collecting" ||
        snapshot.collectionCursor !== input.expectedCursor
      ) {
        throw new Error("CANDIDATE_SNAPSHOT_NOT_READY");
      }

      if (input.candidates.length > 0) {
        await transaction.insert(schema.candidates).values(
          input.candidates.map((candidate) => ({
            ...candidate,
            snapshotId: input.snapshotId,
          })),
        );
      }
      const [completed] = await transaction
        .update(schema.candidateSnapshots)
        .set({
          collectionCursor: null,
          collectionCompletedAt: input.completedAt,
          candidateCount: input.candidates.length,
          snapshotDigest: input.snapshotDigest,
          status: "complete",
          failureCode: null,
        })
        .where(eq(schema.candidateSnapshots.snapshotId, input.snapshotId))
        .returning();
      if (!completed) {
        throw new Error("Candidate snapshot completion returned no row.");
      }
      await transaction
        .update(schema.publicGiveaways)
        .set({
          freezeCompletedAt: input.completedAt,
          updatedAt: input.completedAt,
        })
        .where(eq(schema.publicGiveaways.eventId, input.eventId));
      return completed;
    });
  }

  async failCandidateFreeze(input: {
    eventId: string;
    failureCode: string;
    now?: Date;
  }): Promise<boolean> {
    const now = input.now ?? new Date();
    return this.database.transaction(async (transaction) => {
      await transaction
        .update(schema.candidateSnapshots)
        .set({ status: "failed", failureCode: input.failureCode })
        .where(
          and(
            eq(schema.candidateSnapshots.eventId, input.eventId),
            eq(schema.candidateSnapshots.status, "collecting"),
          ),
        );
      const [event] = await transaction
        .update(schema.publicGiveaways)
        .set({
          state: "failed",
          failureCode: input.failureCode,
          updatedAt: now,
        })
        .where(
          and(
            eq(schema.publicGiveaways.eventId, input.eventId),
            inArray(schema.publicGiveaways.state, [
              "active",
              "freezing",
              "freeze_delayed",
            ]),
          ),
        )
        .returning({ eventId: schema.publicGiveaways.eventId });
      if (event) {
        await transaction
          .update(schema.eventAuthorizations)
          .set({ credentialState: "cleanup_pending", revokedAt: now })
          .where(
            and(
              eq(schema.eventAuthorizations.eventId, input.eventId),
              eq(schema.eventAuthorizations.credentialState, "active"),
            ),
          );
        await this.enqueueInTransaction(
          transaction,
          {
            taskType: "cleanup_event_authorization",
            entityId: input.eventId,
          },
          now,
        );
        await this.enqueueInTransaction(
          transaction,
          {
            taskType: "publish_failure_feedback",
            entityId: input.eventId,
          },
          now,
        );
      }
      return event !== undefined;
    });
  }

  async createCandidateSnapshot(
    input: typeof schema.candidateSnapshots.$inferInsert,
  ): Promise<CandidateSnapshotRecord> {
    const [snapshot] = await this.database
      .insert(schema.candidateSnapshots)
      .values(input)
      .returning();
    if (!snapshot) {
      throw new Error("Candidate snapshot insert returned no row.");
    }
    return snapshot;
  }

  async addCandidates(
    inputs: (typeof schema.candidates.$inferInsert)[],
  ): Promise<number> {
    if (inputs.length === 0) {
      return 0;
    }

    const rows = await this.database
      .insert(schema.candidates)
      .values(inputs)
      .onConflictDoNothing()
      .returning({ accountId: schema.candidates.accountId });
    return rows.length;
  }

  async createRandomnessRecord(
    input: typeof schema.randomnessRecords.$inferInsert,
  ): Promise<RandomnessRecord> {
    const [record] = await this.database
      .insert(schema.randomnessRecords)
      .values(input)
      .returning();
    if (!record) {
      throw new Error("Randomness insert returned no row.");
    }
    return record;
  }

  async findRandomnessRecord(
    eventId: string,
  ): Promise<RandomnessRecord | null> {
    const [record] = await this.database
      .select()
      .from(schema.randomnessRecords)
      .where(eq(schema.randomnessRecords.eventId, eventId))
      .limit(1);
    return record ?? null;
  }

  async lockPublicRandomness(input: {
    eventId: string;
    provider: string;
    round: string;
    lockedAt: Date;
    availableAt?: Date;
  }): Promise<RandomnessRecord> {
    return this.database.transaction(async (transaction) => {
      const [event] = await transaction
        .select()
        .from(schema.publicGiveaways)
        .where(eq(schema.publicGiveaways.eventId, input.eventId))
        .for("update")
        .limit(1);
      if (
        !event ||
        !["freezing", "awaiting_randomness"].includes(event.state)
      ) {
        throw new Error("EVENT_NOT_WAITING_FOR_RANDOMNESS");
      }
      const [existing] = await transaction
        .select()
        .from(schema.randomnessRecords)
        .where(eq(schema.randomnessRecords.eventId, input.eventId))
        .limit(1);
      if (existing) {
        return existing;
      }

      const [record] = await transaction
        .insert(schema.randomnessRecords)
        .values({
          eventId: input.eventId,
          required: true,
          provider: input.provider,
          round: input.round,
          lockedAt: input.lockedAt,
          status: "locked",
        })
        .returning();
      if (!record) {
        throw new Error("Randomness lock returned no row.");
      }
      await transaction
        .update(schema.publicGiveaways)
        .set({ state: "awaiting_randomness", updatedAt: input.lockedAt })
        .where(eq(schema.publicGiveaways.eventId, input.eventId));
      await this.enqueueInTransaction(
        transaction,
        {
          taskType: "wait_public_randomness",
          entityId: input.eventId,
        },
        input.availableAt ?? input.lockedAt,
      );
      return record;
    });
  }

  async listCandidates(snapshotId: string): Promise<CandidateRecord[]> {
    return this.database
      .select()
      .from(schema.candidates)
      .where(eq(schema.candidates.snapshotId, snapshotId))
      .orderBy(asc(schema.candidates.canonicalPosition));
  }

  async findWinnerResult(eventId: string): Promise<WinnerResultRecord | null> {
    const [result] = await this.database
      .select()
      .from(schema.winnerResults)
      .where(eq(schema.winnerResults.eventId, eventId))
      .limit(1);
    return result ?? null;
  }

  async listWinners(resultId: string): Promise<WinnerRecord[]> {
    return this.database
      .select()
      .from(schema.winners)
      .where(eq(schema.winners.resultId, resultId))
      .orderBy(asc(schema.winners.winnerPosition));
  }

  async recordWinnerResult(input: {
    eventId: string;
    snapshotId: string;
    randomnessId?: string;
    randomnessRound?: string;
    randomnessValue?: string;
    outcome: "no_winner" | "everyone_wins" | "selected_winners";
    winners: { accountId: string; winnerPosition: number }[];
    determinedAt: Date;
  }): Promise<WinnerResultRecord> {
    return this.database.transaction(async (transaction) => {
      const [event] = await transaction
        .select()
        .from(schema.publicGiveaways)
        .where(eq(schema.publicGiveaways.eventId, input.eventId))
        .for("update")
        .limit(1);
      if (
        !event ||
        !["freezing", "awaiting_randomness", "drawn"].includes(event.state)
      ) {
        throw new Error("EVENT_NOT_DRAWABLE");
      }
      const [existing] = await transaction
        .select()
        .from(schema.winnerResults)
        .where(eq(schema.winnerResults.eventId, input.eventId))
        .limit(1);
      if (existing) {
        return existing;
      }

      let randomnessId = input.randomnessId;
      if (randomnessId) {
        const [randomness] = await transaction
          .select()
          .from(schema.randomnessRecords)
          .where(eq(schema.randomnessRecords.randomnessId, randomnessId))
          .for("update")
          .limit(1);
        if (
          !randomness ||
          randomness.eventId !== input.eventId ||
          randomness.round !== input.randomnessRound ||
          !input.randomnessValue
        ) {
          throw new Error("RANDOMNESS_RECORD_MISMATCH");
        }
        if (randomness.value && randomness.value !== input.randomnessValue) {
          throw new Error("RANDOMNESS_VALUE_IMMUTABLE");
        }
        await transaction
          .update(schema.randomnessRecords)
          .set({
            value: randomness.value ?? input.randomnessValue,
            receivedAt: randomness.receivedAt ?? input.determinedAt,
            status: "available",
          })
          .where(eq(schema.randomnessRecords.randomnessId, randomnessId));
      } else {
        const [randomness] = await transaction
          .insert(schema.randomnessRecords)
          .values({
            eventId: input.eventId,
            required: false,
            status: "not_required",
          })
          .onConflictDoNothing({ target: schema.randomnessRecords.eventId })
          .returning();
        if (randomness) {
          randomnessId = randomness.randomnessId;
        } else {
          const [existingRandomness] = await transaction
            .select()
            .from(schema.randomnessRecords)
            .where(eq(schema.randomnessRecords.eventId, input.eventId))
            .limit(1);
          randomnessId = existingRandomness?.randomnessId;
        }
      }

      const [result] = await transaction
        .insert(schema.winnerResults)
        .values({
          eventId: input.eventId,
          snapshotId: input.snapshotId,
          randomnessId,
          outcome: input.outcome,
          winnerCount: input.winners.length,
          determinedAt: input.determinedAt,
        })
        .returning();
      if (!result) {
        throw new Error("Winner result insert returned no row.");
      }
      if (input.winners.length > 0) {
        await transaction.insert(schema.winners).values(
          input.winners.map((winner) => ({
            ...winner,
            resultId: result.resultId,
          })),
        );
      }
      await transaction
        .update(schema.publicGiveaways)
        .set({
          state: "drawn",
          failureCode: null,
          updatedAt: input.determinedAt,
        })
        .where(eq(schema.publicGiveaways.eventId, input.eventId));
      await this.enqueueInTransaction(
        transaction,
        {
          taskType: "publish_result_notification",
          entityId: input.eventId,
        },
        input.determinedAt,
      );
      return result;
    });
  }

  async markResultPublication(
    eventId: string,
    publicationId: string,
    now = new Date(),
  ): Promise<boolean> {
    return this.database.transaction(async (transaction) => {
      const [event] = await transaction
        .update(schema.publicGiveaways)
        .set({
          state: "result_published",
          resultPublicationId: publicationId,
          updatedAt: now,
        })
        .where(
          and(
            eq(schema.publicGiveaways.eventId, eventId),
            eq(schema.publicGiveaways.state, "drawn"),
          ),
        )
        .returning({ eventId: schema.publicGiveaways.eventId });
      if (event) {
        await transaction
          .update(schema.eventAuthorizations)
          .set({ credentialState: "cleanup_pending", revokedAt: now })
          .where(
            and(
              eq(schema.eventAuthorizations.eventId, eventId),
              eq(schema.eventAuthorizations.credentialState, "active"),
            ),
          );
        await this.enqueueInTransaction(
          transaction,
          {
            taskType: "cleanup_event_authorization",
            entityId: eventId,
          },
          now,
        );
      }
      return event !== undefined;
    });
  }

  async markResultPublicationFailed(
    eventId: string,
    publicationId: string,
    now = new Date(),
  ): Promise<boolean> {
    return this.database.transaction(async (transaction) => {
      const [event] = await transaction
        .update(schema.publicGiveaways)
        .set({
          resultPublicationId: publicationId,
          updatedAt: now,
        })
        .where(
          and(
            eq(schema.publicGiveaways.eventId, eventId),
            eq(schema.publicGiveaways.state, "drawn"),
          ),
        )
        .returning({ eventId: schema.publicGiveaways.eventId });
      if (event) {
        await transaction
          .update(schema.eventAuthorizations)
          .set({ credentialState: "cleanup_pending", revokedAt: now })
          .where(
            and(
              eq(schema.eventAuthorizations.eventId, eventId),
              eq(schema.eventAuthorizations.credentialState, "active"),
            ),
          );
        await this.enqueueInTransaction(
          transaction,
          {
            taskType: "cleanup_event_authorization",
            entityId: eventId,
          },
          now,
        );
      }
      return event !== undefined;
    });
  }

  async createWinnerResult(input: {
    result: typeof schema.winnerResults.$inferInsert;
    winners: { accountId: string; winnerPosition: number }[];
  }): Promise<WinnerResultRecord> {
    return this.database.transaction(async (transaction) => {
      const [result] = await transaction
        .insert(schema.winnerResults)
        .values(input.result)
        .returning();
      if (!result) {
        throw new Error("Winner result insert returned no row.");
      }

      if (input.winners.length > 0) {
        await transaction.insert(schema.winners).values(
          input.winners.map((winner) => ({
            ...winner,
            resultId: result.resultId,
          })),
        );
      }

      return result;
    });
  }

  async createPublication(
    input: typeof schema.botPublications.$inferInsert,
  ): Promise<BotPublicationRecord> {
    const [created] = await this.database
      .insert(schema.botPublications)
      .values(input)
      .onConflictDoNothing({ target: schema.botPublications.idempotencyKey })
      .returning();

    if (created) {
      return created;
    }

    const [existing] = await this.database
      .select()
      .from(schema.botPublications)
      .where(eq(schema.botPublications.idempotencyKey, input.idempotencyKey))
      .limit(1);
    if (!existing) {
      throw new Error("Publication conflict returned no existing row.");
    }
    return existing;
  }

  async findPublication(
    publicationId: string,
  ): Promise<BotPublicationRecord | null> {
    const [publication] = await this.database
      .select()
      .from(schema.botPublications)
      .where(eq(schema.botPublications.publicationId, publicationId))
      .limit(1);
    return publication ?? null;
  }

  async findPublicationForInboundNotification(
    inboundNotificationId: string,
  ): Promise<BotPublicationRecord | null> {
    const [publication] = await this.database
      .select()
      .from(schema.botPublications)
      .where(
        eq(schema.botPublications.inboundNotificationId, inboundNotificationId),
      )
      .limit(1);
    return publication ?? null;
  }

  async prepareBotPublicationAttempt(input: {
    publicationId: string;
    contentFingerprint: string;
    now?: Date;
  }): Promise<BotPublicationRecord | null> {
    if (input.contentFingerprint.length === 0) {
      throw new Error("PUBLICATION_FINGERPRINT_INVALID");
    }
    const now = input.now ?? new Date();
    return this.database.transaction(async (transaction) => {
      await takeIdentityLocks(transaction, [
        `bot-publication:${input.publicationId}`,
      ]);
      const [publication] = await transaction
        .select()
        .from(schema.botPublications)
        .where(eq(schema.botPublications.publicationId, input.publicationId))
        .for("update")
        .limit(1);
      if (!publication) return null;
      if (
        publication.state === "published" ||
        publication.state === "permanent_failed"
      ) {
        return publication;
      }
      if (
        publication.contentFingerprint &&
        publication.contentFingerprint !== input.contentFingerprint
      ) {
        throw new Error("PUBLICATION_FINGERPRINT_MISMATCH");
      }
      const [attempting] = await transaction
        .update(schema.botPublications)
        .set({
          contentFingerprint: input.contentFingerprint,
          state: "attempting",
          firstAttemptAt: publication.firstAttemptAt ?? now,
          lastAttemptAt: now,
          attemptCount: sql`${schema.botPublications.attemptCount} + 1`,
          lastErrorCode: null,
          updatedAt: now,
        })
        .where(eq(schema.botPublications.publicationId, input.publicationId))
        .returning();
      return attempting ?? null;
    });
  }

  async markBotPublicationAmbiguous(input: {
    publicationId: string;
    errorCode: string;
    now?: Date;
  }): Promise<BotPublicationRecord | null> {
    return this.transitionRecoverablePublication({
      ...input,
      state: "ambiguous",
    });
  }

  async markBotPublicationDeferred(input: {
    publicationId: string;
    errorCode: string;
    now?: Date;
  }): Promise<BotPublicationRecord | null> {
    return this.transitionRecoverablePublication({
      ...input,
      state: "deferred",
    });
  }

  private async transitionRecoverablePublication(input: {
    publicationId: string;
    errorCode: string;
    state: "ambiguous" | "deferred";
    now?: Date;
  }): Promise<BotPublicationRecord | null> {
    const [publication] = await this.database
      .update(schema.botPublications)
      .set({
        state: input.state,
        lastErrorCode: input.errorCode,
        updatedAt: input.now ?? new Date(),
      })
      .where(
        and(
          eq(schema.botPublications.publicationId, input.publicationId),
          inArray(schema.botPublications.state, [
            "pending",
            "attempting",
            "ambiguous",
            "deferred",
          ]),
        ),
      )
      .returning();
    return publication ?? this.findPublication(input.publicationId);
  }

  async markBotPublicationPermanentFailed(input: {
    publicationId: string;
    errorCode: string;
    now?: Date;
  }): Promise<BotPublicationRecord | null> {
    const now = input.now ?? new Date();
    return this.database.transaction(async (transaction) => {
      await takeIdentityLocks(transaction, [
        `bot-publication:${input.publicationId}`,
      ]);
      const [publication] = await transaction
        .update(schema.botPublications)
        .set({
          state: "permanent_failed",
          lastErrorCode: input.errorCode,
          permanentFailedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(schema.botPublications.publicationId, input.publicationId),
            sql`${schema.botPublications.state} <> 'published'`,
          ),
        )
        .returning();
      if (!publication) {
        const [existing] = await transaction
          .select()
          .from(schema.botPublications)
          .where(eq(schema.botPublications.publicationId, input.publicationId))
          .limit(1);
        return existing ?? null;
      }

      if (
        publication.kind === "creation_link" ||
        publication.kind === "unsupported_feedback"
      ) {
        let inboundNotificationId = publication.inboundNotificationId;
        if (!inboundNotificationId && publication.kind === "creation_link") {
          const [receipt] = await transaction
            .select({
              inboundNotificationId:
                schema.inboundNotifications.inboundNotificationId,
            })
            .from(schema.creationLinks)
            .innerJoin(
              schema.inboundNotifications,
              eq(
                schema.creationLinks.targetPostId,
                schema.inboundNotifications.targetPostId,
              ),
            )
            .where(
              eq(
                schema.creationLinks.deliveryPublicationId,
                publication.publicationId,
              ),
            )
            .limit(1);
          inboundNotificationId = receipt?.inboundNotificationId ?? null;
        }
        if (inboundNotificationId) {
          await transaction
            .update(schema.inboundNotifications)
            .set({
              processingState: "failed",
              reasonCode: "bot_publication_permanent_failure",
              lastFailureCode: input.errorCode,
              processedAt: now,
            })
            .where(
              eq(
                schema.inboundNotifications.inboundNotificationId,
                inboundNotificationId,
              ),
            );
        }
      }

      return publication;
    });
  }

  async acceptBotPublication(input: {
    publicationId: string;
    mastodonStatusId: string;
    mastodonStatusUrl: string | null;
    acceptedAt: Date;
    reconciledAt?: Date | null;
    creationLinkValiditySeconds: number;
  }): Promise<BotPublicationRecord | null> {
    if (
      !Number.isSafeInteger(input.creationLinkValiditySeconds) ||
      input.creationLinkValiditySeconds <= 0
    ) {
      throw new Error("CREATION_LINK_VALIDITY_INVALID");
    }
    return this.database.transaction(async (transaction) => {
      await takeIdentityLocks(transaction, [
        `bot-publication:${input.publicationId}`,
      ]);
      const [publication] = await transaction
        .select()
        .from(schema.botPublications)
        .where(eq(schema.botPublications.publicationId, input.publicationId))
        .for("update")
        .limit(1);
      if (!publication) return null;
      if (publication.state === "permanent_failed") return publication;
      if (publication.state === "published") {
        if (
          publication.mastodonStatusId !== input.mastodonStatusId ||
          publication.acceptedAt?.getTime() !== input.acceptedAt.getTime()
        ) {
          throw new Error("PUBLICATION_ACCEPTANCE_CONFLICT");
        }
        return publication;
      }

      const now = input.reconciledAt ?? input.acceptedAt;
      const [accepted] = await transaction
        .update(schema.botPublications)
        .set({
          state: "published",
          mastodonStatusId: input.mastodonStatusId,
          mastodonStatusUrl: input.mastodonStatusUrl,
          acceptedAt: input.acceptedAt,
          reconciledAt: input.reconciledAt ?? null,
          lastErrorCode: null,
          updatedAt: now,
        })
        .where(eq(schema.botPublications.publicationId, input.publicationId))
        .returning();
      if (!accepted) {
        throw new Error("Publication acceptance returned no row.");
      }

      if (publication.kind === "creation_link") {
        const [link] = await transaction
          .select()
          .from(schema.creationLinks)
          .where(
            eq(
              schema.creationLinks.deliveryPublicationId,
              publication.publicationId,
            ),
          )
          .for("update")
          .limit(1);
        if (!link) {
          throw new Error("CREATION_LINK_DELIVERY_BINDING_MISSING");
        }
        const expiresAt = new Date(
          input.acceptedAt.getTime() +
            input.creationLinkValiditySeconds * 1_000,
        );
        if (link.deliveredAt) {
          if (
            link.deliveredAt.getTime() !== input.acceptedAt.getTime() ||
            link.validitySecondsApplied !== input.creationLinkValiditySeconds ||
            link.expiresAt?.getTime() !== expiresAt.getTime()
          ) {
            throw new Error("CREATION_LINK_DELIVERY_CONFLICT");
          }
        } else {
          await transaction
            .update(schema.creationLinks)
            .set({
              deliveredAt: input.acceptedAt,
              validitySecondsApplied: input.creationLinkValiditySeconds,
              expiresAt,
            })
            .where(
              eq(schema.creationLinks.creationLinkId, link.creationLinkId),
            );
        }
      }
      return accepted;
    });
  }

  async markBotPublicationReconciled(input: {
    publicationId: string;
    now?: Date;
  }): Promise<void> {
    await this.database
      .update(schema.botPublications)
      .set({
        reconciledAt: input.now ?? new Date(),
        updatedAt: input.now ?? new Date(),
      })
      .where(eq(schema.botPublications.publicationId, input.publicationId));
  }

  async markPublicationPublished(input: {
    publicationId: string;
    mastodonStatusId: string;
    mastodonStatusUrl: string | null;
    now?: Date;
  }): Promise<BotPublicationRecord | null> {
    const now = input.now ?? new Date();
    const [publication] = await this.database
      .update(schema.botPublications)
      .set({
        state: "published",
        mastodonStatusId: input.mastodonStatusId,
        mastodonStatusUrl: input.mastodonStatusUrl,
        acceptedAt: now,
        updatedAt: now,
      })
      .where(eq(schema.botPublications.publicationId, input.publicationId))
      .returning();
    return publication ?? null;
  }

  async markPublicationFailed(input: {
    publicationId: string;
    errorCode: string;
    now?: Date;
  }): Promise<BotPublicationRecord | null> {
    const now = input.now ?? new Date();
    const [publication] = await this.database
      .update(schema.botPublications)
      .set({
        state: "permanent_failed",
        lastErrorCode: input.errorCode,
        permanentFailedAt: now,
        updatedAt: now,
      })
      .where(eq(schema.botPublications.publicationId, input.publicationId))
      .returning();
    return publication ?? null;
  }

  async enqueueJob(input: {
    taskType: JobTaskType;
    entityId: string;
    secondaryId?: string;
    startAfter?: Date;
  }): Promise<string> {
    return this.database.transaction((transaction) =>
      this.enqueueInTransaction(
        transaction,
        {
          taskType: input.taskType,
          entityId: input.entityId,
          ...(input.secondaryId ? { secondaryId: input.secondaryId } : {}),
        },
        input.startAfter,
      ),
    );
  }
}

export function calculateRecoveryProbeAt(input: {
  readonly now: Date;
  readonly failureCount: number;
  readonly retryAfterAt?: Date | null;
  readonly random?: () => number;
}): Date {
  const capMilliseconds = Math.min(
    120_000,
    30_000 * 2 ** Math.max(0, input.failureCount - 1),
  );
  const jitterMilliseconds =
    capMilliseconds === 30_000
      ? 30_000
      : 30_000 +
        Math.floor(
          (input.random?.() ?? Math.random()) * (capMilliseconds - 30_000),
        );
  const backoffAt = new Date(input.now.getTime() + jitterMilliseconds);
  return input.retryAfterAt && input.retryAfterAt > backoffAt
    ? input.retryAfterAt
    : backoffAt;
}

function assertConnectionCredentialBoundary(
  input: typeof schema.mastodonInstanceConnections.$inferInsert,
): void {
  if (
    input.credentialSource === "configured" &&
    (input.clientId != null || input.encryptedClientSecret != null)
  ) {
    throw new Error(
      "Configured Mastodon connection credentials must remain environment-owned.",
    );
  }
  if (
    input.credentialSource === "dynamic" &&
    (!input.clientId || !input.encryptedClientSecret)
  ) {
    throw new Error(
      "Dynamic Mastodon connection credentials must be persisted encrypted.",
    );
  }
}

function isNonterminalNotificationState(
  state: InboundNotificationRecord["processingState"],
): state is "received" | "processing" | "deferred" {
  return state === "received" || state === "processing" || state === "deferred";
}

function isTargetVisibility(
  visibility: string,
): visibility is "public" | "unlisted" | "private" | "direct" {
  return (
    visibility === "public" ||
    visibility === "unlisted" ||
    visibility === "private" ||
    visibility === "direct"
  );
}

function snapshotAccount(
  account: AccountRecord,
  mastodonAccountId: string,
  instanceOrigin: string,
): NotificationSnapshotAccount {
  const acctWithoutDomain = account.acct.replace(/^@+/, "");
  return {
    mastodonAccountId,
    canonicalActorUri: account.canonicalActorUri,
    username: acctWithoutDomain.split("@")[0] ?? acctWithoutDomain,
    acct: account.acct,
    displayName: "",
    url: account.url,
    instanceOrigin,
  };
}

async function takeIdentityLocks(
  transaction: Pick<PublicGiveawayDatabase, "execute">,
  keys: readonly string[],
): Promise<void> {
  for (const key of [...new Set(keys)].sort()) {
    await transaction.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`,
    );
  }
}

async function countCandidateObservations(
  database: PublicGiveawayDatabase,
  snapshotId: string,
): Promise<number> {
  const [row] = await database
    .select({ value: count() })
    .from(schema.candidateObservations)
    .where(eq(schema.candidateObservations.snapshotId, snapshotId));
  return row?.value ?? 0;
}

async function countEligibleCandidateObservations(
  database: PublicGiveawayDatabase,
  snapshotId: string,
): Promise<number> {
  const [row] = await database
    .select({ value: count() })
    .from(schema.candidateObservations)
    .leftJoin(
      schema.candidateExclusions,
      and(
        eq(
          schema.candidateExclusions.snapshotId,
          schema.candidateObservations.snapshotId,
        ),
        eq(
          schema.candidateExclusions.accountId,
          schema.candidateObservations.accountId,
        ),
      ),
    )
    .where(
      and(
        eq(schema.candidateObservations.snapshotId, snapshotId),
        isNull(schema.candidateExclusions.accountId),
      ),
    );
  return row?.value ?? 0;
}
