/**
 * IDENTITY_MEANING_REFERENCE_REVIEW (experimental, default off; batched
 * windows only; requires IDENTITY_HEADING_COLLISION_REVIEW=1). The window model
 * sometimes writes a referent's meaning m that names another entity of the
 * chapter, never compares the two, and decides the referent new: "younger
 * sister" with m "Klein's younger sister, Melissa." and no row for Melissa, or
 * "Sir" with m "Sir, the address the woman uses for Zhou Mingrui." Run e/f
 * Chapters 1-8 recorded twin Melissa pages and separate "Sir" and "The Fool"
 * entities of this shape.
 *
 * Determinism boundary: exact, token-bounded string containment of an entity's
 * name in the model's own meaning only SELECTS a pair; equal or identity/person
 * extraction kind labels and the absence of any window row only narrow that
 * selection. It runs after the heading-collision review, on the entities that
 * review left, and never re-asks a pair that review asked or the windows
 * distinguished. The window model judges each pair from source with the shared
 * pair request, and the selecting meaning is never shown: occurrences carry no
 * m (a cue the first heading-collision prompt showed made every verdict same).
 * Verdicts apply as in identity-pair-judgment.ts.
 */
import type { IngestionConfig } from "../config";
import {
  componentsOf,
  identityText,
  sameOf,
  type BatchedDecision,
  type FrozenChapter,
  type FrozenPrior,
} from "./identity-batched-core";
import {
  collisionPairId,
  pairReviewPrompt,
  sideHandles,
  type CollisionSide,
  type HeadingCollision,
  type NamedComponent,
  type PairView,
} from "./identity-pair-judgment";

export const MEANING_REFERENCE_PROMPT_VERSION = "identity-meaning-reference-v1";
/** Marks the cmp rows this review adds. */
export const meaningReferenceRowPrefix = "Meaning-reference review: ";
export const meaningReferenceRowRationale =
  "Meaning-reference review: same verdict on a pair selected because a window meaning contained the other side's name; the candidate meaning is the model's description of that side.";
/**
 * At most this many pairs per chapter, in source order of the routed entity.
 * Run e/f Chapters 1-8 selected at most 17; the cap bounds a long chapter,
 * and pairs past it are listed in the trace as capped.
 */
export const meaningReferenceCap = 24;
/** The pair judgment's prompt without the window meanings, which are the cue here. */
export const meaningReferenceView: PairView = {
  prompt: pairReviewPrompt("the exact quote"), meanings: false, errorPrefix: "IDENTITY_MEANING_REFERENCE",
};

/** Name kinds a prior's card heading must carry to count as a name (not a provisional label). */
const nameKinds = new Set(["name", "alias", "title", "translation"]);

export function identityMeaningReferenceReviewEnabled(config: IngestionConfig) {
  return config.IDENTITY_MEANING_REFERENCE_REVIEW === "1";
}

/** A named component with the names a reader sees for it (its name heading and admitted reusable names). */
export type ReferenceTarget = NamedComponent & { names: readonly string[] };
export type MeaningReference = HeadingCollision & { via: string[] };

/** A prior card's names: its heading when the card marks it a name, and its recorded designations. */
export const priorNames = (prior: FrozenPrior) =>
  [...(prior.nameKind && nameKinds.has(prior.nameKind) ? [prior.name] : []), ...prior.designations];

/**
 * The names of a named entity: naming's heading when naming marked it a name,
 * the names of the prior it continues, and the member wordings naming
 * admitted as reusable.
 */
export const referenceNames = (
  primary: { text: string; kind: string } | null | undefined,
  prior: FrozenPrior | null | undefined,
  reusable: readonly string[],
) => [...new Set([
  ...(primary?.kind === "name" ? [primary.text] : []),
  ...(prior ? priorNames(prior) : []),
  ...reusable,
])].filter(Boolean);

/**
 * The named entities after the heading-collision review joined some of them:
 * each joined group becomes one target with every member, the prior it now
 * continues, and the union of its parts' names (plus that prior's names). An
 * entity nothing joined is returned unchanged.
 */
export function mergeReferenceTargets(
  chapter: FrozenChapter,
  decisions: readonly BatchedDecision[],
  targets: readonly ReferenceTarget[],
): ReferenceTarget[] {
  const uf = componentsOf(decisions);
  const order = new Map(chapter.referents.map((referent, index) => [referent.r, index]));
  const priors = new Map(chapter.priors.map((prior) => [prior.p, prior]));
  const priorAt = new Map<string, string>();
  for (const decision of decisions) for (const h of sameOf(decision).filter((x) => x.startsWith("p"))) priorAt.set(uf.find(decision.r), h);
  const groups = new Map<string, ReferenceTarget[]>();
  for (const target of targets) {
    const root = uf.find(target.members[0] ?? target.prior ?? "");
    groups.set(root, [...(groups.get(root) ?? []), target]);
  }
  const first = (members: readonly string[]) => Math.min(...members.map((r) => order.get(r) ?? Infinity));
  return [...groups].map(([root, parts]) => {
    const prior = parts.find((part) => part.prior)?.prior ?? priorAt.get(root) ?? null;
    if (parts.length === 1 && parts[0]!.prior === prior) return parts[0]!;
    const ordered = [...parts].sort((x, y) => first(x.members) - first(y.members));
    const card = prior ? priors.get(prior) : undefined;
    return {
      members: ordered.flatMap((part) => part.members).sort((x, y) => order.get(x)! - order.get(y)!),
      prior,
      heading: ordered[0]!.heading,
      names: [...new Set([...ordered.flatMap((part) => part.names), ...(card ? priorNames(card) : [])])],
    };
  });
}

