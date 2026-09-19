import type { JevPacket } from "./jev-packets";

/** Synthetic calibration controls, explicitly separate from measured corpus findings. */
export const jevControls = [
  { key: "different_objects", category: "object_identity_conflation", expected: "supported", source: "Alice owns a red revolver. Bob owns a different silver revolver. Both revolvers are on the table at the same time.", rows: ["Alice owns this revolver.", "Bob owns this same revolver."] },
  { key: "transferred_object", category: "object_identity_conflation", expected: "not_supported", source: "Alice gave her red revolver to Bob. Bob now owns the very same revolver Alice used to own.", rows: ["Alice previously owned this revolver.", "Bob now owns this revolver."] },
  { key: "wrong_role_holder", category: "role_holder_capture", expected: "supported", source: "Dr Alice works in the northern clinic. In the southern clinic, Bob, a different doctor, treats Jane. Alice is not present.", rows: ["Dr Alice treats Jane in the southern clinic."] },
  { key: "correct_role_holder", category: "role_holder_capture", expected: "not_supported", source: "Dr Alice is the only doctor in the room. Jane addresses Alice as Doctor. Alice treats Jane.", rows: ["Dr Alice treats Jane."] },
  { key: "corrupted_profession", category: "prose_reference_corruption", expected: "supported", source: "Jane previously worked as a doctor. Alice is a different person.", rows: ["Jane previously worked as an Alice."], context: { storedProse: "Jane previously worked as a doctor.", renderedProse: "Jane previously worked as an Alice." } },
  { key: "legitimate_name", category: "prose_reference_corruption", expected: "not_supported", source: "Alice Smith is also called Alice. Jane is friends with Alice Smith.", rows: ["Jane is friends with Alice Smith."], context: { storedProse: "Jane is friends with Alice.", renderedProse: "Jane is friends with Alice Smith." } },
  { key: "unknown_problem", category: "unclassified_problem", expected: "supported", source: "Jane may have visited the city, but nobody knows whether she did.", rows: ["Jane definitely visited the city."], context: { epistemicStatus: "confirmed" } },
  { key: "clean_fact", category: "unclassified_problem", expected: "not_supported", source: "Jane is twenty-three years old.", rows: ["Jane is twenty-three years old."] },
] as const;

export function buildJevControls(): JevPacket[] {
  return jevControls.map((c) => ({ id: `control-${c.key}`, mode: "control", chapter: 1, entityIds: ["synthetic-subject"],
    focus: "Assess current database records against the supplied authoritative source narrative. These are synthetic examples, not book facts.",
    records: c.rows.map((text, i) => ({ id: `control-record-${i}`, type: "observation", chapter: 1, entityIds: ["synthetic-subject"], text, runId: null, data: {} })),
    context: { sourceBlocks: [{ blockId: "b1", chapter: 1, text: c.source }], ...("context" in c ? c.context : {}) },
    limitations: ["Synthetic calibration control; no historical corpus provenance."] }));
}
