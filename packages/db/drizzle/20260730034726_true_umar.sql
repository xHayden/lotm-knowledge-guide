ALTER TABLE "knowledge"."entity_resolution_decisions" DROP CONSTRAINT "entity_resolution_decisions_designation_valid";--> statement-breakpoint
UPDATE "knowledge"."entity_resolution_decisions"
SET "designation_kind" = 'provisional'
WHERE "designation_kind" = 'description';--> statement-breakpoint
UPDATE "knowledge"."entity_names"
SET "name_kind" = 'provisional'
WHERE "name_kind" = 'description';--> statement-breakpoint
ALTER TABLE "knowledge"."entity_names" DROP COLUMN "is_preferred";--> statement-breakpoint
ALTER TABLE "knowledge"."entity_names" ADD CONSTRAINT "entity_names_kind_known" CHECK ("knowledge"."entity_names"."name_kind" in ('name', 'alias', 'title', 'translation', 'provisional'));--> statement-breakpoint
ALTER TABLE "knowledge"."entity_resolution_decisions" ADD CONSTRAINT "entity_resolution_decisions_designation_valid" CHECK (("knowledge"."entity_resolution_decisions"."decision" = 'existing' and "knowledge"."entity_resolution_decisions"."designation_kind" in ('name', 'alias', 'title', 'translation', 'provisional'))
        or ("knowledge"."entity_resolution_decisions"."decision" <> 'existing' and "knowledge"."entity_resolution_decisions"."designation_kind" is null));
