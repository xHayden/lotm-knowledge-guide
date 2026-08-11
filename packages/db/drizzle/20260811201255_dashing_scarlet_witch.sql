CREATE TABLE "knowledge"."entity_kind_assignment_evidence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_kind_assignment_id" uuid NOT NULL,
	"evidence_span_id" uuid NOT NULL,
	"evidence_role" text NOT NULL,
	"evidence_order" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entity_kind_assignment_evidence_role_known" CHECK ("knowledge"."entity_kind_assignment_evidence"."evidence_role" in ('primary', 'supporting')),
	CONSTRAINT "entity_kind_assignment_evidence_role_order_valid" CHECK (("knowledge"."entity_kind_assignment_evidence"."evidence_role" = 'primary' and "knowledge"."entity_kind_assignment_evidence"."evidence_order" = 0)
        or ("knowledge"."entity_kind_assignment_evidence"."evidence_role" = 'supporting' and "knowledge"."entity_kind_assignment_evidence"."evidence_order" > 0))
);
--> statement-breakpoint
CREATE TABLE "knowledge"."entity_kind_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"evidence_span_id" uuid NOT NULL,
	"source_document_id" uuid NOT NULL,
	"origin_chapter" integer NOT NULL,
	"visible_from_chapter" integer NOT NULL,
	"kind" "knowledge"."entity_kind" NOT NULL,
	"publication_state" "knowledge"."publication_state" DEFAULT 'candidate' NOT NULL,
	"extraction_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visible_from_not_before_origin" CHECK ("knowledge"."entity_kind_assignments"."visible_from_chapter" >= "knowledge"."entity_kind_assignments"."origin_chapter"),
	CONSTRAINT "origin_chapter_positive" CHECK ("knowledge"."entity_kind_assignments"."origin_chapter" > 0),
	CONSTRAINT "visible_from_chapter_positive" CHECK ("knowledge"."entity_kind_assignments"."visible_from_chapter" > 0)
);
--> statement-breakpoint
ALTER TABLE "knowledge"."artifact_dependencies" DROP CONSTRAINT "artifact_dependencies_kinds_known";--> statement-breakpoint
ALTER TABLE "knowledge"."claim_adjudications" DROP CONSTRAINT "claim_adjudications_kind_known";--> statement-breakpoint
ALTER TABLE "knowledge"."entity_kind_assignment_evidence" ADD CONSTRAINT "entity_kind_assignment_evidence_entity_kind_assignment_id_entity_kind_assignments_id_fk" FOREIGN KEY ("entity_kind_assignment_id") REFERENCES "knowledge"."entity_kind_assignments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_kind_assignment_evidence" ADD CONSTRAINT "entity_kind_assignment_evidence_evidence_span_id_evidence_spans_id_fk" FOREIGN KEY ("evidence_span_id") REFERENCES "knowledge"."evidence_spans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_kind_assignments" ADD CONSTRAINT "entity_kind_assignments_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_kind_assignments" ADD CONSTRAINT "entity_kind_assignments_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_kind_assignments" ADD CONSTRAINT "entity_kind_assignments_evidence_span_id_evidence_spans_id_fk" FOREIGN KEY ("evidence_span_id") REFERENCES "knowledge"."evidence_spans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_kind_assignments" ADD CONSTRAINT "entity_kind_assignments_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "source"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_kind_assignments" ADD CONSTRAINT "entity_kind_assignments_extraction_run_id_ingestion_runs_id_fk" FOREIGN KEY ("extraction_run_id") REFERENCES "knowledge"."ingestion_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "entity_kind_assignment_evidence_order_idx" ON "knowledge"."entity_kind_assignment_evidence" USING btree ("entity_kind_assignment_id","evidence_order");--> statement-breakpoint
CREATE UNIQUE INDEX "entity_kind_assignment_evidence_span_idx" ON "knowledge"."entity_kind_assignment_evidence" USING btree ("entity_kind_assignment_id","evidence_span_id");--> statement-breakpoint
CREATE INDEX "entity_kind_assignment_evidence_span_lookup_idx" ON "knowledge"."entity_kind_assignment_evidence" USING btree ("evidence_span_id");--> statement-breakpoint
CREATE UNIQUE INDEX "entity_kind_assignments_boundary_idx" ON "knowledge"."entity_kind_assignments" USING btree ("book_id","entity_id","visible_from_chapter");--> statement-breakpoint
CREATE INDEX "entity_kind_assignments_entity_chapter_idx" ON "knowledge"."entity_kind_assignments" USING btree ("entity_id","visible_from_chapter" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "knowledge"."artifact_dependencies" ADD CONSTRAINT "artifact_dependencies_kinds_known" CHECK ("knowledge"."artifact_dependencies"."derived_kind" in ('snapshot', 'entity_presentation', 'search_document', 'image_annotation', 'redirect')
        and "knowledge"."artifact_dependencies"."input_kind" in ('asset_placement', 'evidence_span', 'entity_kind', 'entity_name', 'observation', 'relationship', 'structured_detail', 'image_annotation'));--> statement-breakpoint
ALTER TABLE "knowledge"."claim_adjudications" ADD CONSTRAINT "claim_adjudications_kind_known" CHECK ("knowledge"."claim_adjudications"."claim_kind" in ('entity_kind', 'entity_name', 'entity_presentation', 'observation', 'relationship', 'structured_detail', 'snapshot', 'image_annotation'));--> statement-breakpoint

create trigger entity_kind_assignments_assert_document_origin
before insert or update on knowledge.entity_kind_assignments
for each row execute function knowledge.assert_document_origin();
--> statement-breakpoint

create trigger entity_kind_assignments_assert_evidence
before insert or update on knowledge.entity_kind_assignments
for each row execute function knowledge.assert_claim_evidence();
--> statement-breakpoint

create trigger entity_kind_assignments_prevent_published_mutation
before update or delete on knowledge.entity_kind_assignments
for each row execute function knowledge.prevent_published_mutation();
--> statement-breakpoint

with initial_kind_assignments as (
  select
    gen_random_uuid() as id,
    entity.book_id,
    entity.id as entity_id,
    initial_name.evidence_span_id,
    initial_name.source_document_id,
    initial_name.origin_chapter,
    initial_name.visible_from_chapter,
    entity.internal_kind_hint as kind,
    initial_name.extraction_run_id,
    entity.created_at
  from knowledge.entities entity
  join lateral (
    select
      name.evidence_span_id,
      name.source_document_id,
      name.origin_chapter,
      name.visible_from_chapter,
      name.extraction_run_id
    from knowledge.entity_names name
    where name.entity_id = entity.id
      and name.publication_state = 'published'
    order by
      name.visible_from_chapter,
      name.created_at,
      name.id
    limit 1
  ) initial_name on true
), inserted_kind_assignments as (
  insert into knowledge.entity_kind_assignments (
    id,
    book_id,
    entity_id,
    evidence_span_id,
    source_document_id,
    origin_chapter,
    visible_from_chapter,
    kind,
    publication_state,
    extraction_run_id,
    created_at
  )
  select
    initial.id,
    initial.book_id,
    initial.entity_id,
    initial.evidence_span_id,
    initial.source_document_id,
    initial.origin_chapter,
    initial.visible_from_chapter,
    initial.kind,
    'published',
    initial.extraction_run_id,
    initial.created_at
  from initial_kind_assignments initial
  on conflict (book_id, entity_id, visible_from_chapter) do nothing
  returning id, book_id, extraction_run_id
)
insert into knowledge.claim_adjudications (
  book_id,
  claim_kind,
  claim_id,
  action,
  reason_code,
  ingestion_run_id
)
select
  inserted.book_id,
  'entity_kind',
  inserted.id,
  'publish',
  'MIGRATED_INITIAL_ENTITY_KIND',
  inserted.extraction_run_id
from inserted_kind_assignments inserted;
--> statement-breakpoint

insert into knowledge.entity_kind_assignment_evidence (
  entity_kind_assignment_id,
  evidence_span_id,
  evidence_role,
  evidence_order
)
select
  assignment.id,
  assignment.evidence_span_id,
  'primary',
  0
from knowledge.entity_kind_assignments assignment
join knowledge.evidence_spans source_evidence
  on source_evidence.id = assignment.evidence_span_id
  and source_evidence.book_id = assignment.book_id
  and source_evidence.source_document_id = assignment.source_document_id
  and source_evidence.origin_chapter = assignment.origin_chapter
  and source_evidence.extraction_run_id is not distinct from assignment.extraction_run_id
  and source_evidence.publication_state = 'published'
where not exists (
  select 1
  from knowledge.entity_kind_assignment_evidence existing
  where existing.entity_kind_assignment_id = assignment.id
    and existing.evidence_span_id = assignment.evidence_span_id
)
on conflict (entity_kind_assignment_id, evidence_span_id) do nothing;
--> statement-breakpoint

do $$
begin
  if exists (
    select 1
    from knowledge.entity_kind_assignments assignment
    where not exists (
      select 1
      from knowledge.entity_kind_assignment_evidence evidence
      where evidence.entity_kind_assignment_id = assignment.id
        and evidence.evidence_span_id = assignment.evidence_span_id
        and evidence.evidence_role = 'primary'
        and evidence.evidence_order = 0
    )
  ) then
    raise exception using
      errcode = '23514',
      message = 'SPOILER_GUARD_ENTITY_KIND_EVIDENCE_BACKFILL_MISMATCH';
  end if;
end;
$$;
--> statement-breakpoint

create or replace function knowledge.assert_entity_kind_assignment_evidence()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  assignment_primary_evidence_id uuid;
  assignment_book_id uuid;
  assignment_document_id uuid;
  assignment_chapter integer;
  assignment_run_id uuid;
  assignment_state knowledge.publication_state;
  evidence_book_id uuid;
  evidence_document_id uuid;
  evidence_chapter integer;
  evidence_run_id uuid;
  evidence_state knowledge.publication_state;
begin
  select
    assignment.evidence_span_id,
    assignment.book_id,
    assignment.source_document_id,
    assignment.origin_chapter,
    assignment.extraction_run_id,
    assignment.publication_state
  into
    assignment_primary_evidence_id,
    assignment_book_id,
    assignment_document_id,
    assignment_chapter,
    assignment_run_id,
    assignment_state
  from knowledge.entity_kind_assignments assignment
  where assignment.id = new.entity_kind_assignment_id;

  select
    evidence.book_id,
    evidence.source_document_id,
    evidence.origin_chapter,
    evidence.extraction_run_id,
    evidence.publication_state
  into
    evidence_book_id,
    evidence_document_id,
    evidence_chapter,
    evidence_run_id,
    evidence_state
  from knowledge.evidence_spans evidence
  where evidence.id = new.evidence_span_id;

  -- Evidence links are assembled while the assignment is private. Publication
  -- seals the complete ordered set; later inserts must publish a new temporal
  -- assignment instead of rewriting provenance in place.
  if assignment_state = 'published' then
    raise exception using
      errcode = '55000',
      message = 'SPOILER_GUARD_ENTITY_KIND_EVIDENCE_SET_SEALED';
  end if;

  if assignment_primary_evidence_id is null
    or evidence_book_id is null
    or evidence_state <> 'published'
    or evidence_book_id <> assignment_book_id
    or evidence_document_id <> assignment_document_id
    or evidence_chapter <> assignment_chapter
    or evidence_run_id is distinct from assignment_run_id then
    raise exception using
      errcode = '23514',
      message = 'SPOILER_GUARD_ENTITY_KIND_EVIDENCE_MISMATCH';
  end if;

  if (
    new.evidence_role = 'primary'
    and new.evidence_span_id <> assignment_primary_evidence_id
  ) or (
    new.evidence_role = 'supporting'
    and new.evidence_span_id = assignment_primary_evidence_id
  ) then
    raise exception using
      errcode = '23514',
      message = 'SPOILER_GUARD_ENTITY_KIND_EVIDENCE_ROLE_MISMATCH';
  end if;

  return new;
end;
$$;
--> statement-breakpoint

create or replace function knowledge.assert_entity_kind_assignment_evidence_set()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  assignment_id uuid;
  evidence_count integer;
  primary_count integer;
  maximum_order integer;
begin
  assignment_id := coalesce(
    (to_jsonb(new)->>'entity_kind_assignment_id')::uuid,
    (to_jsonb(new)->>'id')::uuid
  );

  select
    count(*),
    count(*) filter (where evidence.evidence_role = 'primary'),
    max(evidence.evidence_order)
  into evidence_count, primary_count, maximum_order
  from knowledge.entity_kind_assignment_evidence evidence
  where evidence.entity_kind_assignment_id = assignment_id;

  if evidence_count = 0
    or evidence_count > 9
    or primary_count <> 1
    or maximum_order <> evidence_count - 1 then
    raise exception using
      errcode = '23514',
      message = 'SPOILER_GUARD_ENTITY_KIND_EVIDENCE_SET_INVALID';
  end if;

  return new;
end;
$$;
--> statement-breakpoint

create or replace function knowledge.assert_entity_kind_assignment_evidence_publication()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  evidence_count integer;
  primary_count integer;
  maximum_order integer;
  role_mismatch_count integer;
  source_mismatch_count integer;
begin
  if new.publication_state <> 'published'
    or old.publication_state = 'published' then
    return new;
  end if;

  select
    count(*),
    count(*) filter (where link.evidence_role = 'primary'),
    max(link.evidence_order),
    count(*) filter (
      where (
        link.evidence_role = 'primary'
        and link.evidence_span_id <> new.evidence_span_id
      ) or (
        link.evidence_role = 'supporting'
        and link.evidence_span_id = new.evidence_span_id
      )
    ),
    count(*) filter (
      where evidence.id is null
        or evidence.publication_state <> 'published'
        or evidence.book_id <> new.book_id
        or evidence.source_document_id <> new.source_document_id
        or evidence.origin_chapter <> new.origin_chapter
        or evidence.extraction_run_id is distinct from new.extraction_run_id
    )
  into
    evidence_count,
    primary_count,
    maximum_order,
    role_mismatch_count,
    source_mismatch_count
  from knowledge.entity_kind_assignment_evidence link
  left join knowledge.evidence_spans evidence
    on evidence.id = link.evidence_span_id
  where link.entity_kind_assignment_id = new.id;

  if evidence_count = 0
    or evidence_count > 9
    or primary_count <> 1
    or maximum_order <> evidence_count - 1 then
    raise exception using
      errcode = '23514',
      message = 'SPOILER_GUARD_ENTITY_KIND_EVIDENCE_SET_INVALID';
  end if;

  if role_mismatch_count > 0 then
    raise exception using
      errcode = '23514',
      message = 'SPOILER_GUARD_ENTITY_KIND_EVIDENCE_ROLE_MISMATCH';
  end if;

  if source_mismatch_count > 0 then
    raise exception using
      errcode = '23514',
      message = 'SPOILER_GUARD_ENTITY_KIND_EVIDENCE_MISMATCH';
  end if;

  return new;
end;
$$;
--> statement-breakpoint

create or replace function knowledge.prevent_entity_kind_assignment_evidence_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using
    errcode = '55000',
    message = 'SPOILER_GUARD_ENTITY_KIND_EVIDENCE_IS_APPEND_ONLY';
end;
$$;
--> statement-breakpoint

create trigger entity_kind_assignment_evidence_assert_source
before insert on knowledge.entity_kind_assignment_evidence
for each row execute function knowledge.assert_entity_kind_assignment_evidence();
--> statement-breakpoint

create constraint trigger entity_kind_assignments_assert_evidence_set
after insert on knowledge.entity_kind_assignments
deferrable initially deferred
for each row execute function knowledge.assert_entity_kind_assignment_evidence_set();
--> statement-breakpoint

create constraint trigger entity_kind_assignment_evidence_assert_set
after insert on knowledge.entity_kind_assignment_evidence
deferrable initially deferred
for each row execute function knowledge.assert_entity_kind_assignment_evidence_set();
--> statement-breakpoint

create trigger entity_kind_assignments_assert_evidence_publication
before update on knowledge.entity_kind_assignments
for each row execute function knowledge.assert_entity_kind_assignment_evidence_publication();
--> statement-breakpoint

create trigger entity_kind_assignment_evidence_prevent_mutation
before update or delete on knowledge.entity_kind_assignment_evidence
for each row execute function knowledge.prevent_entity_kind_assignment_evidence_mutation();