/**
 * Property tests for the extraction request plumbing that splits and chunks
 * source blocks (6edc5b0 split-before-retry, 668c299 heading context, 31021db
 * split namespacing, 5f14705 evidence uniqueness). All functions are pure and
 * none judges language; the properties check that no source block, work item,
 * or candidate is lost, duplicated, or silently re-targeted.
 *
 * `it.fails` entries pin counterexamples found against the current code; they
 * are reported, not fixed.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { SourceBlock } from "../epub/contracts";
import { firstOccurrenceUniqueQuote, hasUniqueExactEvidence, locateExactEvidenceSpan } from "./evidence";
import {
  chunkBlocks,
  extractionTargetCharacters,
  namespaceSplitCandidates,
  partitionExtractionRequestForSplit,
  splitExtractionTargetBlocks,
} from "./extract";

const runs = { numRuns: 300 };
type PacketBlock = { blockId: string; kind: SourceBlock["kind"]; text: string };

const word = fc.stringMatching(/^[A-Za-z]{1,9}$/);
const longWord = fc.stringMatching(/^[A-Za-z]{5,9}$/);
// Explicit minimum lengths: fast-check's default size keeps arrays near 10
// elements, so a length filter on short prose would never be satisfied.
const prose = (minWords: number, maxWords: number) =>
  fc.array(word, { minLength: minWords, maxLength: maxWords, size: "max" }).map((words) => words.join(" "));
const packetBlocks = fc.array(prose(1, 60), { minLength: 0, maxLength: 8 }).map((texts) =>
  texts.map((text, index): PacketBlock => ({ blockId: `chapter-3:block-${index}`, kind: "paragraph", text })));
const totalLength = (blocks: readonly PacketBlock[]) => blocks.reduce((sum, block) => sum + block.text.length, 0);
const visible = (text: string) => text.replace(/\s+/g, "");

describe("splitExtractionTargetBlocks", () => {
  it("splits several blocks into two non-empty halves that concatenate back to the input", () => {
    fc.assert(fc.property(packetBlocks, (blocks) => {
      const split = splitExtractionTargetBlocks(blocks);
      if (blocks.length < 2 || totalLength(blocks) < 240) {
        if (blocks.length !== 1) expect(split).toBeNull();
        return;
      }
      expect(split).not.toBeNull();
      const [left, right] = split!;
      expect(left.length).toBeGreaterThan(0);
      expect(right.length).toBeGreaterThan(0);
      expect([...left, ...right]).toEqual(blocks);
      // Same objects, not copies: IDs and text are untouched.
      [...left, ...right].forEach((block, index) => expect(block).toBe(blocks[index]));
    }), runs);
  });

  it("splits one oversized block into two non-empty fragments that keep its ID and every visible character", () => {
    fc.assert(fc.property(prose(1, 120), (text) => {
      const block: PacketBlock = { blockId: "chapter-3:block-5", kind: "paragraph", text };
      const split = splitExtractionTargetBlocks([block]);
      if (text.length < 240) {
        expect(split).toBeNull();
        return;
      }
      if (!split) return;
      const [[left], [right]] = split;
      expect(left!.blockId).toBe(block.blockId);
      expect(right!.blockId).toBe(block.blockId);
      expect(left!.text.length).toBeGreaterThan(0);
      expect(right!.text.length).toBeGreaterThan(0);
      expect(visible(left!.text + right!.text)).toBe(visible(text));
    }), runs);
  });

  // Regression (fixed December 4, EXTRACT_SPLIT_CODE_POINT_BOUNDARY): with no
  // space between 30% and 70% of a >= 240-unit block, the cut falls at the
  // UTF-16 midpoint, which could sit inside a surrogate pair, so both model
  // requests carried a lone surrogate. Minimal counterexample: "a" followed by
  // 130 copies of an astral character (no spaces). Practically unreachable for
  // this English source.
  it("never cuts inside a surrogate pair, and the two fragments rejoin to the block", () => {
    const astral = fc.constantFrom("😀", "𝔄", "𐍈");
    fc.assert(fc.property(fc.array(fc.oneof(astral, fc.constantFrom("a", "b")), { minLength: 130, maxLength: 200 }), (characters) => {
      const text = characters.join("");
      const split = splitExtractionTargetBlocks([{ blockId: "b", kind: "paragraph", text }]);
      if (!split) return;
      for (const [fragment] of split) expect(fragment!.text.isWellFormed()).toBe(true);
      expect(split[0][0]!.text + split[1][0]!.text).toBe(text);
    }), { ...runs, examples: [[["a", ...Array.from({ length: 130 }, () => "😀")]]] });
  });

  it("changes only a cut that split a pair; =0 restores the raw midpoint", () => {
    const text = `a${"😀".repeat(130)}`;
    const raw = splitExtractionTargetBlocks([{ blockId: "b", kind: "paragraph", text }], false)!;
    expect(raw[0][0]!.text.isWellFormed()).toBe(false);
    expect(raw[0][0]!.text).toHaveLength(130);
    const safe = splitExtractionTargetBlocks([{ blockId: "b", kind: "paragraph", text }])!;
    expect(safe[0][0]!.text).toHaveLength(129);
    fc.assert(fc.property(fc.array(fc.constantFrom("a", "b", " ", "é"), { minLength: 240, maxLength: 400 }), (characters) => {
      const block = { blockId: "b", kind: "paragraph" as const, text: characters.join("") };
      expect(splitExtractionTargetBlocks([block])).toEqual(splitExtractionTargetBlocks([block], false));
    }), runs);
  });
});

const worklistKeys = ["referentGaps", "coverageGaps", "existingClaims", "priorReferences"] as const;

describe("partitionExtractionRequestForSplit", () => {
  // Two or more blocks of >= 25 words of >= 5 letters: always >= 240 characters, so always splittable.
  const longProse = fc.array(longWord, { minLength: 25, maxLength: 60, size: "max" }).map((words) => words.join(" "));
  const packetWithWork = fc.array(longProse, { minLength: 2, maxLength: 8 }).map((texts) =>
    texts.map((text, index): PacketBlock => ({ blockId: `chapter-3:block-${index}`, kind: "paragraph", text })),
  ).chain((blocks) =>
    fc.tuple(
      fc.constant(blocks),
      fc.array(fc.tuple(fc.constantFrom(...worklistKeys), fc.nat(blocks.length - 1)), { maxLength: 12 }),
    ));

  it("hands every target-block work item to exactly one child, and every other field to both unchanged", () => {
    fc.assert(fc.property(packetWithWork, ([blocks, work]) => {
      const packet: Record<string, unknown> & { targetBlocks: PacketBlock[] } = {
        task: "claims", currentChapterRegistry: [{ ref: "current:0" }], contextOnlyBlocks: [], targetBlocks: blocks,
        ...Object.fromEntries(worklistKeys.map((key) => [key, work
          .filter(([itemKey]) => itemKey === key)
          .map(([, block], index) => ({ id: `${key}:${index}`, blockId: blocks[block]!.blockId }))])),
      };
      const split = splitExtractionTargetBlocks(blocks)!;
      const children = partitionExtractionRequestForSplit(packet, split);
      expect(children).not.toBeNull();
      const [left, right] = children!;
      expect(left.targetBlocks).toEqual(split[0]);
      expect(right.targetBlocks).toEqual(split[1]);
      for (const key of ["task", "currentChapterRegistry", "contextOnlyBlocks"]) {
        expect(left[key]).toBe(packet[key]);
        expect(right[key]).toBe(packet[key]);
      }
      const leftIds = new Set(split[0].map((block) => block.blockId));
      for (const key of worklistKeys) {
        const items = packet[key] as Array<{ id: string; blockId: string }>;
        const leftItems = left[key] as typeof items;
        const rightItems = right[key] as typeof items;
        expect([...leftItems, ...rightItems].map((item) => item.id).sort()).toEqual(items.map((item) => item.id).sort());
        for (const item of leftItems) expect(leftIds.has(item.blockId)).toBe(true);
        for (const item of rightItems) expect(leftIds.has(item.blockId)).toBe(false);
      }
    }), runs);
  });

  it("refuses (null) a one-block split exactly when that block carries scoped work", () => {
    fc.assert(fc.property(prose(60, 120), fc.subarray([...worklistKeys]), (text, keys) => {
      const block: PacketBlock = { blockId: "chapter-3:block-5", kind: "paragraph", text };
      const split = splitExtractionTargetBlocks([block]);
      if (!split) return;
      const packet = { targetBlocks: [block], ...Object.fromEntries(keys.map((key) => [key, [{ blockId: block.blockId }]])) };
      expect(partitionExtractionRequestForSplit(packet, split) === null).toBe(keys.length > 0);
    }), runs);
  });

  // Claims-phase packets carry priorReferences for the chunk's context AND
  // target blocks (claimPriorContextForChunk -> priorReferencesForChunk uses
  // [...chunk.context, ...chunk.target]); targeted gleaning also carries the
  // chunk's existingClaims for target blocks outside its gap-filtered target.
  // A split keeps contextOnlyBlocks in both children but filters these items
  // to each child's target block IDs, so items keyed to a context block reach
  // neither child. Reachable whenever an output-budget stop splits a claims
  // packet of any chunk after the first (EXTRACT_SPLIT_BEFORE_RETRY makes the
  // split the first fallback). Impact: model-facing provenance context, not a
  // stored claim.
  it.fails("KNOWN COUNTEREXAMPLE: keeps work items keyed to a context block visible to a child", () => {
    fc.assert(fc.property(packetWithWork, ([blocks]) => {
      const contextBlock = { blockId: "chapter-3:block-context", kind: "paragraph" as const, text: "Klein went home." };
      const packet = {
        contextOnlyBlocks: [contextBlock],
        targetBlocks: blocks,
        priorReferences: [{ registryRef: "current:0", blockId: contextBlock.blockId, knownName: "Klein Moretti" }],
      };
      const [left, right] = partitionExtractionRequestForSplit(packet, splitExtractionTargetBlocks(blocks)!)!;
      expect(left.priorReferences.length + right.priorReferences.length).toBeGreaterThan(0);
    }), runs);
  });
});

// ------------------------------------------------------------------ chunkBlocks

const sourceBlocks = fc.array(fc.record({
  heading: fc.integer({ min: 0, max: 5 }).map((value) => value === 0),
  length: fc.integer({ min: 1, max: 3_500 }),
}), { minLength: 0, maxLength: 14 }).map((specs) => specs.map((spec, index): SourceBlock => {
  const text = `${index}:`.padEnd(spec.length, "x");
  return {
    id: `b${index}`, order: index, kind: spec.heading ? "heading" : "paragraph", text,
    startCodePoint: index * 10_000, endCodePoint: index * 10_000 + text.length,
  };
}));

describe("chunkBlocks", () => {
  it.each([false, true])("puts every body block in exactly one chunk target, in order (headingContextOnly=%s)", (headingContextOnly) => {
    fc.assert(fc.property(sourceBlocks, (blocks) => {
      const chunks = chunkBlocks(blocks, headingContextOnly);
      const body = blocks.filter((block) => !headingContextOnly || block.kind !== "heading");
      expect(chunks.flatMap((chunk) => chunk.target)).toEqual(body);
      for (const chunk of chunks) {
        expect(chunk.target.length).toBeGreaterThan(0);
        const characters = chunk.target.reduce((sum, block) => sum + block.text.length, 0);
        if (chunk.target.length > 1) expect(characters).toBeLessThanOrEqual(extractionTargetCharacters);
      }
    }), runs);
  });

  it("shows each heading as context exactly once and never as a citable target", () => {
    fc.assert(fc.property(sourceBlocks.filter((blocks) => blocks.some((block) => block.kind !== "heading")), (blocks) => {
      const chunks = chunkBlocks(blocks, true);
      const headings = blocks.filter((block) => block.kind === "heading");
      const contextHeadings = chunks.flatMap((chunk) => chunk.context.filter((block) => block.kind === "heading"));
      expect(contextHeadings.map((block) => block.id).sort()).toEqual(headings.map((block) => block.id).sort());
      for (const chunk of chunks) expect(chunk.target.some((block) => block.kind === "heading")).toBe(false);
    }), runs);
  });

  it("gives each later chunk the previous chunk's last three target blocks as context", () => {
    fc.assert(fc.property(sourceBlocks, fc.boolean(), (blocks, headingContextOnly) => {
      const chunks = chunkBlocks(blocks, headingContextOnly);
      chunks.forEach((chunk, index) => {
        const previous = index === 0 ? [] : chunks[index - 1]!.target.slice(-3);
        expect(chunk.context.filter((block) => block.kind !== "heading" || !headingContextOnly)).toEqual(previous);
      });
    }), runs);
  });

  // The heading guard's comment: "Headings ride along as context for the
  // chunk covering the following body blocks". When the body block after a
  // mid-chapter heading starts a new chunk, the heading is attached to the
  // previous chunk instead. Minimal counterexample: [paragraph 3,000 chars,
  // heading, paragraph 3,001+ chars]. A chapter-opening heading (the common
  // case) is unaffected. Separately, a chapter made only of headings yields
  // no chunk, so its headings are shown nowhere.
  it.fails("KNOWN COUNTEREXAMPLE: attaches a heading to the chunk of the body block that follows it", () => {
    fc.assert(fc.property(sourceBlocks, (blocks) => {
      const chunks = chunkBlocks(blocks, true);
      blocks.forEach((block, index) => {
        if (block.kind !== "heading") return;
        const following = blocks.slice(index + 1).find((next) => next.kind !== "heading");
        if (!following) return;
        const owner = chunks.find((chunk) => chunk.target.includes(following))!;
        expect(owner.context).toContain(block);
      });
    }), runs);
  });
});

// ------------------------------------------------------------------ namespaceSplitCandidates

const handle = fc.stringMatching(/^[a-z]{1,3}[0-9]{0,2}$/);
const splitOutput = fc.record({
  entityRefs: fc.uniqueArray(handle, { maxLength: 4 }),
  externalRefs: fc.uniqueArray(handle.map((value) => `current:${value}`), { maxLength: 3 }),
  candidateIds: fc.uniqueArray(handle.map((value) => `cand-${value}`), { minLength: 0, maxLength: 6 }),
}).chain(({ entityRefs, externalRefs, candidateIds }) => {
  const refs = [...entityRefs.map((ref) => `new:${ref}`), ...externalRefs];
  return fc.tuple(fc.constant({ entityRefs, externalRefs, candidateIds }), fc.array(
    fc.record({ subject: refs.length ? fc.constantFrom(...refs) : fc.constant("current:none"), text: prose(1, 4) }),
    { minLength: candidateIds.length, maxLength: candidateIds.length },
  ));
});

describe("namespaceSplitCandidates", () => {
  const build = ({ entityRefs, candidateIds }: { entityRefs: string[]; candidateIds: string[] }, claims: Array<{ subject: string; text: string }>) => ({
    entities: entityRefs.map((ref, index) => ({ candidateId: `entity-${index}`, ref: `new:${ref}`, preferredName: ref })),
    observations: claims.map((claim, index) => ({ candidateId: candidateIds[index]!, entityRef: claim.subject, readerText: claim.text })),
  });

  it("keeps two sibling packets' declared refs and candidate IDs disjoint, and leaves external refs and prose unchanged", () => {
    fc.assert(fc.property(splitOutput, ([names, claims]) => {
      const output = build(names, claims);
      const left = namespaceSplitCandidates(output, "splita") as typeof output;
      const right = namespaceSplitCandidates(output, "splitb") as typeof output;
      const leftRefs = new Set(left.entities.map((entity) => entity.ref));
      for (const entity of right.entities) expect(leftRefs.has(entity.ref)).toBe(false);
      const leftIds = new Set([...left.entities, ...left.observations].map((item) => item.candidateId));
      for (const item of [...right.entities, ...right.observations]) expect(leftIds.has(item.candidateId)).toBe(false);
      expect(left.observations).toHaveLength(output.observations.length);
      left.observations.forEach((observation, index) => {
        const original = output.observations[index]!;
        expect(observation.readerText).toBe(original.readerText);
        if (original.entityRef.startsWith("current:")) expect(observation.entityRef).toBe(original.entityRef);
        else expect(observation.entityRef).toBe(left.entities[output.entities.findIndex((entity) => entity.ref === original.entityRef)]!.ref);
      });
    }), runs);
  });

  // Regression (fixed December 4, EXTRACT_SCOPED_ENTITY_CANDIDATE_REFS):
  // reference fields fell back to the map of EVERY candidate ID, so an
  // external registry ref that happened to equal an observation's candidateId
  // in the same packet was rewritten to a split-scoped ID that no registry
  // entry has, and every claim on that ref failed referenceIsKnown. Needs a
  // model to reuse a registry ref ("current:3") as a candidateId. Only an
  // entity's candidateId is now a referable intra-packet reference.
  it("leaves an external ref unchanged when a non-entity candidateId spells it", () => {
    fc.assert(fc.property(fc.constantFrom("current:0", "current:3"), fc.constantFrom("observations", "relationships", "details"), (ref, key) => {
      const output = { [key]: [
        { candidateId: ref, entityRef: "current:9", subjectRef: "current:9", readerText: "x" },
        { candidateId: "obs-2", entityRef: ref, subjectRef: ref, readerText: "y" },
      ] };
      const scoped = namespaceSplitCandidates(output, "splita") as typeof output;
      expect(scoped[key]![1]!.entityRef).toBe(ref);
      expect(scoped[key]![1]!.subjectRef).toBe(ref);
      expect(scoped[key]![0]!.candidateId).toBe(`splita:${ref}`);
      // "0" restores the former rewrite.
      const legacy = namespaceSplitCandidates(output, "splita", true, false) as typeof output;
      expect(legacy[key]![1]!.entityRef).toBe(`splita:${ref}`);
    }));
  });

  it("still scopes a reference that spells an entity's candidateId, exactly as an unsplit normalizer resolves it", () => {
    fc.assert(fc.property(fc.uniqueArray(handle, { minLength: 1, maxLength: 4 }), fc.boolean(), (ids, flag) => {
      const output = {
        entities: ids.map((id) => ({ candidateId: `entity-${id}`, ref: `new:${id}` })),
        aliases: ids.map((id) => ({ candidateId: `alias-${id}`, entityRef: `entity-${id}` })),
      };
      const scoped = namespaceSplitCandidates(output, "recall", true, flag) as typeof output;
      scoped.aliases.forEach((alias, index) => expect(alias.entityRef).toBe(scoped.entities[index]!.candidateId));
    }), runs);
  });
});

// ------------------------------------------------------------------ evidence

const alphabetText = fc.array(fc.constantFrom("a", "b", " "), { minLength: 0, maxLength: 24, size: "max" }).map((parts) => parts.join(""));
const occurrences = (text: string, quote: string) => {
  const found: number[] = [];
  for (let index = text.indexOf(quote); index >= 0; index = text.indexOf(quote, index + 1)) found.push(index);
  return found;
};

describe("exact evidence location", () => {
  it("locates a quote only at a real occurrence, with code-point offsets", () => {
    fc.assert(fc.property(fc.string({ maxLength: 30, unit: "grapheme" }), fc.nat(), fc.nat(), (text, a, b) => {
      const characters = [...text];
      const [start, end] = [a % (characters.length + 1), b % (characters.length + 1)].sort((x, y) => x - y) as [number, number];
      const quote = characters.slice(start, end).join("");
      const location = locateExactEvidenceSpan({ text, startCodePoint: 100 }, quote);
      if (!location) return;
      expect(characters.slice(location.startCodePoint - 100, location.endCodePoint - 100).join("")).toBe(quote);
    }), runs);
  });

  it("expands a repeated designation quote to a unique span starting at its first occurrence", () => {
    fc.assert(fc.property(alphabetText, alphabetText, (text, quote) => {
      const expanded = firstOccurrenceUniqueQuote(text, quote);
      if (expanded === null) return;
      expect(expanded.startsWith(quote)).toBe(true);
      expect(text.indexOf(expanded)).toBe(text.indexOf(quote));
      expect(hasUniqueExactEvidence(text, expanded)).toBe(true);
    }), runs);
  });

  // The second search starts after the END of the first match, so an
  // overlapping second occurrence is not seen: "a a" occurs twice in "a a a"
  // (offsets 0 and 2) yet is reported unique. Low impact (both spans hold the
  // same text), but the uniqueness contract that evidence spans rely on does
  // not hold for periodic text ("ha ha ha", "no, no, no").
  it.fails("KNOWN COUNTEREXAMPLE: calls a quote unique only when it occurs exactly once", () => {
    fc.assert(fc.property(alphabetText.filter((text) => text.length > 0), fc.nat(), fc.nat(), (text, a, b) => {
      const [start, end] = [a % text.length, b % text.length].sort((x, y) => x - y) as [number, number];
      const quote = text.slice(start, end + 1);
      expect(hasUniqueExactEvidence(text, quote)).toBe(occurrences(text, quote).length === 1);
    }), { ...runs, examples: [["a a a", 0, 2]] });
  });
});
