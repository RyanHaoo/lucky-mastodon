ALTER TABLE "bot_publications" ADD COLUMN "mastodon_status_url" text;--> statement-breakpoint
ALTER TABLE "candidates" ADD COLUMN "display_acct" text;--> statement-breakpoint
UPDATE "candidates"
SET "display_acct" = "accounts"."acct"
FROM "accounts"
WHERE "candidates"."account_id" = "accounts"."account_id";--> statement-breakpoint
ALTER TABLE "candidates" ALTER COLUMN "display_acct" SET NOT NULL;
