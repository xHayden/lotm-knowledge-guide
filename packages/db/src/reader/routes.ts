/**
 * Reader-facing URLs for an artifact.
 *
 * A slug belongs to a DESIGNATION, not to an entity: "zhou-mingrui" and
 * "klein-moretti" are separate rows pointing at one person, and the reader
 * repository resolves whichever one is asked for through the identity index to
 * the version visible at the reader's chapter. That behaviour is what makes a
 * name-shaped URL work at all, and it predates this module.
 *
 * What lives here is the naming itself: a slug is the human name, and nothing
 * else. The entity and claim UUIDs stay internal — they are how the corpus
 * refers to an artifact, never how a reader does. Uniqueness comes from a
 * numeric ladder applied only where two designations genuinely collide, so the
 * common case is a bare `/klein-moretti` and the rare case is
 * `/melissa-2` rather than a hash on every URL.
 *
 * Chapter gating is unchanged and unmentioned by the URL: a designation the
 * reader has not reached is not visible, so `/klein-moretti` is a 404 until
 * they meet the name, exactly as `/klein-moretti-c03b134c` was.
 */

/**
 * Top-level paths an artifact may never take, because articles are served from
 * the site root. Static Astro routes already win over the dynamic one, so a
 * collision would not break the page — it would silently make the ARTICLE
 * unreachable, which is worse. Reserving at write time keeps that impossible.
 *
 * Includes routes that do not exist yet: a slug minted today outlives the
 * decision to add `/chat`, and renaming an artifact's URL later is the exact
 * instability this module exists to remove.
 */
export const reservedReaderSlugs: ReadonlySet<string> = new Set([
  "404",
  "500",
  "about",
  "account",
  "api",
  "assets",
  "auth",
  "chat",
  "chats",
  "corrections",
  "e",
  "entity",
  "favicon.ico",
  "feedback",
  "graph",
  "images",
  "index",
  "login",
  "logout",
  "maintenance",
  "manifest.json",
  "progress",
  "public",
  "robots.txt",
  "search",
  "settings",
  "sign-in",
  "sign-out",
  "sign-up",
  "sitemap.xml",
  "static",
  "support",
  "topic",
  "well-known",
  // Astro's own build namespaces.
  "_astro",
  "_image",
  "_server-islands",
]);

/**
 * The reader-facing name, reduced to URL characters. Unchanged from the
 * generator this replaces, so a name that produced `klein-moretti-c03b134c`
 * now produces `klein-moretti`; only the suffix is gone.
 */
export function slugifyReaderName(value: string) {
  return (
    value
      .normalize("NFKD")
      .replace(/\p{Diacritic}/gu, "")
      .toLocaleLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "topic"
  );
}

/**
 * The slug for one designation: its name, or the first free rung of a numeric
 * ladder when that name is already spoken for.
 *
 * `isTaken` is asked in the caller's transaction so a chapter being ingested
 * sees the designations written moments earlier in the same commit. The ladder
 * is deterministic for a given corpus: chapters are ingested in order, and
 * designations within a chapter keep model output order, so a rebuild
 * reproduces the same URLs. That is a real improvement on the UUID suffix it
 * replaces, which was reshuffled by every rebuild.
 */
export async function resolveReaderSlug(
  name: string,
  isTaken: (candidate: string) => Promise<boolean>,
  options: { maxRungs?: number } = {},
) {
  const base = slugifyReaderName(name);
  const start = reservedReaderSlugs.has(base) ? 2 : 1;
  const maxRungs = options.maxRungs ?? 500;
  for (let rung = start; rung < start + maxRungs; rung += 1) {
    const candidate = rung === 1 ? base : `${base}-${rung}`;
    if (!(await isTaken(candidate))) return candidate;
  }
  throw new Error("READER_SLUG_LADDER_EXHAUSTED");
}

/**
 * The page an artifact is READ at: `/e/<name>`.
 *
 * One namespace for entities, addressed by the readable name. This is the
 * canonical address — what `<link rel=canonical>` declares, what the sitemap
 * lists, what every href shows, and what the address bar settles on. The name
 * is derived from the corpus and can move; `/e/<entity-id>` (below) is the
 * handle that never does.
 */
export function readerEntityPath(slug: string) {
  return `/e/${slug}`;
}

/**
 * The permalink: the same `/e/` namespace, addressed by entity id.
 *
 * A name-derived slug moves as the corpus grows — `/klein` and `/klein-5`
 * swapped meaning within one ingest run — so anything held OUTSIDE the
 * database (bookmarks, notes, old stored citations) should use this. It
 * redirects to `/e/<name>` as known at the reader's chapter.
 */
export function readerArtifactPath(entityId: string) {
  return `/e/${entityId}`;
}

/**
 * How an artifact is named in the interface: the designation the reader knows,
 * with the chapter it became known. The slug is plumbing and is never shown.
 */
export function readerArtifactLabel(input: {
  name: string;
  chapter: number;
}) {
  return `${input.name} · Chapter ${input.chapter}`;
}

/**
 * Recovers the pre-ladder slug from a legacy hashed one so an old link can be
 * redirected instead of dropped. Legacy preferred names carried one 8-hex
 * suffix and legacy aliases carried two; both are stripped.
 */
export function legacyReaderSlugBase(slug: string) {
  return slug.replace(/(?:-[0-9a-f]{8}){1,2}$/u, "");
}
