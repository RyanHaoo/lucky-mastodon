CREATE TYPE "public"."instance_connection_credential_source" AS ENUM('configured', 'dynamic');--> statement-breakpoint
CREATE TYPE "public"."instance_connection_status" AS ENUM('active', 'retired', 'invalid');--> statement-breakpoint
CREATE TABLE "account_representations" (
	"account_representation_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"instance_connection_id" uuid NOT NULL,
	"mastodon_account_id" text NOT NULL,
	"observed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_representations_external_id_nonempty" CHECK (length("account_representations"."mastodon_account_id") > 0)
);
--> statement-breakpoint
CREATE TABLE "mastodon_instance_connections" (
	"instance_connection_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_origin" text NOT NULL,
	"credential_source" "instance_connection_credential_source" NOT NULL,
	"registration_key" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"scope_set" text[] NOT NULL,
	"registration_version" text NOT NULL,
	"client_id" text,
	"encrypted_client_secret" text,
	"status" "instance_connection_status" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_validated_at" timestamp with time zone,
	"invalidated_at" timestamp with time zone,
	"last_failure_code" text,
	CONSTRAINT "mastodon_instance_connections_registration_key_unique" UNIQUE("registration_key"),
	CONSTRAINT "mastodon_instance_connections_credentials_check" CHECK (("mastodon_instance_connections"."credential_source" = 'configured' AND "mastodon_instance_connections"."client_id" IS NULL AND "mastodon_instance_connections"."encrypted_client_secret" IS NULL) OR ("mastodon_instance_connections"."credential_source" = 'dynamic' AND "mastodon_instance_connections"."client_id" IS NOT NULL AND "mastodon_instance_connections"."encrypted_client_secret" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "target_post_representations" (
	"target_post_representation_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"target_post_id" uuid NOT NULL,
	"instance_connection_id" uuid NOT NULL,
	"mastodon_status_id" text NOT NULL,
	"observed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "target_post_representations_external_id_nonempty" CHECK (length("target_post_representations"."mastodon_status_id") > 0)
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "fallback_identity_key" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "target_posts" ADD COLUMN "fallback_identity_key" text;--> statement-breakpoint
ALTER TABLE "target_posts" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "account_representations" ADD CONSTRAINT "account_representations_account_id_accounts_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("account_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_representations" ADD CONSTRAINT "account_representations_instance_connection_id_mastodon_instance_connections_instance_connection_id_fk" FOREIGN KEY ("instance_connection_id") REFERENCES "public"."mastodon_instance_connections"("instance_connection_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "target_post_representations" ADD CONSTRAINT "target_post_representations_target_post_id_target_posts_target_post_id_fk" FOREIGN KEY ("target_post_id") REFERENCES "public"."target_posts"("target_post_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "target_post_representations" ADD CONSTRAINT "target_post_representations_instance_connection_id_mastodon_instance_connections_instance_connection_id_fk" FOREIGN KEY ("instance_connection_id") REFERENCES "public"."mastodon_instance_connections"("instance_connection_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "account_representations_connection_external_id_unique" ON "account_representations" USING btree ("instance_connection_id","mastodon_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "account_representations_account_connection_unique" ON "account_representations" USING btree ("account_id","instance_connection_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mastodon_instance_connections_active_origin_unique" ON "mastodon_instance_connections" USING btree ("instance_origin") WHERE "mastodon_instance_connections"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "target_post_representations_connection_external_id_unique" ON "target_post_representations" USING btree ("instance_connection_id","mastodon_status_id");--> statement-breakpoint
CREATE UNIQUE INDEX "target_post_representations_target_connection_unique" ON "target_post_representations" USING btree ("target_post_id","instance_connection_id");--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_fallback_identity_key_unique" ON "accounts" USING btree ("fallback_identity_key") WHERE "accounts"."fallback_identity_key" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "target_posts_fallback_identity_key_unique" ON "target_posts" USING btree ("fallback_identity_key") WHERE "target_posts"."fallback_identity_key" IS NOT NULL;