CREATE TABLE "knowledge"."entity_resolution_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ingestion_run_id" uuid NOT NULL,
	"candidate_tool_invocation_id" uuid NOT NULL,
	"book_id" uuid NOT NULL,
	"source_document_id" uuid NOT NULL,
	"boundary_chapter" integer NOT NULL,
	"current_chapter" integer NOT NULL,
	"block_id" text NOT NULL,
	"referent_candidate_id" text NOT NULL,
	"proposed_name" text NOT NULL,
	"proposed_kind" text NOT NULL,
	"evidence_quote" text NOT NULL,
	"evidence_text_hash" text NOT NULL,
	"candidate_set" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"candidate_set_hash" text NOT NULL,
	"candidate_count" integer DEFAULT 0 NOT NULL,
	"decision" text NOT NULL,
	"reason_code" text NOT NULL,
	"selected_candidate_handle" text,
	"selected_ref" text,
	"selected_entity_id" uuid,
	"resolver_cache_hit" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entity_resolution_decisions_boundary_valid" CHECK ("knowledge"."entity_resolution_decisions"."boundary_chapter" >= 0 and "knowledge"."entity_resolution_decisions"."current_chapter" = "knowledge"."entity_resolution_decisions"."boundary_chapter" + 1),
	CONSTRAINT "entity_resolution_decisions_decision_known" CHECK ("knowledge"."entity_resolution_decisions"."decision" in ('existing', 'new', 'unresolved')),
	CONSTRAINT "entity_resolution_decisions_reason_known" CHECK ("knowledge"."entity_resolution_decisions"."reason_code" in ('model_decision', 'resolver_unavailable', 'decision_omitted', 'decision_conflicting', 'decision_contract_invalid', 'selected_candidate_invalid', 'selected_target_unavailable')),
	CONSTRAINT "entity_resolution_decisions_selection_valid" CHECK (("knowledge"."entity_resolution_decisions"."decision" = 'existing' and "knowledge"."entity_resolution_decisions"."selected_candidate_handle" is not null and "knowledge"."entity_resolution_decisions"."selected_ref" is not null)
        or ("knowledge"."entity_resolution_decisions"."decision" <> 'existing' and "knowledge"."entity_resolution_decisions"."selected_candidate_handle" is null)),
	CONSTRAINT "entity_resolution_decisions_candidate_count_valid" CHECK ("knowledge"."entity_resolution_decisions"."candidate_count" >= 0 and jsonb_typeof("knowledge"."entity_resolution_decisions"."candidate_set") = 'array' and jsonb_array_length("knowledge"."entity_resolution_decisions"."candidate_set") = "knowledge"."entity_resolution_decisions"."candidate_count"),
	CONSTRAINT "entity_resolution_decisions_text_nonempty" CHECK (length(trim("knowledge"."entity_resolution_decisions"."block_id")) > 0
        and length(trim("knowledge"."entity_resolution_decisions"."referent_candidate_id")) > 0
        and length(trim("knowledge"."entity_resolution_decisions"."proposed_name")) > 0
        and length(trim("knowledge"."entity_resolution_decisions"."proposed_kind")) > 0
        and length("knowledge"."entity_resolution_decisions"."evidence_quote") > 0)
);
--> statement-breakpoint
ALTER TABLE "knowledge"."entity_resolution_decisions" ADD CONSTRAINT "entity_resolution_decisions_ingestion_run_id_ingestion_runs_id_fk" FOREIGN KEY ("ingestion_run_id") REFERENCES "knowledge"."ingestion_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_resolution_decisions" ADD CONSTRAINT "entity_resolution_decisions_candidate_tool_invocation_id_historian_tool_invocations_id_fk" FOREIGN KEY ("candidate_tool_invocation_id") REFERENCES "knowledge"."historian_tool_invocations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_resolution_decisions" ADD CONSTRAINT "entity_resolution_decisions_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_resolution_decisions" ADD CONSTRAINT "entity_resolution_decisions_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "source"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_resolution_decisions" ADD CONSTRAINT "entity_resolution_decisions_selected_entity_id_entities_id_fk" FOREIGN KEY ("selected_entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "entity_resolution_decisions_referent_idx" ON "knowledge"."entity_resolution_decisions" USING btree ("ingestion_run_id","referent_candidate_id");--> statement-breakpoint
CREATE INDEX "entity_resolution_decisions_chapter_idx" ON "knowledge"."entity_resolution_decisions" USING btree ("book_id","current_chapter","created_at");--> statement-breakpoint
CREATE INDEX "entity_resolution_decisions_tool_idx" ON "knowledge"."entity_resolution_decisions" USING btree ("candidate_tool_invocation_id");