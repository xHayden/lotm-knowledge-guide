import {
  claimAdjudications,
  type ClaimAction,
  type ClaimKind,
} from "@lotm/db";

type PublicationBase = {
  bookId: string;
  claimKind: ClaimKind;
  claimId: string;
  reasonCode: string;
  ingestionRunId: string | null;
};

type PublicationDecision =
  | { action: Exclude<ClaimAction, "supersede"> }
  | { action: "supersede"; replacementClaimId: string };

export type PublicationEventInput = PublicationBase & PublicationDecision;
export type PublicationEvent = typeof claimAdjudications.$inferInsert;

export function publicationEvent(
  input: PublicationEventInput,
): PublicationEvent {
  return {
    ...input,
    replacementClaimId:
      input.action === "supersede" ? input.replacementClaimId : null,
  };
}

export function validatedPublication(
  input: Omit<PublicationBase, "reasonCode"> & { reasonCode?: string },
): PublicationEvent {
  return publicationEvent({
    ...input,
    action: "publish",
    reasonCode: input.reasonCode ?? "VALIDATED_EVIDENCE",
  });
}

export function validatedReplacementPublication(
  input: Omit<PublicationBase, "claimId" | "reasonCode"> & {
    claimId: string;
    previousClaimIds: readonly string[];
    publishReasonCode: string;
    supersedeReasonCode: string;
  },
): PublicationEvent[] {
  const previousClaimIds = [
    ...new Set(
      input.previousClaimIds.filter(
        (claimId) => claimId !== input.claimId,
      ),
    ),
  ];
  return [
    ...previousClaimIds.map((claimId) =>
      publicationEvent({
        bookId: input.bookId,
        claimKind: input.claimKind,
        claimId,
        action: "supersede",
        replacementClaimId: input.claimId,
        reasonCode: input.supersedeReasonCode,
        ingestionRunId: input.ingestionRunId,
      }),
    ),
    validatedPublication({
      bookId: input.bookId,
      claimKind: input.claimKind,
      claimId: input.claimId,
      reasonCode: input.publishReasonCode,
      ingestionRunId: input.ingestionRunId,
    }),
  ];
}

export function chapterProjectionState(
  readerThroughChapter: number,
  chapter: number,
) {
  return readerThroughChapter >= chapter
    ? "reader_ready"
    : "private_ready_reader_blocked";
}
