/**
 * The spoiler differential: for each reader chapter N, every reader surface
 * computed on the full corpus must equal the same surface computed on the
 * corpus truncated to chapters <= N. A difference means something a reader at
 * Chapter N sees depends on a later chapter.
 *
 * This module is the pure part: arm orchestration, canonical hashing and
 * comparison. It knows nothing about the database; `reader-surfaces.ts` binds
 * it to a throwaway clone, and the unit tests bind it to an invented
 * in-memory corpus. It decides nothing about the corpus and writes nothing.
 *
 * Output carries no corpus text: a difference is a surface name, the chapter,
 * a probe key (an entity ID, a slug, a name-row ID or a fixed label) and two
 * content hashes.
 */
import { createHash } from "node:crypto";

export type Arm = "full" | "truncated";

/** Records one value of one surface under a probe key; the value is hashed at once and dropped. */
export type RecordSurface = (surface: string, key: string, value: unknown) => void;

export interface SpoilerDifferentialPlan<Tx, Probes> {
  readonly chapters: readonly number[];
  /**
   * Runs `body` on one arm at `chapter` and discards every change the arm
   * made. The truncated arm sees only chapters <= `chapter`.
   */
  withArm<T>(chapter: number, arm: Arm, body: (tx: Tx) => Promise<T>): Promise<T>;
  /** Probe inputs, read from the FULL arm and reused unchanged by the truncated arm. */
  probes(tx: Tx, chapter: number): Promise<Probes>;
  /** Every reader surface at `chapter`, reported through `record`. */
  project(tx: Tx, chapter: number, probes: Probes, record: RecordSurface): Promise<void>;
}

export interface SurfaceDifference {
  chapter: number;
  surface: string;
  key: string;
  /** Content hash on the full corpus, or null when the full arm has no value under this key. */
  full: string | null;
  /** Content hash on the truncated corpus, or null when that arm has no value under this key. */
  truncated: string | null;
}

export interface ChapterDifferential {
  chapter: number;
  /** Values recorded per surface on the full arm. Zero everywhere means a vacuous comparison. */
  sizes: Record<string, number>;
  differences: SurfaceDifference[];
  elapsedMs: number;
}

/** Surface -> probe key -> full SHA-256 of the canonical value. */
export type SurfaceDigests = Map<string, Map<string, string>>;

function canonical(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Map) return [...value.entries()].map(([k, v]) => [canonical(k), canonical(v)]);
  if (value instanceof Set) return [...value].map(canonical);
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .filter((key) => record[key] !== undefined)
        .map((key) => [key, canonical(record[key])]),
    );
  }
  return value;
}

/**
 * JSON with object keys sorted, Dates as ISO strings, Maps and Sets as arrays.
 * Array order is kept: it is display order, and a reordering is a difference.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonical(value)) ?? "undefined";
}

export function contentHash(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

/** A recorder that hashes each value immediately, so an arm never holds every page at once. */
export function surfaceRecorder(): { record: RecordSurface; digests: SurfaceDigests } {
  const digests: SurfaceDigests = new Map();
  const record: RecordSurface = (surface, key, value) => {
    let keys = digests.get(surface);
    if (!keys) digests.set(surface, (keys = new Map()));
    if (keys.has(key)) throw new Error(`SPOILER_DIFFERENTIAL_DUPLICATE_KEY: ${surface}`);
    keys.set(key, contentHash(value));
  };
  return { record, digests };
}

