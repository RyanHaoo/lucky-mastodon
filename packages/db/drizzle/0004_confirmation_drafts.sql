CREATE TABLE "confirmation_drafts" (
	"confirmation_draft_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"creation_link_id" uuid NOT NULL,
	"organizer_account_id" uuid NOT NULL,
	"schema_version" integer NOT NULL,
	"title" text NOT NULL,
	"deadline" text NOT NULL,
	"display_timezone" text NOT NULL,
	"winner_count" text NOT NULL,
	"eligibility_rule" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "confirmation_drafts_creation_link_id_unique" UNIQUE("creation_link_id"),
	CONSTRAINT "confirmation_drafts_schema_version_check" CHECK ("confirmation_drafts"."schema_version" = 1),
	CONSTRAINT "confirmation_drafts_expiry_check" CHECK ("confirmation_drafts"."expires_at" > "confirmation_drafts"."created_at"),
	CONSTRAINT "confirmation_drafts_title_size_check" CHECK (length("confirmation_drafts"."title") <= 2048),
	CONSTRAINT "confirmation_drafts_deadline_size_check" CHECK (length("confirmation_drafts"."deadline") <= 128),
	CONSTRAINT "confirmation_drafts_timezone_size_check" CHECK (length("confirmation_drafts"."display_timezone") <= 128),
	CONSTRAINT "confirmation_drafts_winner_count_size_check" CHECK (length("confirmation_drafts"."winner_count") <= 64),
	CONSTRAINT "confirmation_drafts_eligibility_size_check" CHECK (length("confirmation_drafts"."eligibility_rule") <= 64)
);
--> statement-breakpoint
ALTER TABLE "confirmation_drafts" ADD CONSTRAINT "confirmation_drafts_creation_link_id_creation_links_creation_link_id_fk" FOREIGN KEY ("creation_link_id") REFERENCES "public"."creation_links"("creation_link_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "confirmation_drafts" ADD CONSTRAINT "confirmation_drafts_organizer_account_id_accounts_account_id_fk" FOREIGN KEY ("organizer_account_id") REFERENCES "public"."accounts"("account_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "confirmation_drafts_organizer_idx" ON "confirmation_drafts" USING btree ("organizer_account_id");--> statement-breakpoint
CREATE INDEX "confirmation_drafts_expiry_idx" ON "confirmation_drafts" USING btree ("expires_at");