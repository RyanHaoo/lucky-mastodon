import { and, asc, eq, gt, inArray, isNull, lte, or } from "drizzle-orm";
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
export type RandomnessRecord = typeof schema.randomnessRecords.$inferSelect;
export type WinnerResultRecord = typeof schema.winnerResults.$inferSelect;
export type BotPublicationRecord = typeof schema.botPublications.$inferSelect;
export type DurableTaskRecord = typeof schema.durableTasks.$inferSelect;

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

  async upsertAccount(
    input: typeof schema.accounts.$inferInsert,
  ): Promise<AccountRecord> {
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
          lastSeenAt: input.lastSeenAt ?? new Date(),
          url: input.url,
        },
      })
      .returning();

    if (!account) {
      throw new Error("Account upsert returned no row.");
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
    const [targetPost] = await this.database
      .insert(schema.targetPosts)
      .values(input)
      .onConflictDoUpdate({
        target: [
          schema.targetPosts.instanceOrigin,
          schema.targetPosts.mastodonStatusId,
        ],
        set: {
          contentSnapshot: input.contentSnapshot,
          url: input.url,
          visibility: input.visibility,
        },
      })
      .returning();

    if (!targetPost) {
      throw new Error("Target post upsert returned no row.");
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
    const [created] = await this.database
      .insert(schema.creationLinks)
      .values(input)
      .onConflictDoNothing({ target: schema.creationLinks.targetPostId })
      .returning();

    if (created) {
      return created;
    }

    const [existing] = await this.database
      .select()
      .from(schema.creationLinks)
      .where(eq(schema.creationLinks.targetPostId, input.targetPostId))
      .limit(1);

    if (!existing) {
      throw new Error("Creation-link conflict returned no existing row.");
    }

    return existing;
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
    publicId: string;
    title?: string | null;
    deadlineAt: Date;
    displayTimezone: string;
    winnerCount: number;
    scopeSet: string[];
    encryptedCredential: string;
    closeTaskIdempotencyKey: string;
    eventPublicationTaskIdempotencyKey: string;
    now: Date;
  }): Promise<PublicGiveawayRecord> {
    return this.database.transaction(async (transaction) => {
      const [link] = await transaction
        .select()
        .from(schema.creationLinks)
        .where(
          and(
            eq(schema.creationLinks.creationLinkId, input.creationLinkId),
            isNull(schema.creationLinks.usedAt),
            gt(schema.creationLinks.expiresAt, input.now),
          ),
        )
        .for("update")
        .limit(1);

      if (!link) {
        throw new Error("CREATION_LINK_INVALID");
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
        })
        .returning();

      if (!event) {
        throw new Error("Event insert returned no row.");
      }

      await transaction.insert(schema.eventAuthorizations).values({
        eventId: event.eventId,
        organizerAccountId: event.organizerAccountId,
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

      await transaction.insert(schema.durableTasks).values({
        taskType: "publish_event_notification",
        idempotencyKey: input.eventPublicationTaskIdempotencyKey,
        payload: { eventId: event.eventId },
        runAt: input.now,
      });

      return event;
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
    const [event] = await this.database
      .update(schema.publicGiveaways)
      .set({ state: "failed", failureCode, updatedAt: new Date() })
      .where(eq(schema.publicGiveaways.eventId, eventId))
      .returning({ eventId: schema.publicGiveaways.eventId });
    return event !== undefined;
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

  async markPublicationPublished(input: {
    publicationId: string;
    mastodonStatusId: string;
    now?: Date;
  }): Promise<BotPublicationRecord | null> {
    const [publication] = await this.database
      .update(schema.botPublications)
      .set({
        state: "published",
        mastodonStatusId: input.mastodonStatusId,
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
}
