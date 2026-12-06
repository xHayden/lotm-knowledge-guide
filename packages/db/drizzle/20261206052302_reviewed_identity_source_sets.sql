-- Reviewed identity source lists become content-addressed.
--
-- Every occurrence row of a chapter carried the same complete-source list
-- (8-14 KB, about 95% of the row). The lists move to one
-- reviewed_identity_source_sets row per distinct list and book, addressed by
-- SHA-256 of the stored jsonb's canonical text; occurrence rows keep the hash.
-- The lists stay jsonb, so a read returns the same key and element order.
--
-- The backfill hashes each stored list in place, inserts one set row per
-- distinct hash, then points every row at its sets and clears the per-row
-- copies. Both statements touch only rows that still hold a copy, so they can
-- be re-run later to convert rows written with IDENTITY_SOURCE_SETS=0. The
-- hash check on the set table and the two foreign keys make the move lossless
-- by construction: a row's hash must name a set whose stored list has exactly
-- that canonical text. IDENTITY_SOURCE_SETS=0 keeps writing the per-row copy
-- (hash null); readers accept either form, and the CHECK requires exactly one
-- per list.
--
-- Cleared copies leave dead TOAST space that plain VACUUM makes reusable;
-- returning it to the filesystem needs a table rewrite (VACUUM FULL), which
-- cannot run inside this migration's transaction.
CREATE TABLE "knowledge"."reviewed_identity_source_sets" (
	"book_id" uuid NOT NULL,
	"sources_hash" text NOT NULL,
	"sources" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reviewed_identity_source_sets_pkey" PRIMARY KEY("book_id","sources_hash"),
	CONSTRAINT "reviewed_identity_source_sets_hash_valid" CHECK ("knowledge"."reviewed_identity_source_sets"."sources_hash" = encode(sha256(convert_to("knowledge"."reviewed_identity_source_sets"."sources"::text, 'UTF8')), 'hex')),
	CONSTRAINT "reviewed_identity_source_sets_array" CHECK (jsonb_typeof("knowledge"."reviewed_identity_source_sets"."sources") = 'array')
);
--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_occurrences" ALTER COLUMN "shown_complete_current_sources" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_occurrences" ALTER COLUMN "inspected_complete_current_sources" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_occurrences" ADD COLUMN "shown_sources_hash" text;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_occurrences" ADD COLUMN "inspected_sources_hash" text;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_source_sets" ADD CONSTRAINT "reviewed_identity_source_sets_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
INSERT INTO "knowledge"."reviewed_identity_source_sets" ("book_id", "sources_hash", "sources")
SELECT DISTINCT ON ("book_id", "sources_hash") "book_id", "sources_hash", "sources"
FROM (
	SELECT "book_id", "shown_complete_current_sources" AS "sources",
		encode(sha256(convert_to("shown_complete_current_sources"::text, 'UTF8')), 'hex') AS "sources_hash"
	FROM "knowledge"."reviewed_identity_occurrences" WHERE "shown_complete_current_sources" IS NOT NULL
	UNION ALL
	SELECT "book_id", "inspected_complete_current_sources",
		encode(sha256(convert_to("inspected_complete_current_sources"::text, 'UTF8')), 'hex')
	FROM "knowledge"."reviewed_identity_occurrences" WHERE "inspected_complete_current_sources" IS NOT NULL
) AS "lists"
ON CONFLICT ("book_id", "sources_hash") DO NOTHING;--> statement-breakpoint
UPDATE "knowledge"."reviewed_identity_occurrences" SET
	"shown_sources_hash" = coalesce("shown_sources_hash",
		encode(sha256(convert_to("shown_complete_current_sources"::text, 'UTF8')), 'hex')),
	"inspected_sources_hash" = coalesce("inspected_sources_hash",
		encode(sha256(convert_to("inspected_complete_current_sources"::text, 'UTF8')), 'hex')),
	"shown_complete_current_sources" = NULL,
	"inspected_complete_current_sources" = NULL
WHERE "shown_complete_current_sources" IS NOT NULL OR "inspected_complete_current_sources" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_occurrences" ADD CONSTRAINT "reviewed_identity_occurrences_shown_sources_fk" FOREIGN KEY ("book_id","shown_sources_hash") REFERENCES "knowledge"."reviewed_identity_source_sets"("book_id","sources_hash") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_occurrences" ADD CONSTRAINT "reviewed_identity_occurrences_inspected_sources_fk" FOREIGN KEY ("book_id","inspected_sources_hash") REFERENCES "knowledge"."reviewed_identity_source_sets"("book_id","sources_hash") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_occurrences" ADD CONSTRAINT "reviewed_identity_occurrences_sources_one_form" CHECK (("knowledge"."reviewed_identity_occurrences"."shown_complete_current_sources" is null) <> ("knowledge"."reviewed_identity_occurrences"."shown_sources_hash" is null) and ("knowledge"."reviewed_identity_occurrences"."inspected_complete_current_sources" is null) <> ("knowledge"."reviewed_identity_occurrences"."inspected_sources_hash" is null));