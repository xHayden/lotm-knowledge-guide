-- Reader scale indexes. None changes a result; each changes how rows are found.
--
-- claim_adjudications_claim_idx gains `id`: the reader's eligibility test
-- (activeClaimSql) reads a claim's latest adjudication by recorded_at desc,
-- id desc, and without `id` every probe sorted that claim's adjudications.
--
-- The trigram indexes let the article Context match and the index's
-- nothing-to-show check (`reader_text ~* any(patterns)`) probe only the claims
-- that can contain a page's names. Without them, each unconnected page ran its
-- patterns over every claim of the book.
create extension if not exists pg_trgm with schema extensions;--> statement-breakpoint
DROP INDEX "knowledge"."claim_adjudications_claim_idx";--> statement-breakpoint
CREATE INDEX "observations_reader_text_trgm_idx" ON "knowledge"."observations" USING gin ("reader_text" gin_trgm_ops) WHERE "knowledge"."observations"."publication_state" = 'published';--> statement-breakpoint
CREATE INDEX "structured_reader_text_trgm_idx" ON "knowledge"."structured_observations" USING gin ("reader_text" gin_trgm_ops) WHERE "knowledge"."structured_observations"."publication_state" = 'published';--> statement-breakpoint
CREATE INDEX "claim_adjudications_claim_idx" ON "knowledge"."claim_adjudications" USING btree ("claim_kind","claim_id","recorded_at","id");