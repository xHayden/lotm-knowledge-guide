CREATE TABLE "knowledge"."reviewed_identity_duplicates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"ingestion_run_id" uuid NOT NULL,
	"origin_occurrence_id" uuid NOT NULL,
	"kept_entity_id" uuid NOT NULL,
	"other_entity_id" uuid NOT NULL,
	"left_entity_id" uuid NOT NULL,
	"right_entity_id" uuid NOT NULL,
	"visible_from_chapter" integer NOT NULL,
	"referent_handle" text NOT NULL,
	"kept_candidate_handle" text NOT NULL,
	"other_candidate_handle" text NOT NULL,
	"kept_prior_provenance" jsonb NOT NULL,
	"other_prior_provenance" jsonb NOT NULL,
	"current_meaning" text NOT NULL,
	"kept_candidate_meaning" text NOT NULL,
	"other_candidate_meaning" text NOT NULL,
	"rationale" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reviewed_identity_duplicates_pair_valid" CHECK ("knowledge"."reviewed_identity_duplicates"."kept_entity_id" <> "knowledge"."reviewed_identity_duplicates"."other_entity_id" and "knowledge"."reviewed_identity_duplicates"."left_entity_id" = least("knowledge"."reviewed_identity_duplicates"."kept_entity_id", "knowledge"."reviewed_identity_duplicates"."other_entity_id") and "knowledge"."reviewed_identity_duplicates"."right_entity_id" = greatest("knowledge"."reviewed_identity_duplicates"."kept_entity_id", "knowledge"."reviewed_identity_duplicates"."other_entity_id")),
	CONSTRAINT "reviewed_identity_duplicates_chapter_positive" CHECK ("knowledge"."reviewed_identity_duplicates"."visible_from_chapter" > 0)
);
--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_duplicates" ADD CONSTRAINT "reviewed_identity_duplicates_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_duplicates" ADD CONSTRAINT "reviewed_identity_duplicates_ingestion_run_id_ingestion_runs_id_fk" FOREIGN KEY ("ingestion_run_id") REFERENCES "knowledge"."ingestion_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_duplicates" ADD CONSTRAINT "reviewed_identity_duplicates_origin_occurrence_id_reviewed_identity_occurrences_id_fk" FOREIGN KEY ("origin_occurrence_id") REFERENCES "knowledge"."reviewed_identity_occurrences"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_duplicates" ADD CONSTRAINT "reviewed_identity_duplicates_kept_entity_id_entities_id_fk" FOREIGN KEY ("kept_entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_duplicates" ADD CONSTRAINT "reviewed_identity_duplicates_other_entity_id_entities_id_fk" FOREIGN KEY ("other_entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_duplicates" ADD CONSTRAINT "reviewed_identity_duplicates_left_entity_id_entities_id_fk" FOREIGN KEY ("left_entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_duplicates" ADD CONSTRAINT "reviewed_identity_duplicates_right_entity_id_entities_id_fk" FOREIGN KEY ("right_entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "reviewed_identity_duplicates_run_pair_idx" ON "knowledge"."reviewed_identity_duplicates" USING btree ("ingestion_run_id","left_entity_id","right_entity_id");--> statement-breakpoint
CREATE INDEX "reviewed_identity_duplicates_book_chapter_idx" ON "knowledge"."reviewed_identity_duplicates" USING btree ("book_id","visible_from_chapter");