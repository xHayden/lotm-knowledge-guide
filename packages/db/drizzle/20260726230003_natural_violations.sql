CREATE TABLE "knowledge"."extraction_work_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ingestion_run_id" uuid NOT NULL,
	"book_id" uuid NOT NULL,
	"source_document_id" uuid NOT NULL,
	"chapter" integer NOT NULL,
	"window_index" integer NOT NULL,
	"protocol" text NOT NULL,
	"target_block_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"context_block_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"input_hash" text NOT NULL,
	"output_hash" text,
	"state" text DEFAULT 'running' NOT NULL,
	"cache_hit" boolean DEFAULT false NOT NULL,
	"candidate_count" integer DEFAULT 0 NOT NULL,
	"accepted_count" integer DEFAULT 0 NOT NULL,
	"diagnostic_code" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "extraction_work_items_chapter_positive" CHECK ("knowledge"."extraction_work_items"."chapter" > 0),
	CONSTRAINT "extraction_work_items_window_nonnegative" CHECK ("knowledge"."extraction_work_items"."window_index" >= 0),
	CONSTRAINT "extraction_work_items_protocol_known" CHECK ("knowledge"."extraction_work_items"."protocol" in ('entity_inventory', 'entity_recall', 'entity_merge', 'observations', 'relationships_details', 'semantic_validation', 'targeted_gleaning')),
	CONSTRAINT "extraction_work_items_state_known" CHECK ("knowledge"."extraction_work_items"."state" in ('running', 'completed', 'failed')),
	CONSTRAINT "extraction_work_items_counts_valid" CHECK ("knowledge"."extraction_work_items"."candidate_count" >= 0 and "knowledge"."extraction_work_items"."accepted_count" >= 0 and "knowledge"."extraction_work_items"."accepted_count" <= "knowledge"."extraction_work_items"."candidate_count"),
	CONSTRAINT "extraction_work_items_input_hash_nonempty" CHECK (length(trim("knowledge"."extraction_work_items"."input_hash")) > 0)
);
--> statement-breakpoint
CREATE TABLE "knowledge"."mention_coverage_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ingestion_run_id" uuid NOT NULL,
	"book_id" uuid NOT NULL,
	"source_document_id" uuid NOT NULL,
	"source_block_id" uuid NOT NULL,
	"chapter" integer NOT NULL,
	"start_code_point" integer NOT NULL,
	"end_code_point" integer NOT NULL,
	"exact_text" text NOT NULL,
	"exact_text_hash" text NOT NULL,
	"normalized_text" text NOT NULL,
	"detector" text NOT NULL,
	"disposition" text NOT NULL,
	"reason_code" text NOT NULL,
	"candidate_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mention_coverage_items_chapter_positive" CHECK ("knowledge"."mention_coverage_items"."chapter" > 0),
	CONSTRAINT "mention_coverage_items_offsets_valid" CHECK ("knowledge"."mention_coverage_items"."start_code_point" >= 0 and "knowledge"."mention_coverage_items"."end_code_point" > "knowledge"."mention_coverage_items"."start_code_point"),
	CONSTRAINT "mention_coverage_items_detector_known" CHECK ("knowledge"."mention_coverage_items"."detector" in ('deterministic_capitalized', 'accepted_entity', 'accepted_alias', 'prior_resolution', 'corpus_candidate')),
	CONSTRAINT "mention_coverage_items_disposition_known" CHECK ("knowledge"."mention_coverage_items"."disposition" in ('covered', 'excluded', 'unresolved', 'quarantined')),
	CONSTRAINT "mention_coverage_items_text_nonempty" CHECK (length(trim("knowledge"."mention_coverage_items"."exact_text")) > 0 and length(trim("knowledge"."mention_coverage_items"."normalized_text")) > 0),
	CONSTRAINT "mention_coverage_items_reason_nonempty" CHECK (length(trim("knowledge"."mention_coverage_items"."reason_code")) > 0)
);
--> statement-breakpoint
ALTER TABLE "knowledge"."extraction_work_items" ADD CONSTRAINT "extraction_work_items_ingestion_run_id_ingestion_runs_id_fk" FOREIGN KEY ("ingestion_run_id") REFERENCES "knowledge"."ingestion_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."extraction_work_items" ADD CONSTRAINT "extraction_work_items_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."extraction_work_items" ADD CONSTRAINT "extraction_work_items_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "source"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."mention_coverage_items" ADD CONSTRAINT "mention_coverage_items_ingestion_run_id_ingestion_runs_id_fk" FOREIGN KEY ("ingestion_run_id") REFERENCES "knowledge"."ingestion_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."mention_coverage_items" ADD CONSTRAINT "mention_coverage_items_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."mention_coverage_items" ADD CONSTRAINT "mention_coverage_items_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "source"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."mention_coverage_items" ADD CONSTRAINT "mention_coverage_items_source_block_id_source_blocks_id_fk" FOREIGN KEY ("source_block_id") REFERENCES "source"."source_blocks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "extraction_work_items_identity_idx" ON "knowledge"."extraction_work_items" USING btree ("ingestion_run_id","window_index","protocol");--> statement-breakpoint
CREATE INDEX "extraction_work_items_chapter_idx" ON "knowledge"."extraction_work_items" USING btree ("book_id","chapter","window_index");--> statement-breakpoint
CREATE UNIQUE INDEX "mention_coverage_items_identity_idx" ON "knowledge"."mention_coverage_items" USING btree ("ingestion_run_id","source_block_id","start_code_point","end_code_point","detector");--> statement-breakpoint
CREATE INDEX "mention_coverage_items_chapter_disposition_idx" ON "knowledge"."mention_coverage_items" USING btree ("book_id","chapter","disposition");