/** Every key whose content differs between the arms, including keys only one arm has. */
export function compareSurfaces(
  chapter: number,
  full: SurfaceDigests,
  truncated: SurfaceDigests,
): SurfaceDifference[] {
  const differences: SurfaceDifference[] = [];
  const surfaces = [...new Set([...full.keys(), ...truncated.keys()])].sort();
  for (const surface of surfaces) {
    const a = full.get(surface) ?? new Map<string, string>();
    const b = truncated.get(surface) ?? new Map<string, string>();
    const keys = [...new Set([...a.keys(), ...b.keys()])].sort();
    for (const key of keys) {
      const fullHash = a.get(key) ?? null;
      const truncatedHash = b.get(key) ?? null;
      if (fullHash !== truncatedHash) {
        differences.push({
          chapter,
          surface,
          key,
          full: fullHash?.slice(0, 16) ?? null,
          truncated: truncatedHash?.slice(0, 16) ?? null,
        });
      }
    }
  }
  return differences;
}

/** Runs the differential chapter by chapter, full arm first so its probes drive both arms. */
export async function runSpoilerDifferential<Tx, Probes>(
  plan: SpoilerDifferentialPlan<Tx, Probes>,
  onChapter?: (result: ChapterDifferential) => void,
): Promise<ChapterDifferential[]> {
  const results: ChapterDifferential[] = [];
  for (const chapter of plan.chapters) {
    const started = Date.now();
    const fullRecorder = surfaceRecorder();
    const probes = await plan.withArm(chapter, "full", async (tx) => {
      const chapterProbes = await plan.probes(tx, chapter);
      await plan.project(tx, chapter, chapterProbes, fullRecorder.record);
      return chapterProbes;
    });
    const truncatedRecorder = surfaceRecorder();
    await plan.withArm(chapter, "truncated", (tx) =>
      plan.project(tx, chapter, probes, truncatedRecorder.record),
    );
    const result: ChapterDifferential = {
      chapter,
      sizes: Object.fromEntries(
        [...fullRecorder.digests].map(([surface, keys]) => [surface, keys.size]),
      ),
      differences: compareSurfaces(chapter, fullRecorder.digests, truncatedRecorder.digests),
      elapsedMs: Date.now() - started,
    };
    results.push(result);
    onChapter?.(result);
  }
  return results;
}

/** `1:8` (inclusive), `3,5,8`, or `5`; ascending, positive, without duplicates. */
export function parseChapterList(value: string): number[] {
  const range = /^(\d+):(\d+)$/u.exec(value);
  const chapters = range
    ? Array.from(
        { length: Math.max(0, Number(range[2]) - Number(range[1]) + 1) },
        (_, index) => Number(range[1]) + index,
      )
    : value.split(",").map((part) => (/^\d+$/u.test(part.trim()) ? Number(part.trim()) : Number.NaN));
  if (chapters.length === 0 || chapters.some((chapter) => !Number.isSafeInteger(chapter) || chapter < 1)) {
    throw new Error("SPOILER_AUDIT_USAGE: --chapters takes START:END, a comma list, or one chapter (all positive)");
  }
  return [...new Set(chapters)].sort((a, b) => a - b);
}

export interface SpoilerAuditArguments {
  template: string;
  chapters: number[];
  out: string | null;
}

/**
 * `--template NAME --chapters 1:8 [--out DIR]`, also as `--name=value`. A
 * rejected argument is never echoed: it could be a URL carrying a password.
 */
export function parseSpoilerAuditArguments(argv: readonly string[]): SpoilerAuditArguments {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] as string;
    if (argument === "--") continue;
    const match = /^--(template|chapters|out)(?:=(.*))?$/u.exec(argument);
    if (!match) throw new Error("SPOILER_AUDIT_USAGE: unknown argument");
    const value = match[2] ?? argv[(index += 1)];
    if (value === undefined || value === "" || values.has(match[1] as string)) {
      throw new Error(`SPOILER_AUDIT_USAGE: --${match[1]} needs exactly one value`);
    }
    values.set(match[1] as string, value);
  }
  const template = values.get("template");
  const chapters = values.get("chapters");
  if (!template || !chapters) throw new Error("SPOILER_AUDIT_USAGE: --template and --chapters are required");
  return { template, chapters: parseChapterList(chapters), out: values.get("out") ?? null };
}
