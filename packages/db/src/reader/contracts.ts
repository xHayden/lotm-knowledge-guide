import { z } from "zod";
import type {
  ClaimKind,
  EntityKind,
  EpistemicStatus,
  Importance,
  ResolutionDesignationKind,
} from "../domain";
import { readerEmbeddingDimensions } from "../domain";

export const queryEmbeddingSchema = z
  .array(z.number())
  .length(readerEmbeddingDimensions);

export const searchInputSchema = z.object({
  query: z.string().trim().min(1).max(300),
  embedding: queryEmbeddingSchema.nullable().default(null),
  limit: z.number().int().min(1).max(50).default(20),
});

export type SearchInput = z.infer<typeof searchInputSchema>;

export interface ReaderTopic {
  entityId: string;
  slug: string;
  name: string;
  sourceName?: string;
  description?: string;
  firstKnownChapter: number;
  kind?: EntityKind;
  nameKind?: ResolutionDesignationKind;
}

export interface ReaderObservation {
  id: string;
  chapter: number;
  sequence: number;
  text: string;
  quote: string | null;
  /** One-based paragraph position within the immutable chapter document. */
  sourceParagraph: number | null;
  /**
   * The claim's evidence span: its source block and code-point range in that
   * block. Read for own facts and Context rows; other claims leave it unset.
   */
  evidenceBlockId?: string;
  evidenceStart?: number;
  evidenceEnd?: number;
  importance: Importance;
  status: EpistemicStatus;
}

export interface ReaderStructuredDetail extends ReaderObservation {
  kind: string;
  position: number | null;
  amount: string | null;
  unit: string | null;
}

/**
 * A structured detail whose related entity is an evidence-backed graph
 * endpoint. It remains a structured fact in storage while participating in
 * reader navigation from either side.
 */
export interface ReaderStructuredConnection
  extends ReaderStructuredDetail {
  direction: "outgoing" | "incoming";
  relatedTopic: ReaderTopic;
  relevance: number;
}

export interface ReaderRelationship extends ReaderObservation {
  predicate: string;
  direction: "outgoing" | "incoming";
  relatedTopic: ReaderTopic;
  relevance: number;
  identityKind?:
    | "same_referent"
    | "renamed_designation"
    | "evolving_state_name"
    | null;
}

export interface ReaderAlias {
  id: string;
  name: string;
  kind: string;
  chapter: number;
}

export interface ReaderContextualMention extends ReaderObservation {
  kind: string;
  sourceClaimKind: Extract<
    ClaimKind,
    "observation" | "structured_detail"
  >;
  sourceTopic: ReaderTopic;
}

export interface ReaderChapterUpdate {
  snapshotId: string;
  chapter: number;
  items: Array<{ text: string; claimIds: string[] }>;
}

export interface ReaderEntityPage {
  topic: ReaderTopic;
  chapter: number;
  overviewStatus: "generated" | "evidence_fallback";
  summary: string | null;
  summaryChapter: number | null;
  /**
   * Every cumulative summary the corpus holds for this artifact at or below
   * the scope, ascending — the arc of what the guide understood, boundary by
   * boundary. The rows were always loaded for chapterUpdates and then
   * discarded; portrait generation is what finally consumes them.
   */
  summaryHistory: Array<{ chapter: number; summary: string }>;
  /**
   * DEAD CHANNEL, kept for contract stability: generation hardcodes
   * `keyPoints: []` (snapshots.ts) and 0 of 153 corpus snapshots carry one.
   * Do not build features on it; populating it is a deliberate editorial
   * feature, not a rendering fix.
   */
  keyPoints: string[];
  aliases: ReaderAlias[];
  observations: ReaderObservation[];
  structuredDetails: ReaderStructuredDetail[];
  structuredConnections: ReaderStructuredConnection[];
  relationships: ReaderRelationship[];
  contextualMentions: ReaderContextualMention[];
  chapterUpdates: ReaderChapterUpdate[];
}

export interface ReaderSearchResult extends ReaderTopic {
  excerpt: string;
  score: number;
}

export interface ReaderImage {
  annotationId: string;
  chapter: number;
  credit: string | null;
  width: number | null;
  height: number | null;
}
