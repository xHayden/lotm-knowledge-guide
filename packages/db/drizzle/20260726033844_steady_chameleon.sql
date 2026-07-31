CREATE TYPE "source"."source_block_kind" AS ENUM('heading', 'paragraph', 'list_item', 'blockquote', 'caption');--> statement-breakpoint
CREATE TABLE "knowledge"."artifact_dependencies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"derived_kind" text NOT NULL,
	"derived_id" uuid NOT NULL,
	"input_kind" text NOT NULL,
	"input_id" uuid NOT NULL,
	"input_visible_from_chapter" integer NOT NULL,
	"input_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "artifact_dependencies_input_chapter_positive" CHECK ("knowledge"."artifact_dependencies"."input_visible_from_chapter" > 0),
	CONSTRAINT "artifact_dependencies_kinds_known" CHECK ("knowledge"."artifact_dependencies"."derived_kind" in ('snapshot', 'search_document', 'image_annotation', 'redirect')
        and "knowledge"."artifact_dependencies"."input_kind" in ('evidence_span', 'entity_name', 'observation', 'relationship', 'structured_detail', 'image_annotation'))
);
--> statement-breakpoint
CREATE TABLE "knowledge"."claim_adjudications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"claim_kind" text NOT NULL,
	"claim_id" uuid NOT NULL,
	"action" text NOT NULL,
	"replacement_claim_id" uuid,
	"reason_code" text NOT NULL,
	"ingestion_run_id" uuid,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "claim_adjudications_kind_known" CHECK ("knowledge"."claim_adjudications"."claim_kind" in ('entity_name', 'observation', 'relationship', 'structured_detail', 'snapshot', 'image_annotation')),
	CONSTRAINT "claim_adjudications_action_known" CHECK ("knowledge"."claim_adjudications"."action" in ('publish', 'retract', 'supersede')),
	CONSTRAINT "claim_adjudications_replacement_valid" CHECK (("knowledge"."claim_adjudications"."action" = 'supersede' and "knowledge"."claim_adjudications"."replacement_claim_id" is not null)
        or ("knowledge"."claim_adjudications"."action" <> 'supersede' and "knowledge"."claim_adjudications"."replacement_claim_id" is null))
);
--> statement-breakpoint
CREATE TABLE "knowledge"."evidence_spans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"source_document_id" uuid NOT NULL,
	"source_block_id" uuid NOT NULL,
	"origin_chapter" integer NOT NULL,
	"start_code_point" integer NOT NULL,
	"end_code_point" integer NOT NULL,
	"exact_text_hash" text NOT NULL,
	"source_content_hash" text NOT NULL,
	"extraction_run_id" uuid NOT NULL,
	"publication_state" "knowledge"."publication_state" DEFAULT 'candidate' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "evidence_spans_offsets_valid" CHECK ("knowledge"."evidence_spans"."start_code_point" >= 0 and "knowledge"."evidence_spans"."end_code_point" > "knowledge"."evidence_spans"."start_code_point"),
	CONSTRAINT "evidence_spans_origin_positive" CHECK ("knowledge"."evidence_spans"."origin_chapter" > 0)
);
--> statement-breakpoint
CREATE TABLE "source"."source_blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"block_id" text NOT NULL,
	"block_order" integer NOT NULL,
	"kind" "source"."source_block_kind" NOT NULL,
	"exact_text" text NOT NULL,
	"start_code_point" integer NOT NULL,
	"end_code_point" integer NOT NULL,
	"text_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "source_blocks_order_nonnegative" CHECK ("source"."source_blocks"."block_order" >= 0),
	CONSTRAINT "source_blocks_offsets_valid" CHECK ("source"."source_blocks"."start_code_point" >= 0 and "source"."source_blocks"."end_code_point" > "source"."source_blocks"."start_code_point"),
	CONSTRAINT "source_blocks_text_nonempty" CHECK (length("source"."source_blocks"."exact_text") > 0)
);
--> statement-breakpoint
ALTER TABLE "knowledge"."entity_names" ADD COLUMN "evidence_span_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge"."observations" ADD COLUMN "evidence_span_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge"."relationship_observations" ADD COLUMN "evidence_span_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge"."structured_observations" ADD COLUMN "evidence_span_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge"."artifact_dependencies" ADD CONSTRAINT "artifact_dependencies_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."claim_adjudications" ADD CONSTRAINT "claim_adjudications_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."claim_adjudications" ADD CONSTRAINT "claim_adjudications_ingestion_run_id_ingestion_runs_id_fk" FOREIGN KEY ("ingestion_run_id") REFERENCES "knowledge"."ingestion_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."evidence_spans" ADD CONSTRAINT "evidence_spans_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."evidence_spans" ADD CONSTRAINT "evidence_spans_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "source"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."evidence_spans" ADD CONSTRAINT "evidence_spans_source_block_id_source_blocks_id_fk" FOREIGN KEY ("source_block_id") REFERENCES "source"."source_blocks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."evidence_spans" ADD CONSTRAINT "evidence_spans_extraction_run_id_ingestion_runs_id_fk" FOREIGN KEY ("extraction_run_id") REFERENCES "knowledge"."ingestion_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source"."source_blocks" ADD CONSTRAINT "source_blocks_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "source"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "artifact_dependencies_identity_idx" ON "knowledge"."artifact_dependencies" USING btree ("derived_kind","derived_id","input_kind","input_id");--> statement-breakpoint
CREATE INDEX "artifact_dependencies_derived_idx" ON "knowledge"."artifact_dependencies" USING btree ("derived_kind","derived_id");--> statement-breakpoint
CREATE INDEX "claim_adjudications_claim_idx" ON "knowledge"."claim_adjudications" USING btree ("claim_kind","claim_id","recorded_at");--> statement-breakpoint
CREATE UNIQUE INDEX "evidence_spans_identity_idx" ON "knowledge"."evidence_spans" USING btree ("source_block_id","start_code_point","end_code_point","exact_text_hash","extraction_run_id");--> statement-breakpoint
CREATE INDEX "evidence_spans_document_chapter_idx" ON "knowledge"."evidence_spans" USING btree ("source_document_id","origin_chapter");--> statement-breakpoint
CREATE UNIQUE INDEX "source_blocks_document_block_idx" ON "source"."source_blocks" USING btree ("document_id","block_id");--> statement-breakpoint
CREATE UNIQUE INDEX "source_blocks_document_order_idx" ON "source"."source_blocks" USING btree ("document_id","block_order");--> statement-breakpoint
ALTER TABLE "knowledge"."entity_names" ADD CONSTRAINT "entity_names_evidence_span_id_evidence_spans_id_fk" FOREIGN KEY ("evidence_span_id") REFERENCES "knowledge"."evidence_spans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."observations" ADD CONSTRAINT "observations_evidence_span_id_evidence_spans_id_fk" FOREIGN KEY ("evidence_span_id") REFERENCES "knowledge"."evidence_spans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."relationship_observations" ADD CONSTRAINT "relationship_observations_evidence_span_id_evidence_spans_id_fk" FOREIGN KEY ("evidence_span_id") REFERENCES "knowledge"."evidence_spans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."structured_observations" ADD CONSTRAINT "structured_observations_evidence_span_id_evidence_spans_id_fk" FOREIGN KEY ("evidence_span_id") REFERENCES "knowledge"."evidence_spans"("id") ON DELETE no action ON UPDATE no action;