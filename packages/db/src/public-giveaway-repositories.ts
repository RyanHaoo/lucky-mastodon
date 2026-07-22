import {
  and,
  asc,
  count,
  eq,
  gt,
  inArray,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import * as schema from "./schema.js";

export type PublicGiveawayDatabase = NodePgDatabase<typeof schema>;
export type AccountRecord = typeof schema.accounts.$inferSelect;
export type TargetPostRecord = typeof schema.targetPosts.$inferSelect;
export type CreationLinkRecord = typeof schema.creationLinks.$inferSelect;
export type WebSessionRecord = typeof schema.webSessions.$inferSelect;
export type PublicGiveawayRecord = typeof schema.publicGiveaways.$inferSelect;
export type CandidateSnapshotRecord =
  typeof schema.candidateSnapshots.$inferSelect;
export type CandidateRecord = typeof schema.candidates.$inferSelect;
export type RandomnessRecord = typeof schema.randomnessRecords.$inferSelect;
export type WinnerResultRecord = typeof schema.winnerResults.$inferSelect;
export type WinnerRecord = typeof schema.winners.$inferSelect;
export type EventAuthorizationRecord =
  typeof schema.eventAuthorizations.$inferSelect;
export type RemoteOauthRegistrationRecord =
  typeof schema.remoteOauthRegistrations.$inferSelect;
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
  constructor(private readonly database: PublicGiveawayDatabase) {}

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
  ): Promise<AccountIdentityUpsertResult> {
    if (input.mastodonAccountId.length === 0) {
      throw new Error("Mastodon account ID must not be empty.");
    }
    const observedAt = input.observedAt ?? new Date();
    return this.database.transaction(async (transaction) => {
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
            instanceOrigin: connection.instanceOrigin,
            mastodonAccountId: input.mastodonAccountId,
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
    });
  }

  async upsertTargetPostIdentity(
    input: UpsertTargetPostIdentityInput,
  ): Promise<TargetPostIdentityUpsertResult> {
    if (input.mastodonStatusId.length === 0) {
      throw new Error("Mastodon status ID must not be empty.");
    }
    const observedAt = input.observedAt ?? new Date();
    return this.database.transaction(async (transaction) => {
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
            instanceOrigin: connection.instanceOrigin,
            mastodonStatusId: input.mastodonStatusId,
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
    });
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

  async upsertAccount(
    input: typeof schema.accounts.$inferInsert,
  ): Promise<AccountRecord> {
    if (input.canonicalActorUri) {
      const [canonicalAccount] = await this.database
        .select()
        .from(schema.accounts)
        .where(eq(schema.accounts.canonicalActorUri, input.canonicalActorUri))
        .limit(1);
      if (canonicalAccount) {
        const [updated] = await this.database
          .update(schema.accounts)
          .set({
            acct: input.acct,
            homeInstanceOrigin: sql`COALESCE(${schema.accounts.homeInstanceOrigin}, ${input.homeInstanceOrigin ?? null})`,
            homeMastodonAccountId: sql`COALESCE(${schema.accounts.homeMastodonAccountId}, ${input.homeMastodonAccountId ?? null})`,
            lastSeenAt: input.lastSeenAt ?? new Date(),
            url: input.url,
          })
          .where(eq(schema.accounts.accountId, canonicalAccount.accountId))
          .returning();
        if (!updated) {
          throw new Error("Canonical account update returned no row.");
        }
        return updated;
      }
    }
    const [account] = await this.database
      .insert(schema.accounts)
      .values(input)
      .onConflictDoUpdate({
        target: [
          schema.accounts.instanceOrigin,
          schema.accounts.mastodonAccountId,
        ],
        set: {
          acct: input.acct,
          canonicalActorUri: sql`COALESCE(${schema.accounts.canonicalActorUri}, ${input.canonicalActorUri ?? null})`,
          homeInstanceOrigin: sql`COALESCE(${schema.accounts.homeInstanceOrigin}, ${input.homeInstanceOrigin ?? null})`,
          homeMastodonAccountId: sql`COALESCE(${schema.accounts.homeMastodonAccountId}, ${input.homeMastodonAccountId ?? null})`,
          lastSeenAt: input.lastSeenAt ?? new Date(),
          url: input.url,
        },
      })
      .returning();

    if (!account) {
      throw new Error("Account upsert returned no row.");
    }

    if (
      (input.canonicalActorUri !== undefined &&
        input.canonicalActorUri !== null &&
        account.canonicalActorUri !== input.canonicalActorUri) ||
      (input.homeInstanceOrigin !== undefined &&
        input.homeInstanceOrigin !== null &&
        account.homeInstanceOrigin !== input.homeInstanceOrigin) ||
      (input.homeMastodonAccountId !== undefined &&
        input.homeMastodonAccountId !== null &&
        account.homeMastodonAccountId !== input.homeMastodonAccountId)
    ) {
      throw new Error("Account canonical identity cannot be rebound.");
    }

    return account;
  }

  async findAccount(accountId: string): Promise<AccountRecord | null> {
    const [account] = await this.database
      .select()
      .from(schema.accounts)
      .where(eq(schema.accounts.accountId, accountId))
      .limit(1);
    return account ?? null;
  }

  async upsertTargetPost(
    input: typeof schema.targetPosts.$inferInsert,
  ): Promise<TargetPostRecord> {
    if (input.canonicalStatusUri) {
      const [canonicalTarget] = await this.database
        .select()
        .from(schema.targetPosts)
        .where(
          eq(schema.targetPosts.canonicalStatusUri, input.canonicalStatusUri),
        )
        .limit(1);
      if (canonicalTarget) {
        if (canonicalTarget.authorAccountId !== input.authorAccountId) {
          throw new Error("Target post canonical author cannot be rebound.");
        }
        const [updated] = await this.database
          .update(schema.targetPosts)
          .set({
            homeInstanceOrigin: sql`COALESCE(${schema.targetPosts.homeInstanceOrigin}, ${input.homeInstanceOrigin ?? null})`,
            homeMastodonStatusId: sql`COALESCE(${schema.targetPosts.homeMastodonStatusId}, ${input.homeMastodonStatusId ?? null})`,
            observedAt: input.observedAt ?? new Date(),
          })
          .where(
            eq(schema.targetPosts.targetPostId, canonicalTarget.targetPostId),
          )
          .returning();
        if (!updated) {
          throw new Error("Canonical target update returned no row.");
        }
        return updated;
      }
    }
    const [targetPost] = await this.database
      .insert(schema.targetPosts)
      .values(input)
      .onConflictDoUpdate({
        target: [
          schema.targetPosts.instanceOrigin,
          schema.targetPosts.mastodonStatusId,
        ],
        set: {
          canonicalStatusUri: sql`COALESCE(${schema.targetPosts.canonicalStatusUri}, ${input.canonicalStatusUri ?? null})`,
          contentSnapshot: input.contentSnapshot,
          contentWarningSnapshot: input.contentWarningSnapshot,
          homeInstanceOrigin: sql`COALESCE(${schema.targetPosts.homeInstanceOrigin}, ${input.homeInstanceOrigin ?? null})`,
          homeMastodonStatusId: sql`COALESCE(${schema.targetPosts.homeMastodonStatusId}, ${input.homeMastodonStatusId ?? null})`,
          publishedAt: input.publishedAt,
          url: input.url,
          visibility: input.visibility,
        },
      })
      .returning();

    if (!targetPost) {
      throw new Error("Target post upsert returned no row.");
    }

    if (
      (input.canonicalStatusUri !== undefined &&
        input.canonicalStatusUri !== null &&
        targetPost.canonicalStatusUri !== input.canonicalStatusUri) ||
      (input.homeInstanceOrigin !== undefined &&
        input.homeInstanceOrigin !== null &&
        targetPost.homeInstanceOrigin !== input.homeInstanceOrigin) ||
      (input.homeMastodonStatusId !== undefined &&
        input.homeMastodonStatusId !== null &&
        targetPost.homeMastodonStatusId !== input.homeMastodonStatusId)
    ) {
      throw new Error("Target post canonical identity cannot be rebound.");
    }

    return targetPost;
  }

  async findTargetPost(targetPostId: string): Promise<TargetPostRecord | null> {
    const [targetPost] = await this.database
      .select()
      .from(schema.targetPosts)
      .where(eq(schema.targetPosts.targetPostId, targetPostId))
      .limit(1);
    return targetPost ?? null;
  }

  async bindRemoteResolvedIdentity(input: {
    accountId: string;
    targetPostId: string;
    homeInstanceOrigin: string;
    homeMastodonAccountId: string;
    homeMastodonStatusId: string;
  }): Promise<boolean> {
    return this.database.transaction(async (transaction) => {
      const [account] = await transaction
        .update(schema.accounts)
        .set({
          homeInstanceOrigin: input.homeInstanceOrigin,
          homeMastodonAccountId: input.homeMastodonAccountId,
        })
        .where(
          and(
            eq(schema.accounts.accountId, input.accountId),
            or(
              isNull(schema.accounts.homeMastodonAccountId),
              eq(
                schema.accounts.homeMastodonAccountId,
                input.homeMastodonAccountId,
              ),
            ),
          ),
        )
        .returning({ accountId: schema.accounts.accountId });
      const [target] = await transaction
        .update(schema.targetPosts)
        .set({
          homeInstanceOrigin: input.homeInstanceOrigin,
          homeMastodonStatusId: input.homeMastodonStatusId,
        })
        .where(
          and(
            eq(schema.targetPosts.targetPostId, input.targetPostId),
            eq(schema.targetPosts.authorAccountId, input.accountId),
            or(
              isNull(schema.targetPosts.homeMastodonStatusId),
              eq(
                schema.targetPosts.homeMastodonStatusId,
                input.homeMastodonStatusId,
              ),
            ),
          ),
        )
        .returning({ targetPostId: schema.targetPosts.targetPostId });
      if (!account || !target) {
        throw new Error("Remote identity cannot be rebound.");
      }
      return true;
    });
  }

  async createOrGetRemoteOauthRegistration(
    input: typeof schema.remoteOauthRegistrations.$inferInsert,
  ): Promise<RemoteOauthRegistrationRecord> {
    const [created] = await this.database
      .insert(schema.remoteOauthRegistrations)
      .values(input)
      .onConflictDoNothing({
        target: schema.remoteOauthRegistrations.registrationKey,
      })
      .returning();
    if (created) {
      return created;
    }
    const [existing] = await this.database
      .select()
      .from(schema.remoteOauthRegistrations)
      .where(
        eq(
          schema.remoteOauthRegistrations.registrationKey,
          input.registrationKey,
        ),
      )
      .limit(1);
    if (!existing) {
      throw new Error("Remote registration conflict returned no row.");
    }
    return existing;
  }

  async findRemoteOauthRegistration(
    registrationId: string,
  ): Promise<RemoteOauthRegistrationRecord | null> {
    const [registration] = await this.database
      .select()
      .from(schema.remoteOauthRegistrations)
      .where(eq(schema.remoteOauthRegistrations.registrationId, registrationId))
      .limit(1);
    return registration ?? null;
  }

  async findRemoteOauthRegistrationByKey(
    registrationKey: string,
  ): Promise<RemoteOauthRegistrationRecord | null> {
    const [registration] = await this.database
      .select()
      .from(schema.remoteOauthRegistrations)
      .where(
        eq(schema.remoteOauthRegistrations.registrationKey, registrationKey),
      )
      .limit(1);
    return registration ?? null;
  }

  async invalidateRemoteOauthRegistration(input: {
    registrationId: string;
    failureCode: string;
    invalidatedAt: Date;
  }): Promise<void> {
    await this.database
      .update(schema.remoteOauthRegistrations)
      .set({
        status: "invalid",
        invalidatedAt: input.invalidatedAt,
        lastFailureCode: input.failureCode,
      })
      .where(
        eq(
          schema.remoteOauthRegistrations.registrationId,
          input.registrationId,
        ),
      );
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

  async createCreationLink(
    input: typeof schema.creationLinks.$inferInsert,
  ): Promise<CreationLinkRecord> {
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
        .values(input)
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
        existing.instanceConnectionId !== input.instanceConnectionId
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
    eligibilityRule: "favorite_only";
    scopeSet?: string[] | null;
    encryptedCredential?: string | null;
    instanceOrigin?: string | null;
    oauthRegistrationId?: string | null;
    closeTaskIdempotencyKey: string;
    eventPublicationTaskIdempotencyKey: string;
    now: Date;
  }): Promise<CreateEventWithAuthorizationResult> {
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
        return { kind: "already_created", event: existingEvent };
      }

      if (link.expiresAt.getTime() <= input.now.getTime()) {
        throw new Error("CREATION_LINK_INVALID");
      }
      if (
        !input.encryptedCredential ||
        !input.scopeSet ||
        input.scopeSet.length === 0
      ) {
        throw new Error("CREATION_AUTHORIZATION_REQUIRED");
      }

      if (link.instanceConnectionId !== input.instanceConnectionId) {
        throw new Error("CREATION_AUTHORIZATION_BINDING_INVALID");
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
      const authorizationOrigin = connection.instanceOrigin;
      if (
        !organizerRepresentation ||
        !targetRepresentation ||
        (input.instanceOrigin && input.instanceOrigin !== authorizationOrigin)
      ) {
        throw new Error("CREATION_AUTHORIZATION_BINDING_INVALID");
      }
      if (link.oauthRegistrationId) {
        const [registration] = await transaction
          .select()
          .from(schema.remoteOauthRegistrations)
          .where(
            eq(
              schema.remoteOauthRegistrations.registrationId,
              link.oauthRegistrationId,
            ),
          )
          .limit(1);
        if (
          input.oauthRegistrationId !== link.oauthRegistrationId ||
          !registration ||
          registration.status !== "active" ||
          registration.instanceOrigin !== authorizationOrigin
        ) {
          throw new Error("CREATION_AUTHORIZATION_BINDING_INVALID");
        }
      } else if (input.oauthRegistrationId) {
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
          eligibilityRule: input.eligibilityRule,
        })
        .returning();

      if (!event) {
        throw new Error("Event insert returned no row.");
      }

      await transaction.insert(schema.eventAuthorizations).values({
        eventId: event.eventId,
        organizerAccountId: event.organizerAccountId,
        instanceConnectionId: connection.instanceConnectionId,
        instanceOrigin: authorizationOrigin,
        oauthRegistrationId: input.oauthRegistrationId ?? null,
        scopeSet: input.scopeSet,
        encryptedCredential: input.encryptedCredential,
      });

      await transaction
        .update(schema.creationLinks)
        .set({ usedAt: input.now })
        .where(eq(schema.creationLinks.creationLinkId, link.creationLinkId));

      await transaction.insert(schema.durableTasks).values({
        taskType: "close_public_giveaway",
        idempotencyKey: input.closeTaskIdempotencyKey,
        payload: { eventId: event.eventId },
        runAt: input.deadlineAt,
      });

      if (
        link.oauthRegistrationId &&
        input.deadlineAt.getTime() - input.now.getTime() >= 24 * 60 * 60 * 1_000
      ) {
        await transaction.insert(schema.durableTasks).values({
          taskType: "check_event_authorization",
          idempotencyKey: `check_event_authorization:${event.eventId}`,
          payload: { eventId: event.eventId },
          runAt: new Date(input.deadlineAt.getTime() - 24 * 60 * 60 * 1_000),
        });
      }

      await transaction.insert(schema.durableTasks).values({
        taskType: "publish_event_notification",
        idempotencyKey: input.eventPublicationTaskIdempotencyKey,
        payload: { eventId: event.eventId },
        runAt: input.now,
      });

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
        await transaction
          .insert(schema.durableTasks)
          .values({
            taskType: "cleanup_event_authorization",
            idempotencyKey: `cleanup_event_authorization:${eventId}`,
            payload: { eventId },
            runAt: now,
          })
          .onConflictDoNothing({ target: schema.durableTasks.idempotencyKey });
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
      if (created && input.publicationTaskRunAt) {
        await transaction.insert(schema.durableTasks).values({
          taskType: "publish_authorization_renewal",
          idempotencyKey: `publish_authorization_renewal:${link.renewalLinkId}`,
          payload: { renewalLinkId: link.renewalLinkId },
          runAt: input.publicationTaskRunAt,
        });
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
    const [event, authorization, organizer, registration] = await Promise.all([
      this.findEvent(link.eventId),
      this.findEventAuthorization(link.eventId),
      this.findAccount(link.organizerAccountId),
      link.oauthRegistrationId
        ? this.findRemoteOauthRegistration(link.oauthRegistrationId)
        : Promise.resolve(null),
    ]);
    if (!event || !authorization || !organizer) return null;
    return { link, event, authorization, organizer, registration };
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
    oauthRegistrationId: string | null;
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
        link.oauthRegistrationId !== input.oauthRegistrationId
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
            input.oauthRegistrationId === null
              ? isNull(schema.eventAuthorizations.oauthRegistrationId)
              : eq(
                  schema.eventAuthorizations.oauthRegistrationId,
                  input.oauthRegistrationId,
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

      if (event.state === "active") {
        await transaction
          .update(schema.publicGiveaways)
          .set({ state: "freezing", updatedAt: input.now })
          .where(eq(schema.publicGiveaways.eventId, input.eventId));
      }
      await transaction
        .insert(schema.durableTasks)
        .values({
          taskType: "freeze_favorite_candidates",
          idempotencyKey: `freeze_favorite_candidates:${snapshot.snapshotId}:${input.initialCursor}`,
          payload: { eventId: input.eventId, snapshotId: snapshot.snapshotId },
          runAt: input.now,
        })
        .onConflictDoNothing({ target: schema.durableTasks.idempotencyKey });
      return snapshot;
    });
  }

  async persistFreezePage(input: {
    snapshotId: string;
    expectedCursor: string;
    nextCursor: string;
    blockedMastodonAccountIds: string[];
    blockedCanonicalActorUris?: string[];
    candidateAccountIds: string[];
    now: Date;
  }): Promise<{ applied: boolean; observationCount: number }> {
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
        };
      }

      const exclusions = new Map<
        string,
        { mastodonAccountId: string; canonicalActorUri: string | null }
      >();
      for (const mastodonAccountId of input.blockedMastodonAccountIds) {
        exclusions.set(`local:${mastodonAccountId}`, {
          mastodonAccountId,
          canonicalActorUri: null,
        });
      }
      for (const canonicalActorUri of input.blockedCanonicalActorUris ?? []) {
        exclusions.set(`actor:${canonicalActorUri}`, {
          mastodonAccountId: canonicalActorUri,
          canonicalActorUri,
        });
      }
      if (exclusions.size > 0) {
        await transaction
          .insert(schema.candidateExclusions)
          .values(
            [...exclusions.values()].map((exclusion) => ({
              snapshotId: input.snapshotId,
              ...exclusion,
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

      const taskType =
        input.nextCursor === "ready"
          ? "finalize_public_giveaway_snapshot"
          : "freeze_favorite_candidates";
      await transaction
        .insert(schema.durableTasks)
        .values({
          taskType,
          idempotencyKey: `${taskType}:${snapshot.eventId}:${input.nextCursor}`,
          payload: {
            eventId: snapshot.eventId,
            snapshotId: input.snapshotId,
          },
          runAt: input.now,
        })
        .onConflictDoNothing({ target: schema.durableTasks.idempotencyKey });

      return {
        applied: true,
        observationCount: await countCandidateObservations(
          transaction,
          input.snapshotId,
        ),
      };
    });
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
        instanceOrigin: schema.accounts.instanceOrigin,
        mastodonAccountId: schema.accounts.mastodonAccountId,
        canonicalActorUri: schema.accounts.canonicalActorUri,
      })
      .from(schema.candidateObservations)
      .innerJoin(
        schema.accounts,
        eq(schema.candidateObservations.accountId, schema.accounts.accountId),
      )
      .leftJoin(
        schema.candidateExclusions,
        and(
          eq(
            schema.candidateExclusions.snapshotId,
            schema.candidateObservations.snapshotId,
          ),
          or(
            and(
              eq(
                schema.candidateExclusions.canonicalActorUri,
                schema.accounts.canonicalActorUri,
              ),
              sql`${schema.accounts.canonicalActorUri} IS NOT NULL`,
            ),
            and(
              isNull(schema.candidateExclusions.canonicalActorUri),
              eq(
                schema.candidateExclusions.mastodonAccountId,
                schema.accounts.mastodonAccountId,
              ),
            ),
          ),
        ),
      )
      .where(
        and(
          eq(schema.candidateObservations.snapshotId, snapshotId),
          isNull(schema.candidateExclusions.snapshotId),
        ),
      )
      .orderBy(
        asc(schema.accounts.instanceOrigin),
        asc(schema.accounts.mastodonAccountId),
      );
    return rows.map((row) => ({
      accountId: row.accountId,
      canonicalMaterial:
        row.canonicalActorUri ??
        `${row.instanceOrigin}\n${row.mastodonAccountId}`,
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
            inArray(schema.publicGiveaways.state, ["active", "freezing"]),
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
        await transaction
          .insert(schema.durableTasks)
          .values({
            taskType: "cleanup_event_authorization",
            idempotencyKey: `cleanup_event_authorization:${input.eventId}`,
            payload: { eventId: input.eventId },
            runAt: now,
          })
          .onConflictDoNothing({ target: schema.durableTasks.idempotencyKey });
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
      await transaction
        .insert(schema.durableTasks)
        .values({
          taskType: "wait_public_randomness",
          idempotencyKey: `wait_public_randomness:${input.eventId}:${input.round}`,
          payload: { eventId: input.eventId },
          runAt: input.availableAt ?? input.lockedAt,
        })
        .onConflictDoNothing({ target: schema.durableTasks.idempotencyKey });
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
      await transaction
        .insert(schema.durableTasks)
        .values({
          taskType: "publish_result_notification",
          idempotencyKey: `publish_result_notification:${input.eventId}`,
          payload: { eventId: input.eventId },
          runAt: input.determinedAt,
        })
        .onConflictDoNothing({ target: schema.durableTasks.idempotencyKey });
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
        await transaction
          .insert(schema.durableTasks)
          .values({
            taskType: "cleanup_event_authorization",
            idempotencyKey: `cleanup_event_authorization:${eventId}`,
            payload: { eventId },
            runAt: now,
          })
          .onConflictDoNothing({ target: schema.durableTasks.idempotencyKey });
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

  async markPublicationPublished(input: {
    publicationId: string;
    mastodonStatusId: string;
    mastodonStatusUrl: string | null;
    now?: Date;
  }): Promise<BotPublicationRecord | null> {
    const [publication] = await this.database
      .update(schema.botPublications)
      .set({
        state: "published",
        mastodonStatusId: input.mastodonStatusId,
        mastodonStatusUrl: input.mastodonStatusUrl,
        attemptCount: 1,
        updatedAt: input.now ?? new Date(),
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
    const [publication] = await this.database
      .update(schema.botPublications)
      .set({
        state: "failed",
        lastErrorCode: input.errorCode,
        attemptCount: 1,
        updatedAt: input.now ?? new Date(),
      })
      .where(eq(schema.botPublications.publicationId, input.publicationId))
      .returning();
    return publication ?? null;
  }

  async enqueueTask(
    input: typeof schema.durableTasks.$inferInsert,
  ): Promise<DurableTaskRecord> {
    const [created] = await this.database
      .insert(schema.durableTasks)
      .values(input)
      .onConflictDoNothing({ target: schema.durableTasks.idempotencyKey })
      .returning();

    if (created) {
      return created;
    }

    const [existing] = await this.database
      .select()
      .from(schema.durableTasks)
      .where(eq(schema.durableTasks.idempotencyKey, input.idempotencyKey))
      .limit(1);
    if (!existing) {
      throw new Error("Task conflict returned no existing row.");
    }
    return existing;
  }

  async claimNextTask(input: {
    leaseOwner: string;
    now: Date;
    leaseExpiresAt: Date;
  }): Promise<DurableTaskRecord | null> {
    return this.database.transaction(async (transaction) => {
      const [task] = await transaction
        .select()
        .from(schema.durableTasks)
        .where(
          and(
            lte(schema.durableTasks.runAt, input.now),
            or(
              inArray(schema.durableTasks.state, ["pending", "retry_pending"]),
              and(
                eq(schema.durableTasks.state, "claimed"),
                lte(schema.durableTasks.leaseExpiresAt, input.now),
              ),
            ),
          ),
        )
        .orderBy(asc(schema.durableTasks.runAt))
        .for("update", { skipLocked: true })
        .limit(1);

      if (!task) {
        return null;
      }

      const [claimed] = await transaction
        .update(schema.durableTasks)
        .set({
          state: "claimed",
          leaseOwner: input.leaseOwner,
          leaseExpiresAt: input.leaseExpiresAt,
          attemptCount: task.attemptCount + 1,
          updatedAt: input.now,
        })
        .where(eq(schema.durableTasks.taskId, task.taskId))
        .returning();

      return claimed ?? null;
    });
  }

  async succeedTask(taskId: string, now = new Date()): Promise<void> {
    await this.database
      .update(schema.durableTasks)
      .set({
        state: "succeeded",
        leaseOwner: null,
        leaseExpiresAt: null,
        updatedAt: now,
      })
      .where(eq(schema.durableTasks.taskId, taskId));
  }

  async failTask(
    taskId: string,
    errorCode: string,
    now = new Date(),
  ): Promise<void> {
    await this.database
      .update(schema.durableTasks)
      .set({
        state: "failed",
        lastErrorCode: errorCode,
        leaseOwner: null,
        leaseExpiresAt: null,
        updatedAt: now,
      })
      .where(eq(schema.durableTasks.taskId, taskId));
  }

  async retryTask(input: {
    taskId: string;
    errorCode: string;
    retryAt: Date;
    now?: Date;
  }): Promise<void> {
    await this.database
      .update(schema.durableTasks)
      .set({
        state: "retry_pending",
        runAt: input.retryAt,
        lastErrorCode: input.errorCode,
        leaseOwner: null,
        leaseExpiresAt: null,
        updatedAt: input.now ?? new Date(),
      })
      .where(eq(schema.durableTasks.taskId, input.taskId));
  }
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
