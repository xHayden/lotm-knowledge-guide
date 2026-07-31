import type { EntityKind } from "@lotm/db";
import type { SourceBlock } from "../epub/contracts";

const kindByDesignationNoun = {
  ability: "ability",
  artifact: "artifact",
  book: "document",
  ceremony: "ritual",
  concept: "term",
  document: "document",
  formula: "term",
  invocation: "ritual",
  journal: "document",
  language: "language",
  magazine: "document",
  manual: "document",
  method: "term",
  newspaper: "document",
  notebook: "document",
  pathway: "pathway",
  potion: "potion",
  prayer: "ritual",
  recipe: "recipe",
  ritual: "ritual",
  technique: "ability",
  term: "term",
  text: "document",
  treatise: "document",
  weapon: "item",
} as const satisfies Record<string, EntityKind>;

const designationNouns = Object.keys(kindByDesignationNoun)
  .sort((left, right) => right.length - left.length)
  .join("|");

const explicitDesignationPattern = new RegExp(
  String.raw`\b(?<kindNoun>${designationNouns})\s+(?:(?:is|was)\s+)?(?<cue>titled|called|named)\s+(?:‘(?<singleCurly>[^‘’\n]{2,240})’|“(?<doubleCurly>[^“”\n]{2,240})”|"(?<doubleStraight>[^"\n]{2,240})")`,
  "giu",
);

const kindByProperSuffix = {
  act: "document",
  continent: "place",
  county: "place",
  empire: "organization",
  kingdom: "organization",
  palace: "place",
  republic: "organization",
} as const satisfies Record<string, EntityKind>;

const properSuffixes = Object.keys(kindByProperSuffix)
  .map((value) => `${value[0]?.toLocaleUpperCase()}${value.slice(1)}`)
  .sort((left, right) => right.length - left.length)
  .join("|");

