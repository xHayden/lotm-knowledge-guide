CREATE TABLE "knowledge"."historian_resolution_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ingestion_run_id" uuid NOT NULL,
	"tool_invocation_id" uuid NOT NULL,
	"book_id" uuid NOT NULL,
	"source_document_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"boundary_chapter" integer NOT NULL,
	"current_chapter" integer NOT NULL,
	"block_id" text NOT NULL,
	"mention_start_code_point" integer NOT NULL,
	"mention_end_code_point" integer NOT NULL,
	"mention_text_hash" text NOT NULL,
	"arguments_hash" text NOT NULL,
	"result_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "historian_resolution_receipts_boundary_valid" CHECK ("knowledge"."historian_resolution_receipts"."boundary_chapter" >= 0 and "knowledge"."historian_resolution_receipts"."current_chapter" = "knowledge"."historian_resolution_receipts"."boundary_chapter" + 1),
	CONSTRAINT "historian_resolution_receipts_offsets_valid" CHECK ("knowledge"."historian_resolution_receipts"."mention_start_code_point" >= 0 and "knowledge"."historian_resolution_receipts"."mention_end_code_point" > "knowledge"."historian_resolution_receipts"."mention_start_code_point"),
	CONSTRAINT "historian_resolution_receipts_block_nonempty" CHECK (length(trim("knowledge"."historian_resolution_receipts"."block_id")) > 0)
);
--> statement-breakpoint
ALTER TABLE "knowledge"."historian_resolution_receipts" ADD CONSTRAINT "historian_resolution_receipts_ingestion_run_id_ingestion_runs_id_fk" FOREIGN KEY ("ingestion_run_id") REFERENCES "knowledge"."ingestion_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."historian_resolution_receipts" ADD CONSTRAINT "historian_resolution_receipts_tool_invocation_id_historian_tool_invocations_id_fk" FOREIGN KEY ("tool_invocation_id") REFERENCES "knowledge"."historian_tool_invocations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."historian_resolution_receipts" ADD CONSTRAINT "historian_resolution_receipts_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."historian_resolution_receipts" ADD CONSTRAINT "historian_resolution_receipts_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "source"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."historian_resolution_receipts" ADD CONSTRAINT "historian_resolution_receipts_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "historian_resolution_receipts_identity_idx" ON "knowledge"."historian_resolution_receipts" USING btree ("ingestion_run_id","block_id","mention_start_code_point","mention_end_code_point","entity_id");--> statement-breakpoint
CREATE INDEX "historian_resolution_receipts_run_idx" ON "knowledge"."historian_resolution_receipts" USING btree ("ingestion_run_id","created_at");