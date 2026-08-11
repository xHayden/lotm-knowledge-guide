import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import {
  entities,
  entityKindAssignmentEvidence,
  entityKindAssignments,
  entityNames,
  observations,
  relationshipObservations,
  structuredObservations,
} from "./knowledge";
import { assetAnnotations, searchDocuments } from "./media-search";
import { books, documents } from "./source";

export const bookSchema = createSelectSchema(books);
export const sourceDocumentSchema = createSelectSchema(documents);
export const newSourceDocumentSchema = createInsertSchema(documents);

export const entitySchema = createSelectSchema(entities);
export const newEntitySchema = createInsertSchema(entities);
export const entityKindAssignmentSchema = createSelectSchema(
  entityKindAssignments,
);
export const newEntityKindAssignmentSchema = createInsertSchema(
  entityKindAssignments,
);
export const entityKindAssignmentEvidenceSchema = createSelectSchema(
  entityKindAssignmentEvidence,
);
export const newEntityKindAssignmentEvidenceSchema = createInsertSchema(
  entityKindAssignmentEvidence,
);
export const entityNameSchema = createSelectSchema(entityNames);
export const newEntityNameSchema = createInsertSchema(entityNames);
export const observationSchema = createSelectSchema(observations);
export const newObservationSchema = createInsertSchema(observations);
export const relationshipObservationSchema = createSelectSchema(
  relationshipObservations,
);
export const newRelationshipObservationSchema = createInsertSchema(
  relationshipObservations,
);
export const structuredObservationSchema = createSelectSchema(
  structuredObservations,
);
export const newStructuredObservationSchema = createInsertSchema(
  structuredObservations,
);

export const assetAnnotationSchema = createSelectSchema(assetAnnotations);
export const searchDocumentSchema = createSelectSchema(searchDocuments);
export const newSearchDocumentSchema = createInsertSchema(searchDocuments);
