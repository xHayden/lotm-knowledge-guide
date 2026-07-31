insert into knowledge.claim_adjudications (
  book_id,
  claim_kind,
  claim_id,
  action,
  reason_code,
  ingestion_run_id
)
select
  claim.book_id,
  claim.claim_kind,
  claim.claim_id,
  'publish',
  'MIGRATED_PUBLISHED_STATE',
  claim.ingestion_run_id
from (
  select
    book_id,
    'entity_name'::text as claim_kind,
    id as claim_id,
    extraction_run_id as ingestion_run_id
  from knowledge.entity_names
  where publication_state = 'published'

  union all

  select
    book_id,
    'observation'::text,
    id,
    extraction_run_id
  from knowledge.observations
  where publication_state = 'published'

  union all

  select
    book_id,
    'relationship'::text,
    id,
    extraction_run_id
  from knowledge.relationship_observations
  where publication_state = 'published'

  union all

  select
    book_id,
    'structured_detail'::text,
    id,
    extraction_run_id
  from knowledge.structured_observations
  where publication_state = 'published'
) as claim
where not exists (
  select 1
  from knowledge.claim_adjudications as existing
  where existing.claim_kind = claim.claim_kind
    and existing.claim_id = claim.claim_id
);
