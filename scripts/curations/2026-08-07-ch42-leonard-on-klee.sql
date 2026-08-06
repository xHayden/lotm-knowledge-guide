-- Curation: retract the "Leonard" name row wrongly bound to the Klee entity
-- (2026-08-07). At ch42 two recall mentions of Leonard ("Leonard did not
-- respond. He seemed to be in deep thought.", blocks b80/b84) were resolved to
-- the same-chapter Klee referent despite two exact prior Leonard candidates -
-- the CURRENT-card wrong-merge class the resolver-card-v2 design explicitly
-- scoped out (same class as the audited ch18/ch20 cases). The chimera entity
-- carries zero claims, so this one name row is the entire damage; the real
-- Leonard entity (1cda9658..., "Leonard Mitchell"/"Leonard") is untouched.
-- Reversible: latest-action-wins.
insert into knowledge.claim_adjudications
  (book_id, claim_kind, claim_id, action, reason_code)
select n.book_id, 'entity_name', n.id, 'retract', 'IDENTITY_WRONG_MERGE_CURATION'
from knowledge.entity_names n
where n.id = '5ec89278-9c0f-4a58-9cb0-f55609a682d1'::uuid
  and coalesce((
    select a.action from knowledge.claim_adjudications a
    where a.claim_kind = 'entity_name' and a.claim_id = n.id
    order by a.recorded_at desc, a.id desc limit 1
  ), 'publish') <> 'retract';
