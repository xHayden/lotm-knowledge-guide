revoke all on schema source from public, anon, authenticated;
revoke all on schema knowledge from public, anon, authenticated;
revoke all on all tables in schema source from public, anon, authenticated;
revoke all on all tables in schema knowledge from public, anon, authenticated;
alter default privileges in schema source revoke all on tables from public, anon, authenticated;
alter default privileges in schema knowledge revoke all on tables from public, anon, authenticated;
--> statement-breakpoint

create or replace function knowledge.assert_document_origin()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  document_chapter integer;
  document_kind source.document_kind;
begin
  select d.canonical_chapter, d.kind
    into document_chapter, document_kind
  from source.documents d
  where d.id = new.source_document_id;

  if document_chapter is null or document_kind <> 'chapter' then
    raise exception using
      errcode = '23514',
      message = 'SPOILER_GUARD_SOURCE_NOT_CANONICAL_CHAPTER';
  end if;

  if new.origin_chapter <> document_chapter then
    raise exception using
      errcode = '23514',
      message = 'SPOILER_GUARD_ORIGIN_MISMATCH';
  end if;

  if new.visible_from_chapter < new.origin_chapter then
    raise exception using
      errcode = '23514',
      message = 'SPOILER_GUARD_VISIBILITY_PRECEDES_ORIGIN';
  end if;

  return new;
end;
$$;
--> statement-breakpoint

create or replace function knowledge.assert_entity_origin()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  document_chapter integer;
  document_kind source.document_kind;
begin
  select d.canonical_chapter, d.kind
    into document_chapter, document_kind
  from source.documents d
  where d.id = new.source_document_id;

  if document_chapter is null or document_kind <> 'chapter' then
    raise exception using
      errcode = '23514',
      message = 'SPOILER_GUARD_SOURCE_NOT_CANONICAL_CHAPTER';
  end if;

  if new.origin_chapter <> document_chapter then
    raise exception using
      errcode = '23514',
      message = 'SPOILER_GUARD_ORIGIN_MISMATCH';
  end if;

  return new;
end;
$$;
--> statement-breakpoint

create or replace function knowledge.assert_asset_annotation_origin()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  document_chapter integer;
  document_kind source.document_kind;
begin
  if new.visibility_state in ('candidate', 'published') then
    if new.source_document_id is null
      or new.origin_chapter is null
      or new.visible_from_chapter is null then
      raise exception using
        errcode = '23514',
        message = 'SPOILER_GUARD_IMAGE_MISSING_ORIGIN';
    end if;

    select d.canonical_chapter, d.kind
      into document_chapter, document_kind
    from source.documents d
    where d.id = new.source_document_id;

    if document_chapter is null
      or document_kind <> 'chapter'
      or new.origin_chapter <> document_chapter
      or new.visible_from_chapter < new.origin_chapter then
      raise exception using
        errcode = '23514',
        message = 'SPOILER_GUARD_IMAGE_ORIGIN_MISMATCH';
    end if;
  end if;

  return new;
end;
$$;
--> statement-breakpoint

create or replace function knowledge.prevent_published_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.publication_state = 'published' then
    raise exception using
      errcode = '55000',
      message = 'SPOILER_GUARD_PUBLISHED_ROWS_ARE_IMMUTABLE';
  end if;
  return new;
end;
$$;
--> statement-breakpoint

create or replace function knowledge.prevent_published_asset_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.visibility_state = 'published' then
    raise exception using
      errcode = '55000',
      message = 'SPOILER_GUARD_PUBLISHED_IMAGES_ARE_IMMUTABLE';
  end if;
  return new;
end;
$$;
--> statement-breakpoint

create or replace function source.prevent_canonical_source_rewrite()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (
    old.canonical_chapter is distinct from new.canonical_chapter
    or old.kind is distinct from new.kind
    or old.source_path is distinct from new.source_path
    or old.content_hash is distinct from new.content_hash
  ) and (
    exists (
      select 1 from knowledge.entities entity
      where entity.source_document_id = old.id
    )
    or exists (
      select 1 from knowledge.observations observation
      where observation.source_document_id = old.id
    )
    or exists (
      select 1 from knowledge.relationship_observations relationship
      where relationship.source_document_id = old.id
    )
    or exists (
      select 1 from knowledge.structured_observations detail
      where detail.source_document_id = old.id
    )
    or exists (
      select 1 from knowledge.search_documents document
      where document.source_document_id = old.id
    )
  ) then
    raise exception using
      errcode = '55000',
      message = 'SPOILER_GUARD_REFERENCED_SOURCE_IS_IMMUTABLE';
  end if;

  return new;
end;
$$;
--> statement-breakpoint

create trigger entities_assert_document_origin
before insert or update on knowledge.entities
for each row execute function knowledge.assert_entity_origin();
--> statement-breakpoint

create trigger entity_names_assert_document_origin
before insert or update on knowledge.entity_names
for each row execute function knowledge.assert_document_origin();
--> statement-breakpoint

create trigger observations_assert_document_origin
before insert or update on knowledge.observations
for each row execute function knowledge.assert_document_origin();
--> statement-breakpoint

create trigger relationships_assert_document_origin
before insert or update on knowledge.relationship_observations
for each row execute function knowledge.assert_document_origin();
--> statement-breakpoint

create trigger structured_assert_document_origin
before insert or update on knowledge.structured_observations
for each row execute function knowledge.assert_document_origin();
--> statement-breakpoint

create trigger snapshots_assert_document_origin
before insert or update on knowledge.entity_snapshots
for each row execute function knowledge.assert_document_origin();
--> statement-breakpoint

create trigger asset_annotations_assert_document_origin
before insert or update on knowledge.asset_annotations
for each row execute function knowledge.assert_asset_annotation_origin();
--> statement-breakpoint

create trigger asset_entities_assert_document_origin
before insert or update on knowledge.asset_entities
for each row execute function knowledge.assert_document_origin();
--> statement-breakpoint

create trigger search_documents_assert_document_origin
before insert or update on knowledge.search_documents
for each row execute function knowledge.assert_document_origin();
--> statement-breakpoint

create trigger source_documents_prevent_rewrite
before update on source.documents
for each row execute function source.prevent_canonical_source_rewrite();
--> statement-breakpoint

create trigger entity_names_prevent_published_mutation
before update or delete on knowledge.entity_names
for each row execute function knowledge.prevent_published_mutation();
--> statement-breakpoint

create trigger observations_prevent_published_mutation
before update or delete on knowledge.observations
for each row execute function knowledge.prevent_published_mutation();
--> statement-breakpoint

create trigger relationships_prevent_published_mutation
before update or delete on knowledge.relationship_observations
for each row execute function knowledge.prevent_published_mutation();
--> statement-breakpoint

create trigger structured_prevent_published_mutation
before update or delete on knowledge.structured_observations
for each row execute function knowledge.prevent_published_mutation();
--> statement-breakpoint

create trigger snapshots_prevent_published_mutation
before update or delete on knowledge.entity_snapshots
for each row execute function knowledge.prevent_published_mutation();
--> statement-breakpoint

create trigger asset_entities_prevent_published_mutation
before update or delete on knowledge.asset_entities
for each row execute function knowledge.prevent_published_mutation();
--> statement-breakpoint

create trigger search_documents_prevent_published_mutation
before update or delete on knowledge.search_documents
for each row execute function knowledge.prevent_published_mutation();
--> statement-breakpoint

create trigger asset_annotations_prevent_published_mutation
before update or delete on knowledge.asset_annotations
for each row execute function knowledge.prevent_published_asset_mutation();
