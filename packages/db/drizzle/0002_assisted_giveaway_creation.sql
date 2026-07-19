ALTER TABLE "creation_links" ADD COLUMN "ai_assistance_attempt_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "target_posts" ADD COLUMN "content_warning_snapshot" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "target_posts" ADD COLUMN "published_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "creation_links" ADD CONSTRAINT "creation_links_ai_assistance_attempt_count_check" CHECK ("creation_links"."ai_assistance_attempt_count" >= 0);