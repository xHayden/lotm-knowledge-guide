-- Curation: retract three DERIVED editorial snapshots polluted by earlier
-- wrong-merges (2026-08-06). Snapshots are regenerable projection artifacts, so
-- never-drop holds trivially — the next editorial backfill rebuilds them from
-- the entity's claims under the current (fixed) pipeline.
--
--   * 8f8b928e on 3bcc8896 (ch17): an ORGANIZATION summary ("Unit Five is
--     responsible for incidents...") published on a person entity — the chimera
--     absorption behind the merged-heading blocker. The "Unit Five" NAME row is
--     deliberately NOT retracted: no other entity carries that designation, so
--     retraction would remove real knowledge from search (never-drop).
--   * 63a9f0fd (ch23) + 80d6b31d (ch24) on 74811be7: summaries LEADING with
--     Melissa facts on Klein's page. The underlying Melissa-subject
--     observations are likewise NOT retracted (they exist nowhere else — the
--     ch3 context-bleed attributed them here and the real Melissa entity never
--     received them); re-pointing them needs supersede machinery, tracked as a
--     follow-up. Regenerated summaries will not LEAD with them: the plan's
--     orientation requires a subject-defining claim, and "Melissa is..." fails
--     statementDefinesSubject for Klein.
--
-- Reversible: claim_adjudications is latest-action-wins.
insert into knowledge.claim_adjudications
  (book_id, claim_kind, claim_id, action, reason_code)
select s.book_id, 'snapshot', s.id, 'retract', 'DERIVED_SNAPSHOT_POISON_CURATION'
from knowledge.entity_snapshots s
where s.id in (
  '8f8b928e-1746-4b48-b477-4507da2f86f7'::uuid,
  '63a9f0fd-031a-440f-8dd2-036b304df3aa'::uuid,
  '80d6b31d-907b-4260-85df-c691bc7806b4'::uuid
)
  and coalesce((
    select a.action from knowledge.claim_adjudications a
    where a.claim_kind = 'snapshot' and a.claim_id = s.id
    order by a.recorded_at desc, a.id desc limit 1
  ), 'publish') <> 'retract';
