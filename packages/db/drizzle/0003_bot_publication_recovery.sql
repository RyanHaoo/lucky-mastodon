ALTER TABLE "bot_publications" ALTER COLUMN "state" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "bot_publications" ALTER COLUMN "state" SET DEFAULT 'pending'::text;--> statement-breakpoint
UPDATE "bot_publications" SET "state" = CASE "state" WHEN 'retry_pending' THEN 'deferred' WHEN 'failed' THEN 'permanent_failed' ELSE "state" END;--> statement-breakpoint
DROP TYPE "public"."publication_state";--> statement-breakpoint
CREATE TYPE "public"."publication_state" AS ENUM('pending', 'attempting', 'ambiguous', 'deferred', 'published', 'permanent_failed');--> statement-breakpoint
ALTER TABLE "bot_publications" ALTER COLUMN "state" SET DEFAULT 'pending'::"public"."publication_state";--> statement-breakpoint
ALTER TABLE "bot_publications" ALTER COLUMN "state" SET DATA TYPE "public"."publication_state" USING "state"::"public"."publication_state";--> statement-breakpoint
ALTER TABLE "creation_links" ALTER COLUMN "expires_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bot_publications" ADD COLUMN "content_fingerprint" text;--> statement-breakpoint
ALTER TABLE "bot_publications" ADD COLUMN "first_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bot_publications" ADD COLUMN "last_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bot_publications" ADD COLUMN "accepted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bot_publications" ADD COLUMN "reconciled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bot_publications" ADD COLUMN "permanent_failed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "creation_links" ADD COLUMN "delivered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "creation_links" ADD COLUMN "validity_seconds_applied" integer;--> statement-breakpoint
UPDATE "bot_publications" SET "content_fingerprint" = 'legacy:' || "idempotency_key";--> statement-breakpoint
ALTER TABLE "bot_publications" ALTER COLUMN "content_fingerprint" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "bot_publications" ALTER COLUMN "content_fingerprint" SET DEFAULT '';--> statement-breakpoint
UPDATE "creation_links" SET "delivered_at" = "created_at", "validity_seconds_applied" = GREATEST(1, CEIL(EXTRACT(EPOCH FROM ("expires_at" - "created_at")))::integer) WHERE "expires_at" IS NOT NULL;--> statement-breakpoint
UPDATE "bot_publications" SET "permanent_failed_at" = "updated_at", "last_error_code" = COALESCE("last_error_code", 'legacy_publication_failed') WHERE "state" = 'permanent_failed';--> statement-breakpoint
UPDATE "bot_publications" SET "accepted_at" = "updated_at" WHERE "state" = 'published' AND "accepted_at" IS NULL;--> statement-breakpoint
ALTER TABLE "bot_publications" ADD CONSTRAINT "bot_publications_attempt_count_check" CHECK ("bot_publications"."attempt_count" >= 0);--> statement-breakpoint
ALTER TABLE "bot_publications" ADD CONSTRAINT "bot_publications_published_check" CHECK ("bot_publications"."state" <> 'published' OR ("bot_publications"."mastodon_status_id" IS NOT NULL AND "bot_publications"."accepted_at" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "bot_publications" ADD CONSTRAINT "bot_publications_permanent_failure_check" CHECK ("bot_publications"."state" <> 'permanent_failed' OR ("bot_publications"."last_error_code" IS NOT NULL AND "bot_publications"."permanent_failed_at" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "creation_links" ADD CONSTRAINT "creation_links_delivery_fields_check" CHECK (("creation_links"."delivered_at" IS NULL AND "creation_links"."validity_seconds_applied" IS NULL AND "creation_links"."expires_at" IS NULL) OR ("creation_links"."delivered_at" IS NOT NULL AND "creation_links"."validity_seconds_applied" IS NOT NULL AND "creation_links"."expires_at" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "creation_links" ADD CONSTRAINT "creation_links_validity_positive_check" CHECK ("creation_links"."validity_seconds_applied" IS NULL OR "creation_links"."validity_seconds_applied" > 0);--> statement-breakpoint
ALTER TABLE "creation_links" ADD CONSTRAINT "creation_links_expiry_after_delivery_check" CHECK ("creation_links"."expires_at" IS NULL OR "creation_links"."delivered_at" IS NULL OR "creation_links"."expires_at" > "creation_links"."delivered_at");--> statement-breakpoint
ALTER TABLE "creation_links" ADD CONSTRAINT "creation_links_use_after_delivery_check" CHECK ("creation_links"."used_at" IS NULL OR ("creation_links"."delivered_at" IS NOT NULL AND "creation_links"."used_at" >= "creation_links"."delivered_at"));
