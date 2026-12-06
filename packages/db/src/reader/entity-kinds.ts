import { sql, type SQLWrapper } from "drizzle-orm";
import type { EntityKind } from "../domain";
import { entities, entityKindAssignments } from "../schema";
import { activeClaimSql } from "./eligibility";

export interface EntityKindBoundary {
  readonly bookId: string;
  readonly chapter: number;
}

function visibleEntityKindAssignmentFieldSql<Output>(
  boundary: EntityKindBoundary,
  entityId: SQLWrapper,
  field: SQLWrapper,
) {
  return sql<Output>`(
    select ${field}
    from ${entityKindAssignments} kind_assignment
    where kind_assignment.book_id = ${boundary.bookId}
      and kind_assignment.entity_id = ${entityId}
      and kind_assignment.publication_state = 'published'
      and kind_assignment.visible_from_chapter <= ${boundary.chapter}
      and ${activeClaimSql("entity_kind", sql`kind_assignment.id`)}
    order by
      kind_assignment.visible_from_chapter desc,
      kind_assignment.created_at desc,
      kind_assignment.id desc
    limit 1
  )`;
}

/**
 * Latest active object classification visible at one reader/model boundary.
 *
 * Keep this correlated selector shared by every reader, Historian, and typed
 * audit query. Falling back to `internalKindHint` preserves legacy rows while
 * keeping that immutable creation-time value from becoming a later-chapter
 * classification authority.
 */
export function visibleEntityKindSql(
  boundary: EntityKindBoundary,
  entityId: SQLWrapper = sql`${entities.id}`,
  fallbackKind: SQLWrapper = sql`${entities.internalKindHint}`,
) {
  return sql<EntityKind>`coalesce(${visibleEntityKindAssignmentFieldSql<EntityKind>(
    boundary,
    entityId,
    sql`kind_assignment.kind`,
  )}, case
    when exists (
      select 1
      from ${entityKindAssignments} kind_history
      where kind_history.book_id = ${boundary.bookId}
        and kind_history.entity_id = ${entityId}
        and kind_history.publication_state = 'published'
        and kind_history.visible_from_chapter <= ${boundary.chapter}
    ) then 'unknown'::knowledge.entity_kind
    else ${fallbackKind}
  end)`;
}

/** The active assignment that supplied `visibleEntityKindSql`, if one exists. */
export function visibleEntityKindAssignmentIdSql(
  boundary: EntityKindBoundary,
  entityId: SQLWrapper = sql`${entities.id}`,
) {
  return visibleEntityKindAssignmentFieldSql<string | null>(
    boundary,
    entityId,
    sql`kind_assignment.id`,
  );
}
