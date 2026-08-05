import { z } from "zod";
import {
  entityKindValues,
  epistemicStatusValues,
  importanceValues,
  structuredDetailKindValues,
} from "@lotm/db";
import {
  coerceSingleObject,
  tolerantArray,
  withKeyAliases,
} from "./schema-tolerance";

export {
  entityKindValues,
  importanceValues,
};
export const epistemicValues = epistemicStatusValues;
export const detailKindValues = structuredDetailKindValues;

const evidence = z.object({
  blockId: z.string().min(1),
  evidenceQuote: z.string().min(1).max(600),
});

const annotation = z.object({
  candidateId: z.string().min(1),
  readerText: z.string().min(1).max(800),
  importance: z.enum(importanceValues),
  epistemicStatus: z.enum(epistemicValues),
  confidence: z.number().min(0).max(1),
  ...evidence.shape,
});

export const extractionOutputSchema = z.object({
  entities: z.array(
    z.object({
      candidateId: z.string().min(1),
      ref: z.string().min(1),
      preferredName: z.string().min(1).max(200),
      kind: z.enum(entityKindValues),
      nameKind: z
        .enum([
          "name",
          "alias",
          "title",
          "translation",
          "provisional",
        ])
        .optional(),
      ...evidence.shape,
    }),
  ),
  aliases: z.array(
    z.object({
      candidateId: z.string().min(1),
      entityRef: z.string().min(1),
      name: z.string().min(1).max(200),
      nameKind: z.enum([
        "name",
        "alias",
        "title",
        "translation",
        "provisional",
      ]),
      ...evidence.shape,
    }),
  ),
  observations: z.array(
    annotation.extend({
      entityRef: z.string().min(1),
    }),
  ),
  relationships: z.array(
    annotation.extend({
      subjectRef: z.string().min(1),
      predicate: z.string().min(1).max(100),
      objectRef: z.string().min(1),
    }),
  ),
  details: z.array(
    annotation.extend({
      subjectRef: z.string().min(1),
      relatedRef: z.string().min(1).nullable(),
      detailKind: z.enum(detailKindValues),
      position: z.number().int().nonnegative().nullable(),
      amount: z.string().max(100).nullable(),
      unit: z.string().max(100).nullable(),
    }),
  ),
});

export type ExtractionOutput = z.infer<typeof extractionOutputSchema>;

const wireDesignationKind = z.enum([
  "name",
  "alias",
  "title",
  "translation",
  "provisional",
]);

// Model-facing entity kind. The JSON schema still advertises the full enum to
// the model (z.toJSONSchema keeps the enum through .catch and adds it as the
// default), so generation is guided as before — but a stray, out-of-enum value
// coerces to "unknown" instead of throwing OLLAMA_STRUCTURED_SCHEMA_INVALID and
// hard-failing the whole chapter's extract. "unknown" is a real EntityKind the
// pipeline already handles (extract.ts also falls back to it), and the entity
// phases route both the wire and tolerant attempts through this same schema, so
// without this a single bad kind aborts the chapter with no lenient retry.
const wireEntityKind = z.enum(entityKindValues).catch("unknown");
const wireAnnotation = annotation.omit({ confidence: true });

/**
 * The model wire contract contains only decisions the model actually owns.
 * Publication confidence is fixed to 1 after semantic review, so asking the
 * model to reproduce it added a brittle failure mode without information.
 * Narrow, lossless numeric spellings are accepted for structured quantities;
 * semantic enums, references, and evidence remain strict.
 */
export const wireExtractionOutputSchema = z.object({
  entities: z.array(
    extractionOutputSchema.shape.entities.element.extend({
      kind: wireEntityKind,
      nameKind: wireDesignationKind,
    }),
  ),
  aliases: extractionOutputSchema.shape.aliases,
  observations: z.array(
    wireAnnotation.extend({
      entityRef: z.string().min(1),
    }),
  ),
  relationships: z.array(
    wireAnnotation.extend({
      subjectRef: z.string().min(1),
      predicate: z.string().min(1).max(100),
      objectRef: z.string().min(1),
      // Model-owned durability judgment: a durable state/standing relation vs a
      // one-off scene event. Tolerant-defaulted to durable so a missing or
      // invalid label never drops an edge; only an explicit "episodic" label
      // demotes the candidate to an observation at wire normalization.
      durability: z
        .enum(["durable", "episodic"])
        .catch("durable")
        .default("durable"),
    }),
  ),
  details: z.array(
    wireAnnotation.extend({
      subjectRef: z.string().min(1),
      relatedRef: z.string().min(1).nullable(),
      detailKind: z.enum(detailKindValues),
      position: z
        .union([
          z.number().int().nonnegative(),
          z.string().regex(/^(?:0|[1-9]\d*)$/u),
        ])
        .nullable(),
      amount: z
        .union([z.string().max(100), z.number().finite()])
        .nullable(),
      unit: z.string().max(100).nullable(),
    }),
  ),
});

export type WireExtractionOutput = z.infer<
  typeof wireExtractionOutputSchema
>;

// Each claim/entity array is forgiving on the PARSE side: an omitted array is
// [], an object mistakenly wrapped in a one-element array is unwrapped, and a
// non-object item is dropped rather than failing the whole parse. normalizeWire-
// Output still per-item validates the survivors against the real field rules.
const tolerantRecordArray = () =>
  tolerantArray(coerceSingleObject(z.record(z.string(), z.unknown())));

