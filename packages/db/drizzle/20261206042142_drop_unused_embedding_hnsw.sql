-- No query used this HNSW index, and a plan that did would have cut recall.
-- The historian's prior-entity probe, the reader's semantic lane and the
-- search audit all planned an exact scan (bitmap on visible_from_chapter, or a
-- MATERIALIZED CTE) with and without `enable_seqscan`. With sequential, bitmap
-- and sort plans disabled, the historian probe used the index and returned 4
-- of 32 rows, because `hnsw.ef_search` (default 40) bounds the candidates
-- before the chapter, entity and adjudication filters run. On a scratch copy
-- of run f, every recorded probe returned byte-identical rows before and after
-- this drop. The index would be about 2.8 GB at 1,430 chapters.
DROP INDEX "knowledge"."search_documents_embedding_idx";
