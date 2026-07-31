/**
 * A claim with a second typed endpoint must be retrievable from either side.
 * Keep source order while collapsing an identity-resolved self endpoint.
 */
export function claimSearchEndpointIds(
  subjectEntityId: string,
  relatedEntityId?: string,
) {
  return [
    ...new Set([
      subjectEntityId,
      ...(relatedEntityId ? [relatedEntityId] : []),
    ]),
  ];
}
