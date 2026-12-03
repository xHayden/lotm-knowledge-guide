/**
 * Offline scoring for the window-batched identity prototype: compares a run's
 * assembled prediction with the published reference at entity level. Audit
 * only; ingestion never imports this.
 */
import type { FrozenChapter, PredictedReferent } from "../pipeline/identity-batched-core";

/** Labels live in a separate file the runner never reads. */
export type ChapterLabels = {
  chapter: number;
  priorEntityIds: Record<string, string>;
  referents: Record<string, { candidateId: string; entityId: string | null; designation: unknown }>;
  entityNames: Record<string, string>;
};

export type ChapterScore = {
  referents: number;
  scored: number;
  deferred: number;
  priorLink: { agree: number; total: number; referenceLinked: number; predictedLinked: number; bothLinkedSame: number };
  pairwise: { truePositive: number; falsePositive: number; falseNegative: number; precision: number; recall: number; f1: number };
  disagreements: Array<{ r: string; text: string; predicted: string; reference: string }>;
};

/**
 * Entity-level comparison with the published reference. A referent's entity
 * is its prior's entity ID when it continues a prior, else its new component.
 * The reference is not gold: disagreements are listed for triage.
 */
export function scoreChapter(chapter: FrozenChapter, labels: ChapterLabels, predicted: readonly PredictedReferent[]): ChapterScore {
  const priorEntity = labels.priorEntityIds;
  const priorByEntity = new Map(Object.entries(priorEntity).map(([p, id]) => [id, p]));
  const text = new Map(chapter.referents.map((referent) => [referent.r, referent.text]));
  const referenceKey = (r: string) => {
    const entityId = labels.referents[r]?.entityId ?? null;
    if (!entityId) return `none:${r}`;
    return priorByEntity.has(entityId) ? `entity:${entityId}` : `chapter:${entityId}`;
  };
  const predictedKey = (row: PredictedReferent) =>
    row.prior ? `entity:${priorEntity[row.prior] ?? row.prior}` : row.component;
  const describeReference = (r: string) => {
    const entityId = labels.referents[r]?.entityId ?? null;
    if (!entityId) return "no published occurrence";
    const prior = priorByEntity.get(entityId);
    return prior ? `prior ${prior} (${labels.entityNames[entityId] ?? "?"})` : `new entity (${labels.entityNames[entityId] ?? "?"})`;
  };
  const scored = predicted.filter((row) => row.status !== "deferred");
  let agree = 0;
  let referenceLinked = 0;
  let predictedLinked = 0;
  let bothLinkedSame = 0;
  const disagreements: ChapterScore["disagreements"] = [];
  for (const row of scored) {
    const reference = referenceKey(row.r);
    const referencePrior = reference.startsWith("entity:") ? reference : null;
    const predictedPrior = row.prior ? `entity:${priorEntity[row.prior] ?? row.prior}` : null;
    if (referencePrior) referenceLinked += 1;
    if (predictedPrior) predictedLinked += 1;
    if (referencePrior && predictedPrior === referencePrior) bothLinkedSame += 1;
    if (referencePrior === predictedPrior) agree += 1;
    else disagreements.push({
      r: row.r,
      text: text.get(row.r) ?? "",
      predicted: row.prior ? `prior ${row.prior} (${chapter.priors.find((prior) => prior.p === row.prior)?.name ?? "?"})` : row.status,
      reference: describeReference(row.r),
    });
  }
  let truePositive = 0;
  let falsePositive = 0;
  let falseNegative = 0;
  for (let i = 0; i < scored.length; i += 1) {
    for (let j = i + 1; j < scored.length; j += 1) {
      const a = scored[i]!;
      const b = scored[j]!;
      const samePredicted = predictedKey(a) === predictedKey(b);
      const sameReference = referenceKey(a.r) === referenceKey(b.r) && !referenceKey(a.r).startsWith("none:");
      if (samePredicted && sameReference) truePositive += 1;
      else if (samePredicted) falsePositive += 1;
      else if (sameReference) falseNegative += 1;
    }
  }
  const precision = truePositive + falsePositive === 0 ? 1 : truePositive / (truePositive + falsePositive);
  const recall = truePositive + falseNegative === 0 ? 1 : truePositive / (truePositive + falseNegative);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return {
    referents: predicted.length,
    scored: scored.length,
    deferred: predicted.length - scored.length,
    priorLink: { agree, total: scored.length, referenceLinked, predictedLinked, bothLinkedSame },
    pairwise: { truePositive, falsePositive, falseNegative, precision, recall, f1 },
    disagreements,
  };
}