const properSuffixDesignationPattern = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?<designation>\p{Lu}[\p{L}\p{M}\p{N}'’.-]*(?:\s+(?:(?:of|the|and|de|von|van|la|le)\s+)?\p{Lu}[\p{L}\p{M}\p{N}'’.-]*){0,6}\s+(?<kindNoun>${properSuffixes}))(?<possessive>['’]s)?`,
  "gu",
);

export interface TypedDesignationCandidate {
  candidateKey: string;
  blockId: string;
  originChapter: number | null;
  startCodePoint: number;
  endCodePoint: number;
  designation: string;
  kind: EntityKind;
  kindNoun: string;
  detector: "explicit_cue" | "proper_kind_suffix";
  cue: "titled" | "called" | "named" | null;
  evidenceQuote: string;
}

function codePointOffset(value: string, codeUnitOffset: number) {
  return [...value.slice(0, codeUnitOffset)].length;
}

function normalizeDesignation(value: string) {
  return value
    .normalize("NFKC")
    .replace(/\s+/gu, " ")
    .trim();
}

function trimProperDesignation(value: string) {
  let start = 0;
  const possessive = [
    ...value.matchAll(
      /(?:^|\s)[\p{L}\p{M}\p{N}.'’-]+['’]s\s+/gu,
    ),
  ].at(-1);
  if (possessive?.index !== undefined) {
    start =
      possessive.index +
      possessive[0].length;
  }
  const remainder = value.slice(start);
  const leadingFrame = remainder.match(
    /^(?:(?:Across|After|At|Before|By|During|From|In|On|Regarding|Throughout|To|Within)\s+(?:the\s+)?|The\s+)/u,
  );
  if (leadingFrame) start += leadingFrame[0].length;
  return {
    text: value.slice(start),
    startCodeUnit: start,
  };
}

/**
 * Finds only source-explicit designation grammar. These candidates are a
 * recall census, not reader knowledge and not publication authorization.
 */
export function inventoryExplicitDesignationCandidates(
  blocks: readonly (SourceBlock & { chapter?: number | null })[],
): TypedDesignationCandidate[] {
  return inventoryTypedDesignationCandidates(blocks).filter(
    (candidate) => candidate.detector === "explicit_cue",
  );
}

export function inventoryTypedDesignationCandidates(
  blocks: readonly (SourceBlock & { chapter?: number | null })[],
): TypedDesignationCandidate[] {
  const candidates: TypedDesignationCandidate[] = [];
  for (const block of blocks) {
    for (const match of block.text.matchAll(explicitDesignationPattern)) {
      if (match.index === undefined || !match.groups) continue;
      const designationGroup = [
        "singleCurly",
        "doubleCurly",
        "doubleStraight",
      ].find((name) => match.groups?.[name] !== undefined);
      const rawDesignation = designationGroup
        ? match.groups[designationGroup]
        : undefined;
      const kindNoun = match.groups.kindNoun?.toLocaleLowerCase();
      const cue = match.groups.cue?.toLocaleLowerCase();
      if (
        !rawDesignation ||
        !kindNoun ||
        !(kindNoun in kindByDesignationNoun) ||
        (cue !== "titled" && cue !== "called" && cue !== "named")
      ) {
        continue;
      }
      const designation = normalizeDesignation(rawDesignation);
      if (!designation || designation.length > 200) continue;
      const designationOffset = match[0].indexOf(rawDesignation);
      if (designationOffset < 0) continue;
      const localStart = codePointOffset(
        block.text,
        match.index + designationOffset,
      );
      const length = [...rawDesignation].length;
      const startCodePoint = block.startCodePoint + localStart;
      const endCodePoint = startCodePoint + length;
      candidates.push({
        candidateKey: [
          block.id,
          startCodePoint,
          endCodePoint,
          kindNoun,
          "explicit",
        ].join(":"),
        blockId: block.id,
        originChapter:
          Number.isSafeInteger(block.chapter) &&
          (block.chapter as number) > 0
            ? (block.chapter as number)
            : null,
        startCodePoint,
        endCodePoint,
        designation,
        kind:
          kindByDesignationNoun[
            kindNoun as keyof typeof kindByDesignationNoun
          ],
        kindNoun,
        detector: "explicit_cue",
        cue,
        evidenceQuote: match[0],
      });
    }
    for (const match of block.text.matchAll(
      properSuffixDesignationPattern,
    )) {
      if (match.index === undefined || !match.groups) continue;
      const rawDesignation = match.groups.designation;
      const kindNoun = match.groups.kindNoun?.toLocaleLowerCase();
      if (
        !rawDesignation ||
        !kindNoun ||
        !(kindNoun in kindByProperSuffix)
      ) {
        continue;
      }
      const trimmed = trimProperDesignation(rawDesignation);
      const designation = normalizeDesignation(trimmed.text);
      if (!designation || designation.length > 160) continue;
      const localStart = codePointOffset(
        block.text,
        match.index + trimmed.startCodeUnit,
      );
      const length = [...trimmed.text].length;
      const startCodePoint = block.startCodePoint + localStart;
      const endCodePoint = startCodePoint + length;
      candidates.push({
        candidateKey: [
          block.id,
          startCodePoint,
          endCodePoint,
          kindNoun,
          "suffix",
        ].join(":"),
        blockId: block.id,
        originChapter:
          Number.isSafeInteger(block.chapter) &&
          (block.chapter as number) > 0
            ? (block.chapter as number)
            : null,
        startCodePoint,
        endCodePoint,
        designation,
        kind:
          kindByProperSuffix[
            kindNoun as keyof typeof kindByProperSuffix
          ],
        kindNoun,
        detector: "proper_kind_suffix",
        cue: null,
        evidenceQuote: trimmed.text,
      });
    }
  }
  return [
    ...new Map(
      candidates.map((candidate) => [
        [
          candidate.blockId,
          candidate.startCodePoint,
          candidate.endCodePoint,
          candidate.kind,
        ].join(":"),
        candidate,
      ]),
    ).values(),
  ];
}
