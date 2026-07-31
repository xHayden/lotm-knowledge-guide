-- Custom SQL migration file, put your code below! --
create or replace function knowledge.assert_evidence_span()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  block_document_id uuid;
  block_start integer;
  block_end integer;
  block_text text;
  document_chapter integer;
  document_hash text;
  resolved_text text;
begin
  select
    block.document_id,
    block.start_code_point,
    block.end_code_point,
    block.exact_text,
    document.canonical_chapter,
    document.content_hash
  into
    block_document_id,
    block_start,
    block_end,
    block_text,
    document_chapter,
    document_hash
  from source.source_blocks block
  join source.documents document on document.id = block.document_id
  where block.id = new.source_block_id;

  if block_document_id is null
    or block_document_id <> new.source_document_id
    or document_chapter is null
    or document_chapter <> new.origin_chapter
    or document_hash <> new.source_content_hash then
    raise exception using
      errcode = '23514',
      message = 'SPOILER_GUARD_EVIDENCE_SOURCE_MISMATCH';
  end if;

  if new.start_code_point < block_start
    or new.end_code_point > block_end then
    raise exception using
      errcode = '23514',
      message = 'SPOILER_GUARD_EVIDENCE_OFFSETS_OUTSIDE_BLOCK';
  end if;

  resolved_text := substring(
    block_text
    from (new.start_code_point - block_start + 1)
    for (new.end_code_point - new.start_code_point)
  );

  if encode(extensions.digest(resolved_text, 'sha256'), 'hex')
    <> new.exact_text_hash then
    raise exception using
      errcode = '23514',
      message = 'SPOILER_GUARD_EVIDENCE_HASH_MISMATCH';
  end if;

  return new;
end;
$$;
--> statement-breakpoint

create or replace function knowledge.assert_claim_evidence()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  evidence_document_id uuid;
  evidence_chapter integer;
  evidence_state knowledge.publication_state;
begin
  select
    evidence.source_document_id,
    evidence.origin_chapter,
    evidence.publication_state
  into
    evidence_document_id,
    evidence_chapter,
    evidence_state
  from knowledge.evidence_spans evidence
  where evidence.id = new.evidence_span_id;

  if evidence_document_id is null
    or evidence_document_id <> new.source_document_id
    or evidence_chapter <> new.origin_chapter
    or evidence_state <> 'published' then
    raise exception using
      errcode = '23514',
      message = 'SPOILER_GUARD_CLAIM_EVIDENCE_MISMATCH';
  end if;

  return new;
end;
$$;
--> statement-breakpoint

create or replace function source.prevent_evidenced_block_rewrite()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (
    select 1
    from knowledge.evidence_spans evidence
    where evidence.source_block_id = old.id
  ) then
    raise exception using
      errcode = '55000',
      message = 'SPOILER_GUARD_EVIDENCED_SOURCE_BLOCK_IS_IMMUTABLE';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;
--> statement-breakpoint

create or replace function knowledge.assert_derived_dependency_label()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  row_state text;
  row_visible_from integer;
  dependency_count integer;
  maximum_dependency_chapter integer;
begin
  row_state := coalesce(
    to_jsonb(new)->>'publication_state',
    to_jsonb(new)->>'visibility_state'
  );
  if row_state <> 'published' then
    return new;
  end if;

  row_visible_from := (to_jsonb(new)->>'visible_from_chapter')::integer;
  select count(*), max(dependency.input_visible_from_chapter)
    into dependency_count, maximum_dependency_chapter
  from knowledge.artifact_dependencies dependency
  where dependency.derived_kind = tg_argv[0]
    and dependency.derived_id = new.id;

  if dependency_count = 0
    or row_visible_from is null
    or row_visible_from < maximum_dependency_chapter then
    raise exception using
      errcode = '23514',
      message = 'SPOILER_GUARD_DERIVED_DEPENDENCY_LABEL_INVALID';
  end if;
  return new;
end;
$$;
--> statement-breakpoint

create trigger evidence_spans_assert_source
before insert or update on knowledge.evidence_spans
for each row execute function knowledge.assert_evidence_span();
--> statement-breakpoint

create trigger evidence_spans_prevent_published_mutation
before update or delete on knowledge.evidence_spans
for each row execute function knowledge.prevent_published_mutation();
--> statement-breakpoint

create trigger source_blocks_prevent_evidenced_rewrite
before update or delete on source.source_blocks
for each row execute function source.prevent_evidenced_block_rewrite();
--> statement-breakpoint

create trigger entity_names_assert_evidence
before insert or update on knowledge.entity_names
for each row execute function knowledge.assert_claim_evidence();
--> statement-breakpoint

create trigger observations_assert_evidence
before insert or update on knowledge.observations
for each row execute function knowledge.assert_claim_evidence();
--> statement-breakpoint

create trigger relationships_assert_evidence
before insert or update on knowledge.relationship_observations
for each row execute function knowledge.assert_claim_evidence();
--> statement-breakpoint

create trigger structured_assert_evidence
before insert or update on knowledge.structured_observations
for each row execute function knowledge.assert_claim_evidence();
--> statement-breakpoint

create constraint trigger search_documents_assert_dependencies
after insert or update on knowledge.search_documents
deferrable initially deferred
for each row execute function knowledge.assert_derived_dependency_label(
  'search_document'
);
--> statement-breakpoint

create constraint trigger snapshots_assert_dependencies
after insert or update on knowledge.entity_snapshots
deferrable initially deferred
for each row execute function knowledge.assert_derived_dependency_label(
  'snapshot'
);
--> statement-breakpoint

create constraint trigger asset_annotations_assert_dependencies
after insert or update on knowledge.asset_annotations
deferrable initially deferred
for each row execute function knowledge.assert_derived_dependency_label(
  'image_annotation'
);