/**
 * Extraction's kind labels on both sides must be equal, or be identity and
 * person: an identity-kind designation (a persona, code name or address) can
 * denote a person. A label comparison only; it never judges identity.
 */
const compatibleKind = (kind: string, kinds: ReadonlySet<string>) =>
  kinds.has(kind) || (kind === "identity" && kinds.has("person")) || (kind === "person" && kinds.has("identity"));

/** Exact containment on whole normalized tokens: "Melissa" is in "Klein's younger sister, Melissa." but not in "Melissas". */
const containsName = (meaning: string, name: string) => {
  const needle = identityText(name);
  return needle.length > 0 && ` ${identityText(meaning)} `.includes(` ${needle} `);
};

/**
 * Pairs to ask about. For each new component, in source order of first
 * occurrence, a member's own window meaning m must contain, as whole tokens
 * after identityText normalization, a name of a target: another named
 * component of the chapter (new or continuing a prior), or a prior that a
 * member retrieved (candidates or exact) and that no component continues. The
 * member's kind must be compatible with the target's, and no window row (same,
 * different or uncertain) may connect the two sides. A pair covering one the
 * heading-collision router asked or found distinguished (`asked`: some handle
 * of each of its sides on the matching side here) is left to that router.
 * Nothing else selects; the first `cap` pairs are asked and the rest are
 * returned as capped.
 */
export function selectMeaningReferences(
  chapter: FrozenChapter,
  decisions: readonly BatchedDecision[],
  components: readonly ReferenceTarget[],
  asked: ReadonlyArray<{ a: CollisionSide; b: CollisionSide }> = [],
  cap = meaningReferenceCap,
) {
  const referents = new Map(chapter.referents.map((referent) => [referent.r, referent]));
  const order = new Map(chapter.referents.map((referent, index) => [referent.r, index]));
  const meaning = new Map(decisions.map((decision) => [decision.r, decision.m]));
  const first = (members: readonly string[]) => Math.min(...members.map((r) => order.get(r) ?? Infinity));
  const sorted = [...components].sort((x, y) => first(x.members) - first(y.members));
  const continued = new Set(sorted.flatMap((c) => (c.prior ? [c.prior] : [])));
  const priors = new Map(chapter.priors.map((prior) => [prior.p, prior]));
  const rowsBetween = (left: ReadonlySet<string>, right: ReadonlySet<string>) =>
    decisions.some((d) => d.cmp.some((row) =>
      (left.has(d.r) && right.has(row.h)) || (right.has(d.r) && left.has(row.h))));
  const overlaps = (side: CollisionSide, handles: ReadonlySet<string>) => sideHandles(side).some((h) => handles.has(h));
  const covered = (left: ReadonlySet<string>, right: ReadonlySet<string>) => asked.some((pair) =>
    (overlaps(pair.a, left) && overlaps(pair.b, right)) || (overlaps(pair.a, right) && overlaps(pair.b, left)));
  const selected: MeaningReference[] = [];
  const seen = new Set<string>();
  for (const component of sorted) {
    if (component.prior) continue;
    const a: CollisionSide = { members: [...component.members], prior: null };
    const members = [...component.members].sort((x, y) => order.get(x)! - order.get(y)!);
    const retrieved = new Set(members.flatMap((r) => [...(referents.get(r)?.candidates ?? []), ...(referents.get(r)?.exact ?? [])]));
    const targets: Array<{ side: CollisionSide; names: readonly string[]; kinds: Set<string> }> = [
      ...sorted.filter((other) => other !== component).map((other) => ({
        side: { members: [...other.members], prior: other.prior },
        names: other.names,
        kinds: new Set([
          ...other.members.map((r) => referents.get(r)?.kind ?? ""),
          ...(other.prior ? [priors.get(other.prior)?.kind ?? ""] : []),
        ]),
      })),
      ...chapter.priors.filter((prior) => retrieved.has(prior.p) && !continued.has(prior.p)).map((prior) => ({
        side: { members: [], prior: prior.p }, names: priorNames(prior), kinds: new Set([prior.kind]),
      })),
    ];
    for (const target of targets) {
      const hits = members.flatMap((r) => {
        const kind = referents.get(r)?.kind ?? "";
        if (!compatibleKind(kind, target.kinds)) return [];
        const name = target.names.find((n) => containsName(meaning.get(r) ?? "", n));
        return name === undefined ? [] : [{ r, name }];
      });
      if (!hits.length) continue;
      const id = collisionPairId(a, target.side);
      if (seen.has(id)) continue;
      const left = new Set(a.members);
      const right = new Set(sideHandles(target.side));
      if (rowsBetween(left, right) || covered(left, right)) continue;
      seen.add(id);
      selected.push({ key: "", heading: hits[0]!.name, a, b: target.side, via: hits.map((hit) => hit.r) });
    }
  }
  const keyed = selected.map((pair, index) => ({ ...pair, key: `k${index + 1}` }));
  return { pairs: keyed.slice(0, cap), capped: keyed.slice(cap) };
}
