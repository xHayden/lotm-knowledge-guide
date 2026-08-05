-- Curation: retract matrix-fused relationship edges (2026-08-06).
--
-- The 4 made_to_bow_to rows (ch4) are semantically inverted: the subject
-- (Roselle) is the CAUSER, the predicate reads passively, and the true
-- bow-target (Intis Republic) is not an endpoint at all. The evidence endpoint
-- is a comma-list collective kept as one member, and the pair Roselle->Loen
-- Kingdom is duplicated. Never-drop holds: the correct fact already exists as a
-- published observation on the Roselle entity ("Roselle Gustav made several
-- powerful Northern Continent nations, including the Loen Kingdom and
-- Feynapotter, bow down to the Intis Republic"). Verified: retraction flips no
-- article-eligibility decision (the two entities whose only edge this was are
-- name-headed places that remain articles).
--
-- Reversible: claim_adjudications is latest-action-wins.
insert into knowledge.claim_adjudications
  (book_id, claim_kind, claim_id, action, reason_code)
select r.book_id, 'relationship', r.id, 'retract', 'MATRIX_FUSED_PREDICATE_CURATION'
from knowledge.relationship_observations r
where r.publication_state = 'published'
  and r.predicate ~ '^(?:was_|is_|are_|were_)?(?:made|forced|caused|let|had)_to_'
  and coalesce((
    select a.action from knowledge.claim_adjudications a
    where a.claim_kind = 'relationship' and a.claim_id = r.id
    order by a.recorded_at desc, a.id desc limit 1
  ), 'publish') <> 'retract';
