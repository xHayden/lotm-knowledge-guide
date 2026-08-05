-- Curation: retract identity wrong-merge name rows (2026-08-06).
--
-- Both wrong-merges are traced in knowledge.entity_resolution_decisions:
--   * ch12 "Melissa" -> existing candidate:1 (Klein, semantic-only 0.342) over
--     the exact-match Melissa candidate (0.406): a context-bleed model_decision
--     that planted Melissa's designations on the Klein entity 74811be7. Those
--     rows make Klein's reader heading "Melissa" at ch>=22 (latest proper
--     primary wins) and list Melissa as a Klein alias.
--   * ch19/20 mislinks planted Klein designations on 75829ca0, an entity born
--     at ch19 as "Ince Zangwill" (its ch19 snapshot describes the former
--     archbishop). The name-union anchor guard (G3) already ignores these rows;
--     retracting them also cleans the merged Ince page's alias list.
--
-- Mechanism: claim_adjudications is latest-action-wins, so this is reversible
-- by inserting a later 'publish' row for the same claim ids. Reader queries
-- filter through activeClaimSql, so retraction takes effect immediately without
-- mutating any published row. The prevent_published_mutation trigger is not
-- involved (no UPDATE/DELETE).
insert into knowledge.claim_adjudications
  (book_id, claim_kind, claim_id, action, reason_code)
select n.book_id, 'entity_name', n.id, 'retract', 'IDENTITY_WRONG_MERGE_CURATION'
from knowledge.entity_names n
where n.publication_state = 'published'
  and (
    (n.entity_id = '74811be7-a608-4f97-9bfd-7f14ca4a332d'
      and n.display_name in ('Melissa', 'Klein''s sister'))
    or
    (n.entity_id = '75829ca0-608c-4cf3-a4f2-442386c33286'
      and n.display_name in
        ('Klein', 'Klein Moretti', 'Benson''s brother', 'the original Klein'))
  )
  -- Idempotent: skip rows whose latest action is already 'retract'.
  and coalesce((
    select a.action from knowledge.claim_adjudications a
    where a.claim_kind = 'entity_name' and a.claim_id = n.id
    order by a.recorded_at desc, a.id desc limit 1
  ), 'publish') <> 'retract';
