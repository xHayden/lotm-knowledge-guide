ALTER TABLE "knowledge"."historian_tool_invocations" ADD COLUMN "origin" text DEFAULT 'orchestrator' NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge"."historian_tool_invocations" ADD COLUMN "arguments" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge"."historian_tool_invocations" ADD COLUMN "result" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge"."historian_tool_invocations" ADD CONSTRAINT "historian_tool_origin_known" CHECK ("knowledge"."historian_tool_invocations"."origin" in ('model', 'orchestrator'));