export const tolerantWireExtractionOutputSchema = z.object({
  entities: tolerantRecordArray(),
  aliases: tolerantRecordArray(),
  observations: tolerantRecordArray(),
  relationships: tolerantRecordArray(),
  details: tolerantRecordArray(),
});

export type TolerantWireExtractionOutput = z.infer<
  typeof tolerantWireExtractionOutputSchema
>;

export const wireEntityAliasOutputSchema = wireExtractionOutputSchema.pick({
  entities: true,
  aliases: true,
});
export const tolerantEntityAliasOutputSchema =
  tolerantWireExtractionOutputSchema.pick({
    entities: true,
    aliases: true,
  });

export const referentGapResolutionSchema = z.object({
  gapId: z.string().min(1),
  disposition: z.enum([
    "referent_proposed",
    "no_durable_referent",
  ]),
  rationale: z.string().min(1).max(300),
});

export type ReferentGapResolution = z.infer<
  typeof referentGapResolutionSchema
>;

export const wireEntityRecallOutputSchema =
  wireEntityAliasOutputSchema.extend({
    gapResolutions: z.array(referentGapResolutionSchema),
  });
export const tolerantEntityRecallOutputSchema =
  tolerantEntityAliasOutputSchema.extend({
    gapResolutions: z.array(z.record(z.string(), z.unknown())),
  });

export const wireObservationOutputSchema = wireExtractionOutputSchema.pick({
  observations: true,
});
export const tolerantObservationOutputSchema =
  tolerantWireExtractionOutputSchema.pick({
    observations: true,
  });

export const wireRelationshipDetailOutputSchema =
  wireExtractionOutputSchema.pick({
    relationships: true,
    details: true,
  });
export const tolerantRelationshipDetailOutputSchema =
  tolerantWireExtractionOutputSchema.pick({
    relationships: true,
    details: true,
  });

export const wireRelationshipOutputSchema =
  wireExtractionOutputSchema.pick({
    relationships: true,
  });
export const tolerantRelationshipOutputSchema =
  tolerantWireExtractionOutputSchema.pick({
    relationships: true,
  });

export const wireClaimOutputSchema = wireExtractionOutputSchema.pick({
  observations: true,
  relationships: true,
  details: true,
});
export const tolerantClaimOutputSchema =
  tolerantWireExtractionOutputSchema.pick({
    observations: true,
    relationships: true,
    details: true,
  });

export const targetedGapResolutionSchema = z.object({
  gapId: z.string().min(1),
  disposition: z.enum(["claim_proposed", "no_material_claim"]),
  rationale: z.string().min(1).max(300),
});

export type TargetedGapResolution = z.infer<
  typeof targetedGapResolutionSchema
>;

export const wireTargetedGleaningOutputSchema =
  wireExtractionOutputSchema.pick({
    observations: true,
    relationships: true,
    details: true,
  }).extend({
    gapResolutions: z.array(targetedGapResolutionSchema),
  });
export const tolerantTargetedGleaningOutputSchema =
  tolerantWireExtractionOutputSchema.pick({
    observations: true,
    relationships: true,
    details: true,
  }).extend({
    gapResolutions: z.array(z.record(z.string(), z.unknown())),
  });

// Result-PARSE schemas for the recall/gleaning phases. Their entity/claim arrays
// are lenient so a single malformed item is salvaged by normalizeWireOutput. The
// gapResolutions parse leniently too: the local model is not grammar-constrained,
// so it does mistype a key ("RATIONLE" for "rationale") or emit an item shape it
// shouldn't. withKeyAliases repairs a single key typo (preserving the real
// rationale), the disposition enum .catch()es to the no-op value, and a
// resolution missing its gapId is dropped — which just leaves that gap
// UNRESOLVED (never falsely closed), so coverage reconciliation re-runs it. The
// wire/format schema below stays strict, so the model is still asked for the
// exact shape.
const gapResolutionKeys = ["gapId", "disposition", "rationale"] as const;
const tolerantReferentGapResolutionSchema = withKeyAliases(
  coerceSingleObject(
    z.object({
      gapId: z.string().min(1),
      disposition: z
        .enum(["referent_proposed", "no_durable_referent"])
        .catch("no_durable_referent"),
      rationale: z.string().min(1).max(300).catch("(unspecified)"),
    }),
  ),
  gapResolutionKeys,
);
const tolerantTargetedGapResolutionSchema = withKeyAliases(
  coerceSingleObject(
    z.object({
      gapId: z.string().min(1),
      disposition: z
        .enum(["claim_proposed", "no_material_claim"])
        .catch("no_material_claim"),
      rationale: z.string().min(1).max(300).catch("(unspecified)"),
    }),
  ),
  gapResolutionKeys,
);
export const tolerantEntityRecallParseSchema =
  tolerantEntityAliasOutputSchema.extend({
    gapResolutions: tolerantArray(tolerantReferentGapResolutionSchema),
  });
export const tolerantTargetedGleaningParseSchema =
  tolerantTargetedGleaningOutputSchema.extend({
    gapResolutions: tolerantArray(tolerantTargetedGapResolutionSchema),
  });

export interface RegistryEntity {
  id: string;
  names: string[];
  kind: (typeof entityKindValues)[number];
}
