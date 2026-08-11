import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import {
  visibleEntityKindAssignmentChapterSql,
  visibleEntityKindAssignmentIdSql,
  visibleEntityKindEvidenceSql,
  visibleEntityKindSql,
} from "./entity-kinds";

const render = (fragment: SQL<unknown>) =>
  new PgDialect().sqlToQuery(fragment.getSQL());

describe("chapter-visible entity kind resolution", () => {
  it("selects only the latest published, active assignment within the chapter boundary", () => {
    const query = render(
      visibleEntityKindSql({ bookId: "book-id", chapter: 14 }),
    );

    expect(query.sql).toContain(
      'from "knowledge"."entity_kind_assignments" kind_assignment',
    );
    expect(query.sql).toContain(
      "kind_assignment.publication_state = 'published'",
    );
    expect(query.sql).toContain(
      'kind_assignment.entity_id = "knowledge"."entities"."id"',
    );
    expect(query.sql).toContain("kind_assignment.visible_from_chapter <= $");
    expect(query.sql).toContain(
      'from "knowledge"."claim_adjudications" adjudication',
    );
    expect(query.sql).toContain(
      "order by\n      kind_assignment.visible_from_chapter desc",
    );
    expect(query.params).toEqual(["book-id", 14, "entity_kind", "book-id", 14]);
  });

  it("falls back to the creation-time kind hint only for entities without kind history", () => {
    const query = render(
      visibleEntityKindSql({ bookId: "book-id", chapter: 14 }),
    );

    expect(query.sql).toContain(
      'from "knowledge"."entity_kind_assignments" kind_history',
    );
    expect(query.sql).toContain("then 'unknown'::knowledge.entity_kind");
    expect(query.sql).toContain('"knowledge"."entities"."internal_kind_hint"');
  });

  it("orders after active-claim filtering so retraction reveals the prior active assignment", () => {
    const query = render(
      visibleEntityKindSql({ bookId: "book-id", chapter: 20 }),
    );

    const activeFilter = query.sql.indexOf(
      'from "knowledge"."claim_adjudications" adjudication',
    );
    const latestAssignmentOrder = query.sql.indexOf(
      "order by\n      kind_assignment.visible_from_chapter desc",
    );
    expect(activeFilter).toBeGreaterThan(-1);
    expect(latestAssignmentOrder).toBeGreaterThan(activeFilter);
  });

  it("exposes the exact active assignment provenance without a legacy fallback", () => {
    const id = render(
      visibleEntityKindAssignmentIdSql({ bookId: "book-id", chapter: 14 }),
    );
    const chapter = render(
      visibleEntityKindAssignmentChapterSql({
        bookId: "book-id",
        chapter: 14,
      }),
    );

    expect(id.sql).toContain("select kind_assignment.id");
    expect(chapter.sql).toContain(
      "select kind_assignment.visible_from_chapter",
    );
    expect(id.sql).not.toContain("internal_kind_hint");
    expect(id.params).toEqual(["book-id", 14, "entity_kind"]);
  });

  it("reads ordered multi-span provenance through the same active assignment selector", () => {
    const query = render(
      visibleEntityKindEvidenceSql({ bookId: "book-id", chapter: 14 }),
    );

    expect(query.sql).toContain(
      'from "knowledge"."entity_kind_assignment_evidence" kind_evidence',
    );
    expect(query.sql).toContain("order by kind_evidence.evidence_order");
    expect(query.sql).toContain(
      'from "knowledge"."entity_kind_assignments" kind_assignment',
    );
    expect(query.sql).toContain(
      'from "knowledge"."claim_adjudications" adjudication',
    );
    expect(query.params).toEqual(["book-id", 14, "entity_kind"]);
  });
});
