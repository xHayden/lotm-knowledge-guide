import { z } from "zod";

export const maximumFocusedEvidenceQuoteLength = 600;

export const focusedEvidenceExactQuoteSchema = z
  .string()
  .min(1)
  .max(maximumFocusedEvidenceQuoteLength)
  .refine((value) => value.trim().length > 0, {
    message: "An evidence quote cannot contain only whitespace.",
  });

export const focusedEvidenceCitationSchema = z
  .object({
    referentHandle: z.string().min(1),
    blockId: z.string().min(1),
    exactQuote: focusedEvidenceExactQuoteSchema,
  })
  .strict();

export type FocusedEvidenceCitation = z.infer<
  typeof focusedEvidenceCitationSchema
>;

export const focusedEvidenceReferenceInstruction =
  "Copy citationRef from the exact sourceBlocks entry that contains the " +
  "quote. Never invent, alter, or transfer a citationRef between blocks; " +
  "trusted code resolves it to that entry's referentHandle and blockId.";

export const focusedEvidenceUniqueVerbatimQuoteInstruction =
  "Copy exactQuote verbatim from the cited sourceBlocks entry's text, " +
  "preserving every character, including case, punctuation, whitespace, " +
  "and line breaks. Use one contiguous span that occurs exactly once in " +
  "that same source block.";

export const focusedEvidencePairingRepairInstruction =
  `${focusedEvidenceReferenceInstruction} ` +
  `${focusedEvidenceUniqueVerbatimQuoteInstruction} ` +
  "Re-check every citationRef and exactQuote as one pair. Remove an " +
  "evidence item when it is not needed for the decision.";

export const focusedEvidenceDistinctInstruction =
  "Remove or replace any citation that resolves to a source span already " +
  "used by another citation in the same answer.";

export const focusedEvidenceCompletenessInstruction =
  `Prefer the paired source block's complete text as exactQuote when it is ` +
  `at most ${maximumFocusedEvidenceQuoteLength} characters. A shorter exact ` +
  "passage is valid when the complete ordered citation set still contains " +
  "both the designation and the evidence for the decision.";

export interface FocusedEvidenceScope {
  referentHandle: string;
  blockIds: [string, ...string[]];
}

export interface FocusedEvidenceSource {
  citationRef: string;
  referentHandle: string;
  blockId: string;
}

export const focusedEvidenceWireCitationSchema = z
  .object({
    citationRef: z.string().min(1),
    exactQuote: focusedEvidenceExactQuoteSchema,
  })
  .strict();

export type FocusedEvidenceWireCitation = z.infer<
  typeof focusedEvidenceWireCitationSchema
>;

export function focusedEvidenceScopes(
  members: readonly {
    referentHandle: string;
    sourceBlocks: readonly { blockId: string }[];
  }[],
): [FocusedEvidenceScope, ...FocusedEvidenceScope[]] {
  const scopes = members.map((member) => {
    const [firstBlockId, ...otherBlockIds] = [
      ...new Set(member.sourceBlocks.map((block) => block.blockId)),
    ];
    if (!firstBlockId) {
      throw new Error("FOCUSED_EVIDENCE_SCOPE_EMPTY");
    }
    return {
      referentHandle: member.referentHandle,
      blockIds: [firstBlockId, ...otherBlockIds] as [string, ...string[]],
    };
  });
  const [firstScope, ...otherScopes] = scopes;
  if (!firstScope) {
    throw new Error("FOCUSED_EVIDENCE_SCOPES_EMPTY");
  }
  return [firstScope, ...otherScopes];
}

export function focusedEvidenceSources(
  scopes: readonly FocusedEvidenceScope[],
): [FocusedEvidenceSource, ...FocusedEvidenceSource[]] {
  const sources = scopes
    .flatMap((scope) =>
      scope.blockIds.map((blockId) => ({
        referentHandle: scope.referentHandle,
        blockId,
      })),
    )
    .map((source, index) => ({
      citationRef: `e${index}`,
      ...source,
    }));
  const [firstSource, ...otherSources] = sources;
  if (!firstSource) {
    throw new Error("FOCUSED_EVIDENCE_SOURCES_EMPTY");
  }
  return [firstSource, ...otherSources];
}

export function scopedFocusedEvidenceWireCitationSchema(
  sources: readonly [FocusedEvidenceSource, ...FocusedEvidenceSource[]],
): z.ZodType<FocusedEvidenceWireCitation> {
  return focusedEvidenceWireCitationSchema.extend({
    citationRef: z.enum(
      sources.map((source) => source.citationRef) as [string, ...string[]],
    ),
  });
}

export function focusedEvidenceSourceRef(
  sources: readonly FocusedEvidenceSource[],
  referentHandle: string,
  blockId: string,
) {
  const source = sources.find(
    (candidate) =>
      candidate.referentHandle === referentHandle &&
      candidate.blockId === blockId,
  );
  if (!source) throw new Error("FOCUSED_EVIDENCE_SOURCE_MISSING");
  return source.citationRef;
}

export function resolveFocusedEvidenceWireCitation(
  sources: readonly FocusedEvidenceSource[],
  wire: FocusedEvidenceWireCitation,
): FocusedEvidenceCitation | null {
  const source = sources.find(
    (candidate) => candidate.citationRef === wire.citationRef,
  );
  return source
    ? {
        referentHandle: source.referentHandle,
        blockId: source.blockId,
        exactQuote: wire.exactQuote,
      }
    : null;
}
