/**
 * IDENTITY_MEANING_REFERENCE_REVIEW (experimental, default off; batched
 * windows only). The window model sometimes writes a referent's meaning m that
 * names another entity of the chapter, never compares the two, and decides the
 * referent new: "younger sister" with m "Klein's younger sister, Melissa." and
 * no row for Melissa, or "Sir" with m "Sir, the address the woman uses for Zhou
 * Mingrui." Run e/f Chapters 1-8 recorded twin Melissa pages and separate
 * "Sir" and "The Fool" entities of this shape.
 *
 * Determinism boundary: exact, token-bounded string containment of an entity's
 * name in the model's own meaning only SELECTS a pair; equal or identity/person
 * extraction kind labels and the absence of any window row only narrow that
 * selection. The window model judges each pair from source with the
 * heading-collision request and verdict, and the selecting meaning is never
 * shown: occurrences carry no m (a cue the first heading-collision prompt showed
 * made every verdict same). Only a same verdict adds a same row, and the window
 * assembly re-assembles the partition.
 */
import type { IngestionConfig } from "../config";
import { identityText, type BatchedDecision, type FrozenChapter, type FrozenPrior } from "./identity-batched-core";
import {
  collisionPairId,
  pairReviewPrompt,
  type CollisionSide,
  type HeadingCollision,
  type NamedComponent,
  type PairView,
} from "./identity-heading-collision";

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
export const meaningReferenceView: PairView = { prompt: pairReviewPrompt("the exact quote"), meanings: false };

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
 * member retrieved and that no component continues. The member's kind must be
 * compatible with the target's, and no window row (same, different or
 * uncertain) may connect the two sides. Pairs in `skip` (already selected or
 * distinguished by the heading-collision router) are left to it. Nothing else
 * selects; the first `cap` pairs are asked and the rest are returned as capped.
 */
export function selectMeaningReferences(
  chapter: FrozenChapter,
  decisions: readonly BatchedDecision[],
  components: readonly ReferenceTarget[],
  skip: ReadonlySet<string> = new Set(),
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
  const selected: MeaningReference[] = [];
  const seen = new Set(skip);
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
      const right = new Set([...target.side.members, ...(target.side.prior ? [target.side.prior] : [])]);
      if (rowsBetween(new Set(a.members), right)) continue;
      seen.add(id);
      selected.push({ key: "", heading: hits[0]!.name, a, b: target.side, via: hits.map((hit) => hit.r) });
    }
  }
  const keyed = selected.map((pair, index) => ({ ...pair, key: `k${index + 1}` }));
  return { pairs: keyed.slice(0, cap), capped: keyed.slice(cap) };
}
