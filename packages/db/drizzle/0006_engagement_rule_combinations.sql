ALTER TABLE "confirmation_drafts" DROP CONSTRAINT "confirmation_drafts_eligibility_size_check";--> statement-breakpoint
ALTER TABLE "confirmation_drafts" DROP CONSTRAINT "confirmation_drafts_schema_version_check";--> statement-breakpoint
ALTER TABLE "public_giveaways" DROP CONSTRAINT "public_giveaways_eligibility_check";--> statement-breakpoint
ALTER TABLE "confirmation_drafts" ADD COLUMN "eligibility_rules" text[] DEFAULT ARRAY[]::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "creation_links" ADD COLUMN "bound_bot_account_id" uuid;--> statement-breakpoint
ALTER TABLE "public_giveaways" ADD COLUMN "eligibility_rules" text[] DEFAULT ARRAY['favorite']::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "public_giveaways" ADD COLUMN "candidate_policy_version" text DEFAULT 'legacy_favorite_v1' NOT NULL;--> statement-breakpoint
ALTER TABLE "public_giveaways" ADD COLUMN "bound_bot_account_id" uuid;--> statement-breakpoint
UPDATE "confirmation_drafts"
SET
  "eligibility_rules" = CASE
    WHEN "eligibility_rule" = 'favorite_only' THEN ARRAY['favorite']::text[]
    ELSE ARRAY[]::text[]
  END,
  "schema_version" = 2;--> statement-breakpoint
ALTER TABLE "creation_links" ADD CONSTRAINT "creation_links_bound_bot_account_id_accounts_account_id_fk" FOREIGN KEY ("bound_bot_account_id") REFERENCES "public"."accounts"("account_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "public_giveaways" ADD CONSTRAINT "public_giveaways_bound_bot_account_id_accounts_account_id_fk" FOREIGN KEY ("bound_bot_account_id") REFERENCES "public"."accounts"("account_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "confirmation_drafts" ADD CONSTRAINT "confirmation_drafts_eligibility_rules_check" CHECK ("confirmation_drafts"."eligibility_rules" = ARRAY[]::text[] OR "confirmation_drafts"."eligibility_rules" IN (ARRAY['favorite']::text[], ARRAY['boost']::text[], ARRAY['reply']::text[], ARRAY['favorite', 'boost']::text[], ARRAY['favorite', 'reply']::text[], ARRAY['boost', 'reply']::text[], ARRAY['favorite', 'boost', 'reply']::text[]));--> statement-breakpoint
ALTER TABLE "confirmation_drafts" ADD CONSTRAINT "confirmation_drafts_schema_version_check" CHECK ("confirmation_drafts"."schema_version" = 2);--> statement-breakpoint
ALTER TABLE "public_giveaways" ADD CONSTRAINT "public_giveaways_eligibility_rules_check" CHECK ("public_giveaways"."eligibility_rules" IN (ARRAY['favorite']::text[], ARRAY['boost']::text[], ARRAY['reply']::text[], ARRAY['favorite', 'boost']::text[], ARRAY['favorite', 'reply']::text[], ARRAY['boost', 'reply']::text[], ARRAY['favorite', 'boost', 'reply']::text[]));--> statement-breakpoint
ALTER TABLE "public_giveaways" ADD CONSTRAINT "public_giveaways_candidate_policy_check" CHECK (("public_giveaways"."candidate_policy_version" = 'legacy_favorite_v1' AND "public_giveaways"."eligibility_rules" = ARRAY['favorite']::text[]) OR ("public_giveaways"."candidate_policy_version" = 'engagement_or_v1' AND "public_giveaways"."bound_bot_account_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "confirmation_drafts" DROP COLUMN "eligibility_rule";--> statement-breakpoint
ALTER TABLE "public_giveaways" DROP COLUMN "eligibility_rule";--> statement-breakpoint
CREATE FUNCTION "prevent_public_giveaway_policy_update"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."eligibility_rules" IS DISTINCT FROM OLD."eligibility_rules"
    OR NEW."candidate_policy_version" IS DISTINCT FROM OLD."candidate_policy_version"
    OR NEW."bound_bot_account_id" IS DISTINCT FROM OLD."bound_bot_account_id"
  THEN
    RAISE EXCEPTION 'public giveaway candidate policy is immutable'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "public_giveaways_candidate_policy_immutable"
BEFORE UPDATE OF "eligibility_rules", "candidate_policy_version", "bound_bot_account_id"
ON "public_giveaways"
FOR EACH ROW
EXECUTE FUNCTION "prevent_public_giveaway_policy_update"();
