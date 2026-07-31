DROP INDEX "knowledge"."model_versions_identity_idx";--> statement-breakpoint
ALTER TABLE "knowledge"."model_versions" ADD COLUMN "configuration_hash" text DEFAULT 'legacy' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "model_versions_identity_idx" ON "knowledge"."model_versions" USING btree ("role","provider","model_tag",coalesce("model_digest", ''),"configuration_hash");