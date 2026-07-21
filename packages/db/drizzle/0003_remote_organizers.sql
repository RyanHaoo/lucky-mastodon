CREATE TYPE "public"."authorization_credential_state" AS ENUM('active', 'cleanup_pending', 'deleted');--> statement-breakpoint
CREATE TYPE "public"."remote_registration_state" AS ENUM('active', 'invalid');--> statement-breakpoint
ALTER TYPE "public"."publication_kind" ADD VALUE 'authorization_renewal';--> statement-breakpoint
CREATE TABLE "authorization_renewal_links" (
	"renewal_link_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"organizer_account_id" uuid NOT NULL,
	"oauth_registration_id" uuid,
	"token_digest" text NOT NULL,
	"encrypted_token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"delivery_publication_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "authorization_renewal_links_event_id_unique" UNIQUE("event_id"),
	CONSTRAINT "authorization_renewal_links_token_digest_unique" UNIQUE("token_digest")
);
--> statement-breakpoint
CREATE TABLE "remote_oauth_registrations" (
	"registration_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"registration_key" text NOT NULL,
	"instance_origin" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"scope_set" text[] NOT NULL,
	"registration_version" text NOT NULL,
	"client_id" text NOT NULL,
	"encrypted_client_secret" text NOT NULL,
	"status" "remote_registration_state" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_validated_at" timestamp with time zone,
	"invalidated_at" timestamp with time zone,
	"last_failure_code" text,
	CONSTRAINT "remote_oauth_registrations_registration_key_unique" UNIQUE("registration_key")
);
--> statement-breakpoint
ALTER TABLE "event_authorizations" ALTER COLUMN "encrypted_credential" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "canonical_actor_uri" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "home_instance_origin" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "home_mastodon_account_id" text;--> statement-breakpoint
ALTER TABLE "candidate_exclusions" ADD COLUMN "canonical_actor_uri" text;--> statement-breakpoint
ALTER TABLE "creation_links" ADD COLUMN "oauth_registration_id" uuid;--> statement-breakpoint
ALTER TABLE "event_authorizations" ADD COLUMN "instance_origin" text;--> statement-breakpoint
ALTER TABLE "event_authorizations" ADD COLUMN "oauth_registration_id" uuid;--> statement-breakpoint
ALTER TABLE "event_authorizations" ADD COLUMN "credential_state" "authorization_credential_state" DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "event_authorizations" ADD COLUMN "replaced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "event_authorizations" ADD COLUMN "revocation_attempted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "event_authorizations" ADD COLUMN "revocation_outcome_code" text;--> statement-breakpoint
ALTER TABLE "event_authorizations" ADD COLUMN "credential_deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "target_posts" ADD COLUMN "canonical_status_uri" text;--> statement-breakpoint
ALTER TABLE "target_posts" ADD COLUMN "home_instance_origin" text;--> statement-breakpoint
ALTER TABLE "target_posts" ADD COLUMN "home_mastodon_status_id" text;--> statement-breakpoint
ALTER TABLE "authorization_renewal_links" ADD CONSTRAINT "authorization_renewal_links_event_id_public_giveaways_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."public_giveaways"("event_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "authorization_renewal_links" ADD CONSTRAINT "authorization_renewal_links_organizer_account_id_accounts_account_id_fk" FOREIGN KEY ("organizer_account_id") REFERENCES "public"."accounts"("account_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "authorization_renewal_links" ADD CONSTRAINT "authorization_renewal_links_oauth_registration_id_remote_oauth_registrations_registration_id_fk" FOREIGN KEY ("oauth_registration_id") REFERENCES "public"."remote_oauth_registrations"("registration_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "authorization_renewal_links_organizer_idx" ON "authorization_renewal_links" USING btree ("organizer_account_id");--> statement-breakpoint
CREATE INDEX "remote_oauth_registrations_origin_idx" ON "remote_oauth_registrations" USING btree ("instance_origin");--> statement-breakpoint
ALTER TABLE "creation_links" ADD CONSTRAINT "creation_links_oauth_registration_id_remote_oauth_registrations_registration_id_fk" FOREIGN KEY ("oauth_registration_id") REFERENCES "public"."remote_oauth_registrations"("registration_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_authorizations" ADD CONSTRAINT "event_authorizations_oauth_registration_id_remote_oauth_registrations_registration_id_fk" FOREIGN KEY ("oauth_registration_id") REFERENCES "public"."remote_oauth_registrations"("registration_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_canonical_actor_uri_unique" ON "accounts" USING btree ("canonical_actor_uri") WHERE "accounts"."canonical_actor_uri" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_home_external_id_unique" ON "accounts" USING btree ("home_instance_origin","home_mastodon_account_id") WHERE "accounts"."home_instance_origin" IS NOT NULL AND "accounts"."home_mastodon_account_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "target_posts_canonical_status_uri_unique" ON "target_posts" USING btree ("canonical_status_uri") WHERE "target_posts"."canonical_status_uri" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "event_authorizations" ADD CONSTRAINT "event_authorizations_credential_state_check" CHECK (("event_authorizations"."credential_state" IN ('active', 'cleanup_pending') AND "event_authorizations"."encrypted_credential" IS NOT NULL AND "event_authorizations"."credential_deleted_at" IS NULL) OR ("event_authorizations"."credential_state" = 'deleted' AND "event_authorizations"."encrypted_credential" IS NULL AND "event_authorizations"."revocation_attempted_at" IS NOT NULL AND "event_authorizations"."revocation_outcome_code" IS NOT NULL AND "event_authorizations"."credential_deleted_at" IS NOT NULL));