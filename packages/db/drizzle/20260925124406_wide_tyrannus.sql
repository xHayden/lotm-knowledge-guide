CREATE TABLE "knowledge"."reviewed_identity_distinctions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"ingestion_run_id" uuid NOT NULL,
	"origin_occurrence_id" uuid NOT NULL,
	"subject_entity_id" uuid NOT NULL,
	"candidate_entity_id" uuid NOT NULL,
	"left_entity_id" uuid NOT NULL,
	"right_entity_id" uuid NOT NULL,
	"visible_from_chapter" integer NOT NULL,
	"referent_handle" text NOT NULL,
	"candidate_handle" text NOT NULL,
	"comparison_index" integer NOT NULL,
	"candidate_binding" jsonb NOT NULL,
	"prior_candidate_provenance" jsonb,
	"candidate_meaning" text NOT NULL,
	"rationale" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reviewed_identity_distinctions_pair_valid" CHECK ("knowledge"."reviewed_identity_distinctions"."left_entity_id" < "knowledge"."reviewed_identity_distinctions"."right_entity_id" and "knowledge"."reviewed_identity_distinctions"."subject_entity_id" <> "knowledge"."reviewed_identity_distinctions"."candidate_entity_id"),
	CONSTRAINT "reviewed_identity_distinctions_chapter_positive" CHECK ("knowledge"."reviewed_identity_distinctions"."visible_from_chapter" > 0 and "knowledge"."reviewed_identity_distinctions"."comparison_index" >= 0)
);
--> statement-breakpoint
CREATE TABLE "knowledge"."reviewed_identity_occurrences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"ingestion_run_id" uuid NOT NULL,
	"source_document_id" uuid NOT NULL,
	"source_block_id" uuid NOT NULL,
	"model_version_id" uuid NOT NULL,
	"visible_from_chapter" integer NOT NULL,
	"source_content_hash" text NOT NULL,
	"source_block_text_hash" text NOT NULL,
	"review_input_hash" text NOT NULL,
	"referent_handle" text NOT NULL,
	"candidate_id" text NOT NULL,
	"entity_ref" text NOT NULL,
	"occurrence_text" text NOT NULL,
	"exact_text" text NOT NULL,
	"exact_text_hash" text NOT NULL,
	"start_code_point" integer NOT NULL,
	"end_code_point" integer NOT NULL,
	"designation" jsonb,
	"reviewed_meaning" text NOT NULL,
	"shown_complete_current_sources" jsonb NOT NULL,
	"inspected_complete_current_sources" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reviewed_identity_occurrences_chapter_positive" CHECK ("knowledge"."reviewed_identity_occurrences"."visible_from_chapter" > 0),
	CONSTRAINT "reviewed_identity_occurrences_offsets_valid" CHECK ("knowledge"."reviewed_identity_occurrences"."start_code_point" >= 0 and "knowledge"."reviewed_identity_occurrences"."end_code_point" > "knowledge"."reviewed_identity_occurrences"."start_code_point"),
	CONSTRAINT "reviewed_identity_occurrences_text_nonempty" CHECK (length("knowledge"."reviewed_identity_occurrences"."exact_text") > 0 and length(trim("knowledge"."reviewed_identity_occurrences"."reviewed_meaning")) > 0)
);
--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_distinctions" ADD CONSTRAINT "reviewed_identity_distinctions_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_distinctions" ADD CONSTRAINT "reviewed_identity_distinctions_ingestion_run_id_ingestion_runs_id_fk" FOREIGN KEY ("ingestion_run_id") REFERENCES "knowledge"."ingestion_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_distinctions" ADD CONSTRAINT "reviewed_identity_distinctions_origin_occurrence_id_reviewed_identity_occurrences_id_fk" FOREIGN KEY ("origin_occurrence_id") REFERENCES "knowledge"."reviewed_identity_occurrences"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_distinctions" ADD CONSTRAINT "reviewed_identity_distinctions_subject_entity_id_entities_id_fk" FOREIGN KEY ("subject_entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_distinctions" ADD CONSTRAINT "reviewed_identity_distinctions_candidate_entity_id_entities_id_fk" FOREIGN KEY ("candidate_entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_distinctions" ADD CONSTRAINT "reviewed_identity_distinctions_left_entity_id_entities_id_fk" FOREIGN KEY ("left_entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_distinctions" ADD CONSTRAINT "reviewed_identity_distinctions_right_entity_id_entities_id_fk" FOREIGN KEY ("right_entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_occurrences" ADD CONSTRAINT "reviewed_identity_occurrences_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_occurrences" ADD CONSTRAINT "reviewed_identity_occurrences_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_occurrences" ADD CONSTRAINT "reviewed_identity_occurrences_ingestion_run_id_ingestion_runs_id_fk" FOREIGN KEY ("ingestion_run_id") REFERENCES "knowledge"."ingestion_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_occurrences" ADD CONSTRAINT "reviewed_identity_occurrences_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "source"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_occurrences" ADD CONSTRAINT "reviewed_identity_occurrences_source_block_id_source_blocks_id_fk" FOREIGN KEY ("source_block_id") REFERENCES "source"."source_blocks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."reviewed_identity_occurrences" ADD CONSTRAINT "reviewed_identity_occurrences_model_version_id_model_versions_id_fk" FOREIGN KEY ("model_version_id") REFERENCES "knowledge"."model_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "reviewed_identity_distinctions_run_comparison_idx" ON "knowledge"."reviewed_identity_distinctions" USING btree ("ingestion_run_id","referent_handle","comparison_index");--> statement-breakpoint
CREATE INDEX "reviewed_identity_distinctions_pair_chapter_idx" ON "knowledge"."reviewed_identity_distinctions" USING btree ("book_id","left_entity_id","right_entity_id","visible_from_chapter" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "reviewed_identity_occurrences_run_referent_idx" ON "knowledge"."reviewed_identity_occurrences" USING btree ("ingestion_run_id","referent_handle");--> statement-breakpoint
CREATE INDEX "reviewed_identity_occurrences_entity_chapter_idx" ON "knowledge"."reviewed_identity_occurrences" USING btree ("book_id","entity_id","visible_from_chapter" DESC NULLS LAST);