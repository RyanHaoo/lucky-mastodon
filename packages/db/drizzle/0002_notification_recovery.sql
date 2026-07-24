CREATE TYPE "public"."instance_operation_family" AS ENUM('bot_notifications', 'bot_publication', 'organizer_setup', 'organizer_authorization', 'organizer_freeze');--> statement-breakpoint
CREATE TYPE "public"."instance_recovery_state" AS ENUM('waiting', 'probing', 'recovered', 'permanent_failure');--> statement-breakpoint
CREATE TYPE "public"."notification_received_via" AS ENUM('stream', 'catchup');--> statement-breakpoint
ALTER TABLE "inbound_notifications" ALTER COLUMN "processing_state" DROP DEFAULT;--> statement-breakpoint
ALTER TYPE "public"."notification_processing_state" RENAME TO "notification_processing_state_old";--> statement-breakpoint
CREATE TYPE "public"."notification_processing_state" AS ENUM('received', 'processing', 'deferred', 'accepted', 'ignored', 'failed');--> statement-breakpoint
ALTER TABLE "inbound_notifications" ALTER COLUMN "processing_state" TYPE "public"."notification_processing_state" USING "processing_state"::text::"public"."notification_processing_state";--> statement-breakpoint
DROP TYPE "public"."notification_processing_state_old";--> statement-breakpoint
CREATE TABLE "instance_operation_recoveries" (
	"recovery_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_connection_id" uuid NOT NULL,
	"operation_family" "instance_operation_family" NOT NULL,
	"state" "instance_recovery_state" NOT NULL,
	"first_failure_at" timestamp with time zone NOT NULL,
	"last_failure_at" timestamp with time zone NOT NULL,
	"next_probe_at" timestamp with time zone,
	"retry_after_at" timestamp with time zone,
	"consecutive_probe_failures" integer DEFAULT 0 NOT NULL,
	"last_failure_code" text NOT NULL,
	"recovered_at" timestamp with time zone,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "instance_operation_recoveries_failure_count_check" CHECK ("instance_operation_recoveries"."consecutive_probe_failures" >= 0)
);
--> statement-breakpoint
CREATE TABLE "notification_checkpoints" (
	"checkpoint_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bot_instance_connection_id" uuid NOT NULL,
	"last_committed_notification_id" text,
	"initialized_at" timestamp with time zone NOT NULL,
	"last_catchup_started_at" timestamp with time zone,
	"last_catchup_completed_at" timestamp with time zone,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "notification_checkpoints_bot_instance_connection_id_unique" UNIQUE("bot_instance_connection_id")
);
--> statement-breakpoint
ALTER TABLE "inbound_notifications" ALTER COLUMN "processing_state" SET DEFAULT 'received';--> statement-breakpoint
ALTER TABLE "bot_publications" ADD COLUMN "inbound_notification_id" uuid;--> statement-breakpoint
ALTER TABLE "inbound_notifications" ADD COLUMN "bot_instance_connection_id" uuid;--> statement-breakpoint
ALTER TABLE "inbound_notifications" ADD COLUMN "organizer_account_id" uuid;--> statement-breakpoint
ALTER TABLE "inbound_notifications" ADD COLUMN "mentioned_account_ids" text[] DEFAULT ARRAY[]::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "inbound_notifications" ADD COLUMN "received_via" "notification_received_via" DEFAULT 'stream' NOT NULL;--> statement-breakpoint
ALTER TABLE "inbound_notifications" ADD COLUMN "processing_job_id" uuid;--> statement-breakpoint
ALTER TABLE "inbound_notifications" ADD COLUMN "last_failure_code" text;--> statement-breakpoint
ALTER TABLE "inbound_notifications" ADD COLUMN "processed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "instance_operation_recoveries" ADD CONSTRAINT "instance_operation_recoveries_instance_connection_id_mastodon_instance_connections_instance_connection_id_fk" FOREIGN KEY ("instance_connection_id") REFERENCES "public"."mastodon_instance_connections"("instance_connection_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_checkpoints" ADD CONSTRAINT "notification_checkpoints_bot_instance_connection_id_mastodon_instance_connections_instance_connection_id_fk" FOREIGN KEY ("bot_instance_connection_id") REFERENCES "public"."mastodon_instance_connections"("instance_connection_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "instance_operation_recoveries_active_idx" ON "instance_operation_recoveries" USING btree ("instance_connection_id","operation_family") WHERE "instance_operation_recoveries"."state" IN ('waiting', 'probing');--> statement-breakpoint
ALTER TABLE "bot_publications" ADD CONSTRAINT "bot_publications_inbound_notification_id_inbound_notifications_inbound_notification_id_fk" FOREIGN KEY ("inbound_notification_id") REFERENCES "public"."inbound_notifications"("inbound_notification_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_notifications" ADD CONSTRAINT "inbound_notifications_organizer_account_id_accounts_account_id_fk" FOREIGN KEY ("organizer_account_id") REFERENCES "public"."accounts"("account_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_notifications" ADD CONSTRAINT "inbound_notifications_bot_instance_connection_id_mastodon_instance_connections_instance_connection_id_fk" FOREIGN KEY ("bot_instance_connection_id") REFERENCES "public"."mastodon_instance_connections"("instance_connection_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bot_publications_inbound_unique" ON "bot_publications" USING btree ("inbound_notification_id") WHERE "bot_publications"."inbound_notification_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "inbound_notifications_processing_idx" ON "inbound_notifications" USING btree ("processing_state");
