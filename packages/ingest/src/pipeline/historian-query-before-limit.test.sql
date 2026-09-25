-- Read-only synthetic PostgreSQL probe. Run with:
-- psql "$TEST_DATABASE_URL" -XAt -f packages/ingest/src/pipeline/historian-query-before-limit.test.sql
-- Expected: t|t|t. Requires the same und-x-icu collation as production.
WITH facts(kind, id, book, entity, chapter, sequence, body, published, active) AS (
  SELECT kind, kind || '_recent_' || n, 'bookA', 'entityA', n + 1, n,
    'zzz', true, true
  FROM (VALUES ('plain'), ('structured')) AS lanes(kind)
  CROSS JOIN generate_series(1, 40) AS sequence(n)
  UNION ALL VALUES
    ('plain', 'old_plain_a', 'bookA', 'entityA', 1, 1, 'ΟΣ remembers', true, true),
    ('plain', 'old_plain_b', 'bookA', 'entityA', 1, 1, 'ΟΣ recalls', true, true),
    ('structured', 'old_struct', 'bookA', 'entityA', 1, 1, 'İ witness', true, true),
    ('plain', 'future', 'bookA', 'entityA', 51, 1, 'ΟΣ future', true, true),
    ('plain', 'inactive', 'bookA', 'entityA', 1, 1, 'ΟΣ inactive', true, false),
    ('structured', 'foreign_book', 'bookB', 'entityA', 1, 1, 'İ foreign', true, true),
    ('structured', 'foreign_entity', 'bookA', 'entityB', 1, 1, 'İ foreign', true, true),
    ('structured', 'unpublished', 'bookA', 'entityA', 1, 1, 'İ draft', false, true)
), eligible AS (
  SELECT * FROM facts
  WHERE book = 'bookA' AND entity = 'entityA' AND chapter <= 50
    AND published AND active
), matched AS (
  SELECT * FROM eligible
  WHERE strpos(lower(normalize(body, NFKC) COLLATE "und-x-icu"), 'ος') > 0
     OR strpos(lower(normalize(body, NFKC) COLLATE "und-x-icu"), 'i') > 0
), before_limit AS (
  SELECT *, row_number() OVER (
    PARTITION BY kind ORDER BY chapter DESC, sequence DESC, id
  ) AS lane_rank FROM matched
), after_limit AS (
  SELECT * FROM (
    SELECT *, row_number() OVER (
      PARTITION BY kind ORDER BY chapter DESC, sequence DESC, id
    ) AS lane_rank FROM eligible
  ) AS recent WHERE lane_rank <= 32
), selected AS (
  SELECT id, chapter FROM before_limit WHERE lane_rank <= 32
)
SELECT
  (SELECT array_agg(id ORDER BY chapter DESC, id) FROM selected)
    = ARRAY['old_plain_a', 'old_plain_b', 'old_struct'] AS older_facts_found,
  NOT EXISTS (
    SELECT 1 FROM after_limit
    WHERE strpos(lower(normalize(body, NFKC) COLLATE "und-x-icu"), 'ος') > 0
       OR strpos(lower(normalize(body, NFKC) COLLATE "und-x-icu"), 'i') > 0
  ) AS legacy_window_misses_them,
  (SELECT count(*) FROM selected) = 3 AS scope_exclusions_hold;
