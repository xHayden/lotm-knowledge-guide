DROP INDEX "reader"."artifact_slugs_book_slug_idx";--> statement-breakpoint
CREATE INDEX "artifact_slugs_book_slug_idx" ON "reader"."artifact_slugs" USING btree ("book_id","slug");