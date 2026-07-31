ALTER TABLE "knowledge"."extraction_work_items" DROP CONSTRAINT "extraction_work_items_protocol_known";--> statement-breakpoint
ALTER TABLE "knowledge"."entity_resolution_decisions" ADD COLUMN "designation_kind" text;--> statement-breakpoint
UPDATE "knowledge"."entity_resolution_decisions"
SET "designation_kind" = 'alias'
WHERE "decision" = 'existing';--> statement-breakpoint
ALTER TABLE "knowledge"."extraction_work_items" ADD COLUMN "audit_payload" jsonb;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_resolution_decisions" ADD CONSTRAINT "entity_resolution_decisions_designation_valid" CHECK (("knowledge"."entity_resolution_decisions"."decision" = 'existing' and "knowledge"."entity_resolution_decisions"."designation_kind" in ('name', 'alias', 'title', 'translation', 'description'))
        or ("knowledge"."entity_resolution_decisions"."decision" <> 'existing' and "knowledge"."entity_resolution_decisions"."designation_kind" is null));--> statement-breakpoint
ALTER TABLE "knowledge"."extraction_work_items" ADD CONSTRAINT "extraction_work_items_protocol_known" CHECK ("knowledge"."extraction_work_items"."protocol" in ('entity_inventory', 'entity_recall', 'entity_merge', 'observations', 'relationships_details', 'claim_recall', 'relationship_recall', 'semantic_validation', 'claim_ownership', 'targeted_gleaning'));
