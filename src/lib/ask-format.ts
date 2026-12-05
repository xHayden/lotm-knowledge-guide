/**
 * How an answer's citations are parsed — shared by the server, which renders a
 * stored transcript, and the browser, which reveals a live one. One definition
 * so a re-opened chat looks exactly like the answer did when it arrived.
 *
 * Deliberately free of server imports so it can be bundled into the client.
 */

export interface AnswerSource {
  name: string;
  chapter: number | null;
  href: string | null;
}

export type AnswerSegment =
  | { kind: "text"; value: string }
  | { kind: "cite"; index: number; source: AnswerSource };

/**
 * Paragraphs of segments. Citation marks are recognised only when the sources
 * array actually has that entry; an unmatched `[7]` stays literal text rather
 * than becoming a mark that points nowhere.
 */
export function answerParagraphs(
  text: string,
  sources: readonly AnswerSource[],
): AnswerSegment[][] {
  return text
    .split(/\n{2,}/u)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => {
      const pieces = paragraph.split(/(\[\d+\])/gu);
      const segments: AnswerSegment[] = [];
      for (const [index, piece] of pieces.entries()) {
        if (!piece) continue;
        const marker = /^\[(\d+)\]$/u.exec(piece);
        const source = marker ? sources[Number(marker[1]) - 1] : undefined;
        if (marker && source) {
          segments.push({
            kind: "cite",
            index: Number(marker[1]),
            source,
          });
          continue;
        }
        // The model is inconsistent about the space before a marker. A citation
        // sits against the word it supports, as it does in the articles, so the
        // gap is closed here rather than left to chance.
        const next = /^\[(\d+)\]$/u.exec(pieces[index + 1] ?? "");
        const trimmed =
          next && sources[Number(next[1]) - 1]
            ? piece.replace(/[ \t]+$/u, "")
            : piece;
        segments.push({ kind: "text", value: trimmed });
      }
      return segments;
    });
}

/** The label under a lookup trace once it has stopped running. */
export function traceSummary(steps: number, seconds?: number) {
  const elapsed = seconds === undefined ? "" : ` in ${seconds.toFixed(1)}s`;
  if (steps === 0) return `Answered${elapsed}`;
  return `${steps} ${steps === 1 ? "lookup" : "lookups"}${elapsed}`;
}

/**
 * A lookup step as shown to the reader. `scoped` marks a detail taken from what
 * the reader's own chapter scope returned (article names, a recap's chapter).
 * Steps stored before December 5, 2026 carry the model's raw search query or
 * guessed slug instead, which can hold names the model remembers from later in
 * the book; they render as the bare verb.
 */
export type AskStep = { tool: string; detail: string; scoped?: boolean };

export function stepLabel(tool: string, detail: string, scoped = true) {
  if (tool === "search_guide") return scoped && detail ? `Found ${detail}` : "Searched";
  const verb = "Read";
  return scoped && detail ? `${verb} ${detail}` : verb;
}

/**
 * The step detail for a tool result: only names and chapters the reader's own
 * scope returned, never the model's arguments. Mechanical copying.
 */
export function scopedStepDetail(tool: string, result: unknown): string {
  if (!result || typeof result !== "object") return "";
  const record = result as Record<string, unknown>;
  if (tool === "search_guide" && Array.isArray(record.results)) {
    const names = record.results
      .map((match) => (match && typeof match === "object" ? (match as { name?: unknown }).name : null))
      .filter((name): name is string => typeof name === "string");
    return names.length === 0 ? "" : names.slice(0, 3).join(", ") + (names.length > 3 ? ", …" : "");
  }
  if (tool === "read_article" && record.found === true && typeof record.name === "string") return record.name;
  if (tool === "read_chapter_recap" && record.available === true && typeof record.chapter === "number")
    return `the Chapter ${record.chapter} recap`;
  return "";
}
