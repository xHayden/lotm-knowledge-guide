import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { IngestionConfig } from "../config";
import type { Historian } from "../pipeline/historian";
import { buildReconsiderationScope, reconsiderIdentityComponents } from "../pipeline/identity-review-reconsideration";
import { structuredAgentChat } from "../pipeline/ollama";
import { reconstructAcceptedPrefix, type FrozenIdentityFixture } from "./identity-reconsideration-prefix";

vi.mock("../pipeline/ollama", async (original) => ({
  ...(await original<typeof import("../pipeline/ollama")>()),
  structuredAgentChat: vi.fn(),
}));

const fixturePath = fileURLToPath(new URL(
  "../../../../.data/identity-reconsideration-20260930/ch19-fixture-v3/fixture.json", import.meta.url));
const archivePresent = existsSync(fixturePath);

describe.skipIf(!archivePresent)("frozen Chapter 19 private prefix", () => {
  it("rebuilds r0–r31 accepted state and invokes the production focused packet builder offline", async () => {
    const fixture = JSON.parse(await readFile(fixturePath, "utf8")) as FrozenIdentityFixture;
    const prefix = reconstructAcceptedPrefix(fixture);
    expect(prefix.items).toHaveLength(58); // The old chapter catalog was not truncated at r32.
    expect(prefix.comparisons).toHaveLength(32);
    expect(prefix.groups.find((group) => group.prior?.key === "p47")?.members
      .map((member) => member.item.handle)).toEqual(["r11", "r29"]);
    expect(prefix.provenanceGaps).toHaveLength(25); // Unexecuted r33–r57 receipts cannot be fabricated.

    const selected = prefix.groups.find((group) => group.prior?.key === "p47" &&
      group.members.some((member) => member.item.handle === "r11"))!;
    const proposal = fixture.r32ProvisionalProposal!;
    expect(proposal.eventId).toBe("70310b91-4c26-4874-ab4a-653114ee1b5d");
    const trigger = fixture.turns[32]!;
    const triggerRecord = {
      referentHandle: "r32",
      currentMeaning: proposal.result.currentMeaning,
      shownCompleteCurrentSourceBlockIds: trigger.shownCompleteCurrentSourceBlockIds,
      inspectedCompleteCurrentSourceBlockIds: proposal.inspectedCompleteCurrentSourceBlockIds,
      candidateBindings: trigger.input.candidateBindings.map((binding) => ({
        candidateHandle: binding.candidateHandle,
        referentHandles: binding.referentHandles,
        priorTarget: binding.priorTarget ? {
          candidateSetId: binding.priorTarget.candidateSetId,
          candidateHandle: binding.priorTarget.candidateHandle,
        } : null,
      })),
      comparisons: proposal.result.comparisons,
    };
    const input = {
      config: { IDENTITY_REVIEW_PERSISTENT_CONTEXT: "1" } as IngestionConfig,
      chapter: 19, current: prefix.items[32]!, blocks: prefix.blocks,
      // r32 never completed. Its last archived final proposal is only a
      // triggering proposal, never a gold or accepted prefix decision.
      currentMember: { item: prefix.items[32]!, kind: proposal.result.designationKind,
        designationText: null },
      groups: prefix.groups, selectedGroups: new Set([selected]),
      selectedPriorKeys: new Set(["p46"]), comparisons: [...prefix.comparisons, triggerRecord],
      historian: {} as Historian,
      priorObjectHandle: (target: { handle: string }) => target.handle,
    };
    const scope = buildReconsiderationScope(input);
    expect(scope.affected.map((item) => item.handle)).toEqual(["r11", "r29", "r32"]);
    expect(scope.rows.length).toBeGreaterThan(27);
    expect(scope.shownBlocks).toHaveLength(13);
    expect(scope.priorOptions).toHaveLength(24);

    let packet: any;
    let systemPrompt = "";
    let toolNames: string[] = [];
    let toolDefinitions: readonly unknown[] = [];
    let schemaBytes = 0;
    vi.mocked(structuredAgentChat).mockImplementationOnce(async (_config, schema, messages, tools) => {
      systemPrompt = messages[0]!.content!;
      packet = JSON.parse(messages[1]!.content!);
      toolNames = tools.map((tool: any) => tool.function.name);
      toolDefinitions = tools;
      schemaBytes = Buffer.byteLength(JSON.stringify(z.toJSONSchema(schema)));
      throw new Error("IDENTITY_OFFLINE_PACKET_CAPTURED");
    });
    await expect(reconsiderIdentityComponents(input)).rejects.toThrow("IDENTITY_OFFLINE_PACKET_CAPTURED");
    expect(packet.affectedReferents.map((item: any) => item.referentHandle))
      .toEqual(["r11", "r29", "r32"]);
    expect(packet.revisableRows).toHaveLength(scope.rows.length);
    expect(packet.sourceBlocks).toHaveLength(13);
    expect(toolNames).toEqual(["inspect_chapter_source", "inspect_prior_target"]);
    // These are UTF-8 bytes of the prompt/packet, not provider-billed tokens or
    // an HTTP wire comparison: the new operation has a new schema and tools.
    const promptAndPacketBytes = Buffer.byteLength(systemPrompt) +
      Buffer.byteLength(JSON.stringify(packet));
    expect(promptAndPacketBytes).toBeGreaterThan(0);
    if (process.env.IDENTITY_RECONSIDERATION_PACKET_METRICS === "1") {
      process.stdout.write(`${JSON.stringify({
        archivedProvisionalEventId: proposal.eventId,
        affectedReferents: scope.affected.length,
        revisableRows: scope.rows.length,
        shownSourceBlocks: scope.shownBlocks.length,
        originalPriorOptions: scope.priorOptions.length,
        promptBytes: Buffer.byteLength(systemPrompt),
        packetBytes: Buffer.byteLength(JSON.stringify(packet)),
        toolDefinitionBytes: Buffer.byteLength(JSON.stringify(toolDefinitions)),
        responseSchemaBytes: schemaBytes,
        totalComponentBytes: promptAndPacketBytes +
          Buffer.byteLength(JSON.stringify(toolDefinitions)) + schemaBytes,
      })}\n`);
    }
    expect(packet).not.toHaveProperty("expectedAnswer");
  });
});
