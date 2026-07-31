import { knowledgeSchema, sourceSchema } from "./namespaces";
import {
  entityKindValues,
  epistemicStatusValues,
  importanceValues,
  structuredDetailKindValues,
} from "../domain";

export const documentKind = sourceSchema.enum("document_kind", [
  "frontmatter",
  "chapter",
  "side_story",
  "backmatter",
  "unknown",
]);

export const parseState = sourceSchema.enum("parse_state", [
  "pending",
  "parsed",
  "quarantined",
  "failed",
]);

export const sourceBlockKind = sourceSchema.enum("source_block_kind", [
  "heading",
  "paragraph",
  "list_item",
  "blockquote",
  "caption",
]);

export const publicationState = knowledgeSchema.enum("publication_state", [
  "candidate",
  "quarantined",
  "published",
  "rejected",
]);

export const epistemicStatus = knowledgeSchema.enum(
  "epistemic_status",
  epistemicStatusValues,
);

export const importance = knowledgeSchema.enum(
  "importance",
  importanceValues,
);

export const entityKind = knowledgeSchema.enum(
  "entity_kind",
  entityKindValues,
);

export const structuredDetailKind = knowledgeSchema.enum(
  "structured_detail_kind",
  structuredDetailKindValues,
);

export const assetVisibilityState = knowledgeSchema.enum(
  "asset_visibility_state",
  ["quarantined", "candidate", "published", "rejected"],
);

export const ingestionStage = knowledgeSchema.enum("ingestion_stage", [
  "parse",
  "extract",
  "validate",
  "snapshot",
  "embed",
  "image",
  "reconcile",
  "publish",
]);

export const runState = knowledgeSchema.enum("run_state", [
  "pending",
  "running",
  "succeeded",
  "failed",
  "quarantined",
]);
