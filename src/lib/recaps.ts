// Moved to @lotm/reader-gen so the ingestion boundary stage, the ask agent,
// and the backfill share one implementation. Re-exported for app callers.
export {
  getChapterRecap,
  type ChapterRecap,
  type RecapModelConfig,
} from "@lotm/reader-gen";
