CREATE TABLE "knowledge"."entity_presentations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"source_document_id" uuid NOT NULL,
	"origin_chapter" integer NOT NULL,
	"visible_from_chapter" integer NOT NULL,
	"title" text NOT NULL,
	"short_description" text,
	"title_kind" text DEFAULT 'normalized' NOT NULL,
	"source_name_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"claim_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"source_state_hash" text NOT NULL,
	"publication_state" "knowledge"."publication_state" DEFAULT 'candidate' NOT NULL,
	"extraction_run_id" uuid,
	"model_version_id" uuid,
	"prompt_version_id" uuid,
	"input_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entity_presentations_title_nonempty" CHECK (length(trim("knowledge"."entity_presentations"."title")) > 0),
	CONSTRAINT "entity_presentations_title_length" CHECK (length("knowledge"."entity_presentations"."title") <= 160),
	CONSTRAINT "entity_presentations_description_length" CHECK ("knowledge"."entity_presentations"."short_description" is null or length("knowledge"."entity_presentations"."short_description") <= 280),
	CONSTRAINT "entity_presentations_kind_known" CHECK ("knowledge"."entity_presentations"."title_kind" in ('attested', 'normalized', 'contextual')),
	CONSTRAINT "entity_presentations_source_hash_nonempty" CHECK (length(trim("knowledge"."entity_presentations"."source_state_hash")) > 0),
	CONSTRAINT "visible_from_not_before_origin" CHECK ("knowledge"."entity_presentations"."visible_from_chapter" >= "knowledge"."entity_presentations"."origin_chapter"),
	CONSTRAINT "origin_chapter_positive" CHECK ("knowledge"."entity_presentations"."origin_chapter" > 0),
	CONSTRAINT "visible_from_chapter_positive" CHECK ("knowledge"."entity_presentations"."visible_from_chapter" > 0)
);
--> statement-breakpoint
ALTER TABLE "knowledge"."artifact_dependencies" DROP CONSTRAINT "artifact_dependencies_kinds_known";--> statement-breakpoint
ALTER TABLE "knowledge"."claim_adjudications" DROP CONSTRAINT "claim_adjudications_kind_known";--> statement-breakpoint
ALTER TABLE "knowledge"."entity_snapshots" ADD COLUMN "source_state_hash" text DEFAULT 'legacy' NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_presentations" ADD CONSTRAINT "entity_presentations_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_presentations" ADD CONSTRAINT "entity_presentations_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_presentations" ADD CONSTRAINT "entity_presentations_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "source"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_presentations" ADD CONSTRAINT "entity_presentations_extraction_run_id_ingestion_runs_id_fk" FOREIGN KEY ("extraction_run_id") REFERENCES "knowledge"."ingestion_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_presentations" ADD CONSTRAINT "entity_presentations_model_version_id_model_versions_id_fk" FOREIGN KEY ("model_version_id") REFERENCES "knowledge"."model_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_presentations" ADD CONSTRAINT "entity_presentations_prompt_version_id_prompt_versions_id_fk" FOREIGN KEY ("prompt_version_id") REFERENCES "knowledge"."prompt_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "entity_presentations_identity_idx" ON "knowledge"."entity_presentations" USING btree ("entity_id","visible_from_chapter","input_hash");--> statement-breakpoint
CREATE INDEX "entity_presentations_lookup_idx" ON "knowledge"."entity_presentations" USING btree ("entity_id","visible_from_chapter" DESC NULLS LAST) WHERE "knowledge"."entity_presentations"."publication_state" = 'published';--> statement-breakpoint
CREATE INDEX "artifact_dependencies_input_idx" ON "knowledge"."artifact_dependencies" USING btree ("input_kind","input_id");--> statement-breakpoint
ALTER TABLE "knowledge"."artifact_dependencies" ADD CONSTRAINT "artifact_dependencies_kinds_known" CHECK ("knowledge"."artifact_dependencies"."derived_kind" in ('snapshot', 'entity_presentation', 'search_document', 'image_annotation', 'redirect')
        and "knowledge"."artifact_dependencies"."input_kind" in ('asset_placement', 'evidence_span', 'entity_name', 'observation', 'relationship', 'structured_detail', 'image_annotation'));--> statement-breakpoint
ALTER TABLE "knowledge"."claim_adjudications" ADD CONSTRAINT "claim_adjudications_kind_known" CHECK ("knowledge"."claim_adjudications"."claim_kind" in ('entity_name', 'entity_presentation', 'observation', 'relationship', 'structured_detail', 'snapshot', 'image_annotation'));--> statement-breakpoint

create trigger entity_presentations_prevent_published_mutation
before update or delete on knowledge.entity_presentations
for each row execute function knowledge.prevent_published_mutation();--> statement-breakpoint

create constraint trigger entity_presentations_assert_dependencies
after insert or update on knowledge.entity_presentations
deferrable initially deferred
for each row execute function knowledge.assert_derived_dependency_label(
  'entity_presentation'
);
