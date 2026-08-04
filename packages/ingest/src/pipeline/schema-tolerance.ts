import { z } from "zod";

// Parse-layer tolerance primitives. gemma on this Ollama/MLX build does not
// grammar-enforce the `format` JSON schema, so it occasionally deviates from the
// requested shape — a mistyped key ("RATIONLE" for "rationale"), an omitted
// array, or an object emitted as a single-element array. These helpers salvage
// those near-misses on the PARSE side only; the strict wire/format schema handed
// to the model is never wrapped, so model guidance is unchanged.

/**
 * Levenshtein distance <= 1 (equality included) with an early bail. Used to
 * repair a single near-miss key typo without admitting arbitrary keys.
 */
export function isKeyWithinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  if (la === lb) {
    let diffs = 0;
    for (let i = 0; i < la; i += 1) {
      if (a[i] !== b[i]) {
        diffs += 1;
        if (diffs > 1) return false;
      }
    }
    return diffs === 1;
  }
  // Lengths differ by exactly one: allow a single insertion/deletion.
  const shorter = la < lb ? a : b;
  const longer = la < lb ? b : a;
  let i = 0;
  let j = 0;
  let skipped = false;
  while (i < shorter.length && j < longer.length) {
    if (shorter[i] === longer[j]) {
      i += 1;
      j += 1;
    } else {
      if (skipped) return false;
      skipped = true;
      j += 1;
    }
  }
  return true;
}

/**
 * Remap near-miss object keys onto the canonical keys before validation. An
 * incoming key is rerouted to a canonical key when it matches case-insensitively
 * or within one edit, provided that canonical key was not itself supplied.
 * Salvages a single key typo; never overwrites an exact key.
 */
export function withKeyAliases<T extends z.ZodTypeAny>(
  objectSchema: T,
  canonicalKeys: readonly string[],
): z.ZodType<z.output<T>> {
  return z.preprocess((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return value;
    }
    const input = value as Record<string, unknown>;
    const remapped: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(input)) {
      if (canonicalKeys.includes(key)) {
        remapped[key] = entry;
        continue;
      }
      const lowerKey = key.toLowerCase();
      const alias = canonicalKeys.find(
        (canon) =>
          !(canon in input) &&
          !(canon in remapped) &&
          (canon.toLowerCase() === lowerKey ||
            isKeyWithinOneEdit(canon.toLowerCase(), lowerKey)),
      );
      remapped[alias ?? key] = entry;
    }
    return remapped;
  }, objectSchema) as z.ZodType<z.output<T>>;
}

/** Unwrap a single-element array that wraps one object into that object. */
export function coerceSingleObject<T extends z.ZodTypeAny>(
  objectSchema: T,
): z.ZodType<z.output<T>> {
  return z.preprocess((value) => {
    if (
      Array.isArray(value) &&
      value.length === 1 &&
      value[0] !== null &&
      typeof value[0] === "object" &&
      !Array.isArray(value[0])
    ) {
      return value[0];
    }
    return value;
  }, objectSchema) as z.ZodType<z.output<T>>;
}

/**
 * A forgiving array: a missing/null value becomes [], a lone value becomes
 * [value], and any element that fails `element` is dropped instead of failing
 * the whole array. Drop-invalid-keep-valid at the parse layer, so one malformed
 * item never crashes an otherwise-usable response and an omitted array is empty
 * rather than a hard schema failure.
 */
export function tolerantArray<T extends z.ZodTypeAny>(
  element: T,
): z.ZodType<z.output<T>[]> {
  return z.preprocess(
    (value) => {
      if (value == null) return [];
      if (Array.isArray(value)) return value;
      return [value];
    },
    z.array(z.unknown()).transform((items) =>
      items.flatMap((item) => {
        const parsed = element.safeParse(item);
        return parsed.success ? [parsed.data as z.output<T>] : [];
      }),
    ),
  ) as z.ZodType<z.output<T>[]>;
}
