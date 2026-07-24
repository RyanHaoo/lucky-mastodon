ALTER TABLE "durable_tasks" ADD COLUMN "migrated_job_id" uuid;--> statement-breakpoint
ALTER TABLE "durable_tasks" ADD COLUMN "migrated_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "durable_tasks_migrated_job_idx" ON "durable_tasks" USING btree ("migrated_job_id") WHERE "durable_tasks"."migrated_job_id" IS NOT NULL;