import {
  acceptedIdentityComponentKindFingerprint,
  type ComponentKindReviewResult,
  type ReviewedComponentKindDecision,
} from "./component-kind-review";
import type {
  ComponentKindReplayCase,
  ComponentKindReplayEvidence,
} from "./component-kind-replay-cases";
import { locateExactEvidenceSpan } from "./evidence";

interface ReplayDecisionEvidenceCitation {
  referentHandle: string;
  evidenceCandidateId: string;
  blockId: string;
  exactQuote: string;
}

function exactDecisionEvidence(
  replay: ComponentKindReplayCase,
  decision: ReviewedComponentKindDecision,
) {
  if (
    decision.evidenceReferentHandle === null ||
    decision.evidenceCandidateId === null ||
    decision.evidenceBlockId === null ||
    decision.evidenceQuote === null
  ) {
    return null;
  }
  const citations: ReplayDecisionEvidenceCitation[] = [
    {
      referentHandle: decision.evidenceReferentHandle,
      evidenceCandidateId: decision.evidenceCandidateId,
      blockId: decision.evidenceBlockId,
      exactQuote: decision.evidenceQuote,
    },
    ...decision.supportingEvidence,
  ];
  const component = replay.partition.requiredComponents[0]!;
  return citations.every((citation) => {
    const member = component.members.find(
      (candidate) => candidate.referentHandle === citation.referentHandle,
    );
    const block = member?.sourceBlocks.find(
      (candidate) => candidate.blockId === citation.blockId,
    );
    return Boolean(
      member &&
        member.evidenceCandidateId === citation.evidenceCandidateId &&
        block &&
        locateExactEvidenceSpan(block, citation.exactQuote),
    );
  })
    ? citations
    : null;
}

function evidenceSetMatchesOracle(
  citations: readonly ReplayDecisionEvidenceCitation[],
  expected: ComponentKindReplayEvidence,
) {
  const primary = citations[0];
  if (
    !primary ||
    primary.referentHandle !== expected.referentHandle ||
    primary.evidenceCandidateId !== expected.evidenceCandidateId ||
    primary.blockId !== expected.blockId
  ) {
    return false;
  }
  return expected.acceptableSemanticFragmentSets.some(
    (fragments) =>
      fragments.length > 0 &&
      fragments.every((fragment) =>
        citations.some((citation) => citation.exactQuote.includes(fragment)),
      ),
  );
}

/**
 * Score only the model-owned normalized decision and exact source receipt.
 * These case oracles have no production classification authority.
 */
export function scoreComponentKindReplay(
  replay: ComponentKindReplayCase,
  result: ComponentKindReviewResult,
) {
  const issues: string[] = [];
  const component = replay.partition.requiredComponents[0]!;
  if (result.partitionHash !== replay.partition.partitionHash) {
    issues.push("partition hash differs");
  }
  if (result.decisions.length !== 1) {
    issues.push(`expected one decision, received ${result.decisions.length}`);
  }
  const decision = result.decisions[0];
  if (!decision) return issues;
  if (decision.partitionHash !== replay.partition.partitionHash) {
    issues.push("decision partition hash differs");
  }
  if (decision.componentHandle !== component.componentHandle) {
    issues.push("component handle differs");
  }
  if (decision.kindReviewHandle !== component.kindReviewHandle) {
    issues.push("kind review handle differs");
  }
  if (
    decision.componentFingerprint !==
    acceptedIdentityComponentKindFingerprint(component)
  ) {
    issues.push("component fingerprint differs");
  }
  if (decision.cacheHit) issues.push("kind review reused a cached artifact");
  if (decision.disposition !== replay.expected.disposition) {
    issues.push(
      `expected ${replay.expected.disposition}, received ${decision.disposition}`,
    );
  }
  if (decision.kind !== replay.expected.kind) {
    issues.push(`expected kind ${replay.expected.kind}, received ${decision.kind}`);
  }

  if (replay.expected.disposition === "keep") {
    if (
      decision.evidenceReferentHandle !== null ||
      decision.evidenceCandidateId !== null ||
      decision.evidenceBlockId !== null ||
      decision.evidenceQuote !== null ||
      decision.supportingEvidence.length > 0
    ) {
      issues.push("keep returned evidence");
    }
    return issues;
  }

  const citations = exactDecisionEvidence(replay, decision);
  if (
    !citations ||
    !replay.expected.acceptedPrimaryEvidence.some((evidence) =>
      evidenceSetMatchesOracle(citations, evidence),
    )
  ) {
    issues.push(
      "evidence set is not semantically sufficient within an accepted " +
        `source scope: ${JSON.stringify({
          primary: decision.evidenceQuote,
          supporting: decision.supportingEvidence.map(
            (evidence) => evidence.exactQuote,
          ),
        })}`,
    );
  }
  return issues;
}
