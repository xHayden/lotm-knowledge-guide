CREATE TABLE "knowledge"."historian_tool_invocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ingestion_run_id" uuid NOT NULL,
	"book_id" uuid NOT NULL,
	"boundary_chapter" integer NOT NULL,
	"tool_name" text NOT NULL,
	"arguments_hash" text NOT NULL,
	"result_hash" text NOT NULL,
	"result_count" integer DEFAULT 0 NOT NULL,
	"cache_hit" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "historian_tool_boundary_nonnegative" CHECK ("knowledge"."historian_tool_invocations"."boundary_chapter" >= 0),
	CONSTRAINT "historian_tool_result_count_nonnegative" CHECK ("knowledge"."historian_tool_invocations"."result_count" >= 0),
	CONSTRAINT "historian_tool_name_known" CHECK ("knowledge"."historian_tool_invocations"."tool_name" in ('search_prior_knowledge', 'get_prior_topic', 'get_prior_connections', 'resolve_prior_name'))
);
--> statement-breakpoint
ALTER TABLE "knowledge"."historian_tool_invocations" ADD CONSTRAINT "historian_tool_invocations_ingestion_run_id_ingestion_runs_id_fk" FOREIGN KEY ("ingestion_run_id") REFERENCES "knowledge"."ingestion_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."historian_tool_invocations" ADD CONSTRAINT "historian_tool_invocations_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "historian_tool_invocations_run_idx" ON "knowledge"."historian_tool_invocations" USING btree ("ingestion_run_id","created_at");