CREATE TYPE "public"."giveaway_state" AS ENUM('active', 'freezing', 'awaiting_randomness', 'drawn', 'result_published', 'failed');--> statement-breakpoint
CREATE TYPE "public"."notification_processing_state" AS ENUM('accepted', 'ignored', 'failed');--> statement-breakpoint
CREATE TYPE "public"."publication_kind" AS ENUM('creation_link', 'event_notification', 'result_notification', 'unsupported_feedback', 'failure_feedback');--> statement-breakpoint
CREATE TYPE "public"."publication_state" AS ENUM('pending', 'published', 'retry_pending', 'failed');--> statement-breakpoint
CREATE TYPE "public"."randomness_state" AS ENUM('not_required', 'locked', 'available', 'failed');--> statement-breakpoint
CREATE TYPE "public"."result_outcome" AS ENUM('no_winner', 'everyone_wins', 'selected_winners');--> statement-breakpoint
CREATE TYPE "public"."snapshot_state" AS ENUM('collecting', 'complete', 'failed');--> statement-breakpoint
CREATE TYPE "public"."target_post_visibility" AS ENUM('public', 'unlisted', 'private', 'direct');--> statement-breakpoint
CREATE TYPE "public"."task_state" AS ENUM('pending', 'claimed', 'succeeded', 'retry_pending', 'failed');--> statement-breakpoint
CREATE TABLE "accounts" (
	"account_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_origin" text NOT NULL,
	"mastodon_account_id" text NOT NULL,
	"acct" text NOT NULL,
	"url" text,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bot_publications" (
	"publication_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid,
	"kind" "publication_kind" NOT NULL,
	"visibility" "target_post_visibility" NOT NULL,
	"recipient_account_id" uuid,
	"reply_to_status_id" text,
	"message_key" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"mastodon_status_id" text,
	"state" "publication_state" DEFAULT 'pending' NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"last_error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bot_publications_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "candidate_exclusions" (
	"snapshot_id" uuid NOT NULL,
	"mastodon_account_id" text NOT NULL,
	"observed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "candidate_exclusions_snapshot_id_mastodon_account_id_pk" PRIMARY KEY("snapshot_id","mastodon_account_id")
);
--> statement-breakpoint
CREATE TABLE "candidate_observations" (
	"snapshot_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"observed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "candidate_observations_snapshot_id_account_id_pk" PRIMARY KEY("snapshot_id","account_id")
);
--> statement-breakpoint
CREATE TABLE "candidate_snapshots" (
	"snapshot_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"collection_cursor" text,
	"collection_started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"collection_completed_at" timestamp with time zone,
	"candidate_count" integer,
	"snapshot_digest" text,
	"draw_rule_version" text NOT NULL,
	"status" "snapshot_state" DEFAULT 'collecting' NOT NULL,
	"failure_code" text,
	CONSTRAINT "candidate_snapshots_event_id_unique" UNIQUE("event_id")
);
--> statement-breakpoint
CREATE TABLE "candidates" (
	"snapshot_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"canonical_position" integer NOT NULL,
	"canonical_material" text NOT NULL,
	CONSTRAINT "candidates_snapshot_id_account_id_pk" PRIMARY KEY("snapshot_id","account_id")
);
--> statement-breakpoint
CREATE TABLE "creation_links" (
	"creation_link_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"target_post_id" uuid NOT NULL,
	"organizer_account_id" uuid NOT NULL,
	"token_digest" text NOT NULL,
	"encrypted_token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"delivery_publication_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "creation_links_target_post_id_unique" UNIQUE("target_post_id"),
	CONSTRAINT "creation_links_token_digest_unique" UNIQUE("token_digest")
);
--> statement-breakpoint
CREATE TABLE "durable_tasks" (
	"task_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_type" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"payload" jsonb NOT NULL,
	"run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"state" "task_state" DEFAULT 'pending' NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"lease_owner" text,
	"lease_expires_at" timestamp with time zone,
	"last_error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "durable_tasks_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "event_authorizations" (
	"authorization_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"organizer_account_id" uuid NOT NULL,
	"scope_set" text[] NOT NULL,
	"encrypted_credential" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "event_authorizations_event_id_unique" UNIQUE("event_id")
);
--> statement-breakpoint
CREATE TABLE "inbound_notifications" (
	"inbound_notification_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"notification_id" text NOT NULL,
	"notification_type" text NOT NULL,
	"target_post_id" uuid,
	"raw_received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processing_state" "notification_processing_state" NOT NULL,
	"reason_code" text,
	CONSTRAINT "inbound_notifications_notification_id_unique" UNIQUE("notification_id")
);
--> statement-breakpoint
CREATE TABLE "public_giveaways" (
	"event_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"public_id" text NOT NULL,
	"target_post_id" uuid NOT NULL,
	"organizer_account_id" uuid NOT NULL,
	"title" text,
	"deadline_at" timestamp with time zone NOT NULL,
	"display_timezone" text NOT NULL,
	"winner_count" integer NOT NULL,
	"eligibility_rule" text DEFAULT 'favorite_only' NOT NULL,
	"state" "giveaway_state" DEFAULT 'active' NOT NULL,
	"failure_code" text,
	"latest_event_publication_id" uuid,
	"result_publication_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "public_giveaways_public_id_unique" UNIQUE("public_id"),
	CONSTRAINT "public_giveaways_target_post_id_unique" UNIQUE("target_post_id"),
	CONSTRAINT "public_giveaways_winner_count_check" CHECK ("public_giveaways"."winner_count" BETWEEN 1 AND 20),
	CONSTRAINT "public_giveaways_eligibility_check" CHECK ("public_giveaways"."eligibility_rule" = 'favorite_only'),
	CONSTRAINT "public_giveaways_failure_code_check" CHECK (("public_giveaways"."state" = 'failed' AND "public_giveaways"."failure_code" IS NOT NULL) OR ("public_giveaways"."state" <> 'failed' AND "public_giveaways"."failure_code" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "randomness_records" (
	"randomness_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"required" boolean NOT NULL,
	"provider" text,
	"round" text,
	"value" text,
	"locked_at" timestamp with time zone,
	"received_at" timestamp with time zone,
	"status" "randomness_state" NOT NULL,
	CONSTRAINT "randomness_records_event_id_unique" UNIQUE("event_id")
);
--> statement-breakpoint
CREATE TABLE "target_posts" (
	"target_post_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_origin" text NOT NULL,
	"mastodon_status_id" text NOT NULL,
	"url" text NOT NULL,
	"visibility" "target_post_visibility" NOT NULL,
	"author_account_id" uuid NOT NULL,
	"content_snapshot" text NOT NULL,
	"observed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "web_sessions" (
	"session_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_digest" text NOT NULL,
	"organizer_account_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "web_sessions_session_digest_unique" UNIQUE("session_digest")
);
--> statement-breakpoint
CREATE TABLE "winner_results" (
	"result_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"randomness_id" uuid,
	"outcome" "result_outcome" NOT NULL,
	"winner_count" integer NOT NULL,
	"determined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "winner_results_event_id_unique" UNIQUE("event_id")
);
--> statement-breakpoint
CREATE TABLE "winners" (
	"result_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"winner_position" integer NOT NULL,
	CONSTRAINT "winners_result_id_account_id_pk" PRIMARY KEY("result_id","account_id")
);
--> statement-breakpoint
ALTER TABLE "bot_publications" ADD CONSTRAINT "bot_publications_event_id_public_giveaways_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."public_giveaways"("event_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bot_publications" ADD CONSTRAINT "bot_publications_recipient_account_id_accounts_account_id_fk" FOREIGN KEY ("recipient_account_id") REFERENCES "public"."accounts"("account_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidate_exclusions" ADD CONSTRAINT "candidate_exclusions_snapshot_id_candidate_snapshots_snapshot_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."candidate_snapshots"("snapshot_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidate_observations" ADD CONSTRAINT "candidate_observations_snapshot_id_candidate_snapshots_snapshot_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."candidate_snapshots"("snapshot_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidate_observations" ADD CONSTRAINT "candidate_observations_account_id_accounts_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("account_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidate_snapshots" ADD CONSTRAINT "candidate_snapshots_event_id_public_giveaways_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."public_giveaways"("event_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_snapshot_id_candidate_snapshots_snapshot_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."candidate_snapshots"("snapshot_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_account_id_accounts_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("account_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creation_links" ADD CONSTRAINT "creation_links_target_post_id_target_posts_target_post_id_fk" FOREIGN KEY ("target_post_id") REFERENCES "public"."target_posts"("target_post_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creation_links" ADD CONSTRAINT "creation_links_organizer_account_id_accounts_account_id_fk" FOREIGN KEY ("organizer_account_id") REFERENCES "public"."accounts"("account_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_authorizations" ADD CONSTRAINT "event_authorizations_event_id_public_giveaways_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."public_giveaways"("event_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_authorizations" ADD CONSTRAINT "event_authorizations_organizer_account_id_accounts_account_id_fk" FOREIGN KEY ("organizer_account_id") REFERENCES "public"."accounts"("account_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_notifications" ADD CONSTRAINT "inbound_notifications_target_post_id_target_posts_target_post_id_fk" FOREIGN KEY ("target_post_id") REFERENCES "public"."target_posts"("target_post_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "public_giveaways" ADD CONSTRAINT "public_giveaways_target_post_id_target_posts_target_post_id_fk" FOREIGN KEY ("target_post_id") REFERENCES "public"."target_posts"("target_post_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "public_giveaways" ADD CONSTRAINT "public_giveaways_organizer_account_id_accounts_account_id_fk" FOREIGN KEY ("organizer_account_id") REFERENCES "public"."accounts"("account_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "randomness_records" ADD CONSTRAINT "randomness_records_event_id_public_giveaways_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."public_giveaways"("event_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "target_posts" ADD CONSTRAINT "target_posts_author_account_id_accounts_account_id_fk" FOREIGN KEY ("author_account_id") REFERENCES "public"."accounts"("account_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "web_sessions" ADD CONSTRAINT "web_sessions_organizer_account_id_accounts_account_id_fk" FOREIGN KEY ("organizer_account_id") REFERENCES "public"."accounts"("account_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "winner_results" ADD CONSTRAINT "winner_results_event_id_public_giveaways_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."public_giveaways"("event_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "winner_results" ADD CONSTRAINT "winner_results_snapshot_id_candidate_snapshots_snapshot_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."candidate_snapshots"("snapshot_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "winner_results" ADD CONSTRAINT "winner_results_randomness_id_randomness_records_randomness_id_fk" FOREIGN KEY ("randomness_id") REFERENCES "public"."randomness_records"("randomness_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "winners" ADD CONSTRAINT "winners_result_id_winner_results_result_id_fk" FOREIGN KEY ("result_id") REFERENCES "public"."winner_results"("result_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "winners" ADD CONSTRAINT "winners_account_id_accounts_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("account_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_instance_external_id_unique" ON "accounts" USING btree ("instance_origin","mastodon_account_id");--> statement-breakpoint
CREATE INDEX "bot_publications_event_idx" ON "bot_publications" USING btree ("event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "candidates_snapshot_position_unique" ON "candidates" USING btree ("snapshot_id","canonical_position");--> statement-breakpoint
CREATE INDEX "creation_links_target_idx" ON "creation_links" USING btree ("target_post_id");--> statement-breakpoint
CREATE INDEX "durable_tasks_claim_idx" ON "durable_tasks" USING btree ("state","run_at");--> statement-breakpoint
CREATE INDEX "event_authorizations_organizer_idx" ON "event_authorizations" USING btree ("organizer_account_id");--> statement-breakpoint
CREATE INDEX "inbound_notifications_target_idx" ON "inbound_notifications" USING btree ("target_post_id");--> statement-breakpoint
CREATE INDEX "public_giveaways_state_deadline_idx" ON "public_giveaways" USING btree ("state","deadline_at");--> statement-breakpoint
CREATE UNIQUE INDEX "target_posts_instance_external_id_unique" ON "target_posts" USING btree ("instance_origin","mastodon_status_id");--> statement-breakpoint
CREATE INDEX "target_posts_author_idx" ON "target_posts" USING btree ("author_account_id");--> statement-breakpoint
CREATE INDEX "web_sessions_organizer_idx" ON "web_sessions" USING btree ("organizer_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "winners_result_position_unique" ON "winners" USING btree ("result_id","winner_position");