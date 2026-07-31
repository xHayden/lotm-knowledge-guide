ALTER TABLE "knowledge"."artifact_dependencies" DROP CONSTRAINT "artifact_dependencies_kinds_known";--> statement-breakpoint
ALTER TABLE "knowledge"."asset_annotations" ADD COLUMN "asset_placement_id" uuid;--> statement-breakpoint
ALTER TABLE "knowledge"."search_documents" ADD COLUMN "source_claim_kind" text;--> statement-breakpoint
ALTER TABLE "knowledge"."search_documents" ADD COLUMN "source_claim_id" uuid;--> statement-breakpoint
ALTER TABLE "knowledge"."asset_annotations" ADD CONSTRAINT "asset_annotations_asset_placement_id_asset_placements_id_fk" FOREIGN KEY ("asset_placement_id") REFERENCES "source"."asset_placements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "asset_annotations_placement_idx" ON "knowledge"."asset_annotations" USING btree ("asset_placement_id") WHERE "knowledge"."asset_annotations"."asset_placement_id" is not null;--> statement-breakpoint
ALTER TABLE "knowledge"."artifact_dependencies" ADD CONSTRAINT "artifact_dependencies_kinds_known" CHECK ("knowledge"."artifact_dependencies"."derived_kind" in ('snapshot', 'search_document', 'image_annotation', 'redirect')
        and "knowledge"."artifact_dependencies"."input_kind" in ('asset_placement', 'evidence_span', 'entity_name', 'observation', 'relationship', 'structured_detail', 'image_annotation'));--> statement-breakpoint
drop trigger search_documents_prevent_published_mutation
on knowledge.search_documents;--> statement-breakpoint
drop trigger search_documents_assert_dependencies
on knowledge.search_documents;--> statement-breakpoint
update knowledge.search_documents search
set
  source_claim_kind = 'entity_name',
  source_claim_id = (
    select name.id
    from knowledge.entity_names name
    where name.entity_id = search.entity_id
      and name.visible_from_chapter = search.visible_from_chapter
      and name.display_name = search.title
      and name.publication_state = 'published'
    order by name.is_preferred desc, name.created_at asc, name.id asc
    limit 1
  )
where search.document_kind = 'entity_name';--> statement-breakpoint
update knowledge.search_documents search
set
  source_claim_kind = 'observation',
  source_claim_id = (
    select observation.id
    from knowledge.observations observation
    where observation.entity_id = search.entity_id
      and observation.visible_from_chapter = search.visible_from_chapter
      and observation.reader_text = search.body
      and observation.publication_state = 'published'
    order by observation.created_at asc, observation.id asc
    limit 1
  )
where search.document_kind = 'observation';--> statement-breakpoint
update knowledge.search_documents search
set
  source_claim_kind = 'relationship',
  source_claim_id = (
    select relationship.id
    from knowledge.relationship_observations relationship
    where relationship.subject_entity_id = search.entity_id
      and relationship.visible_from_chapter = search.visible_from_chapter
      and relationship.reader_text = search.body
      and relationship.publication_state = 'published'
    order by relationship.created_at asc, relationship.id asc
    limit 1
  )
where search.document_kind = 'relationship';--> statement-breakpoint
update knowledge.search_documents search
set
  source_claim_kind = 'structured_detail',
  source_claim_id = (
    select detail.id
    from knowledge.structured_observations detail
    where detail.subject_entity_id = search.entity_id
      and detail.visible_from_chapter = search.visible_from_chapter
      and detail.reader_text = search.body
      and detail.publication_state = 'published'
    order by detail.created_at asc, detail.id asc
    limit 1
  )
where search.document_kind = 'structured_detail';--> statement-breakpoint
do $$
begin
  if exists (
    select 1
    from knowledge.search_documents
    where document_kind in (
      'entity_name',
      'observation',
      'relationship',
      'structured_detail'
    )
      and source_claim_id is null
  ) then
    raise exception using
      errcode = '23514',
      message = 'SEARCH_DOCUMENT_CLAIM_BACKFILL_INCOMPLETE';
  end if;
end;
$$;--> statement-breakpoint
create trigger search_documents_prevent_published_mutation
before update or delete on knowledge.search_documents
for each row execute function knowledge.prevent_published_mutation();--> statement-breakpoint
ALTER TABLE "knowledge"."search_documents" ADD CONSTRAINT "search_documents_source_claim_known" CHECK (
        ("knowledge"."search_documents"."document_kind" in ('entity_name', 'observation', 'relationship', 'structured_detail')
          and "knowledge"."search_documents"."source_claim_id" is not null
          and "knowledge"."search_documents"."source_claim_kind" = "knowledge"."search_documents"."document_kind")
        or ("knowledge"."search_documents"."document_kind" in ('snapshot', 'image_caption'))
      );--> statement-breakpoint
create constraint trigger search_documents_assert_dependencies
after insert or update on knowledge.search_documents
deferrable initially deferred
for each row execute function knowledge.assert_derived_dependency_label(
  'search_document'
);
