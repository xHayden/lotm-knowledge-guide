import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, updatedAt } from "./helpers";
import { entities, entityNames } from "./knowledge";
import { readerSchema } from "./namespaces";
import { books } from "./source";

/**
 * The public URL of an artifact.
 *
 * This is a PROJECTION, not a claim, and the distinction is load-bearing.
 * `knowledge.entity_names.slug` is part of a published claim, and published
 * claims are immutable — `prevent_published_mutation` rejects any update, which
 * is exactly the guarantee that keeps the corpus honest. A URL is a
 * presentation decision that has to be able to change (a collision appears, a
 * route name gets reserved), so it cannot live on the claim.
 *
 * Keeping it here also fixes the stability problem that prompted the change:
 * the legacy slug embedded a `defaultRandom()` UUID fragment, so every rebuild
 * silently reissued every URL. A projection is rebuilt from display names,
 * which do not change between rebuilds, so `/klein-moretti` survives them.
 *
 * Chapter gating is deliberately NOT duplicated here. The row only maps a name
 * to a designation; whether the reader may see that designation is decided
 * where it already is, in the reader repository's `visible_from_chapter`
 * filter. One authority, not two that can disagree.
 */
export const artifactSlugs = readerSchema.table(
  "artifact_slugs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    /** The reader-facing name: `klein-moretti`, or `melissa-2` on collision. */
    slug: text("slug").notNull(),
    /** The designation this URL names. Cascades with the corpus it derives from. */
    entityNameId: uuid("entity_name_id")
      .notNull()
      .references(() => entityNames.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    // NOT unique on (book, slug), deliberately. One artifact often carries the
    // same name on several designation rows — "Klein" appears five times across
    // two entities — and a per-row URL gave the canonical article a ladder rung
    // like `/klein-5` while `/klein` pointed at an older row of the same
    // person. The projection assigns one slug per (entity, name) group and
    // writes it to every member, so whichever row is canonical at the reader's
    // chapter resolves to the same clean URL. Distinctness ACROSS groups is
    // guaranteed by the projection's ladder, not by this index.
    index("artifact_slugs_book_slug_idx").on(table.bookId, table.slug),
    // Still one row per designation: the projection replaces rather than
    // accumulates on rebuild.
    uniqueIndex("artifact_slugs_designation_idx").on(table.entityNameId),
    index("artifact_slugs_book_idx").on(table.bookId),
    check("artifact_slugs_slug_nonempty", sql`length(trim(${table.slug})) > 0`),
    check(
      "artifact_slugs_slug_shape",
      sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`,
    ),
  ],
);

/**
 * A signed-in reader.
 *
 * Identity itself belongs to Supabase Auth (`auth.users`); this row is only the
 * guide's own state for that person. `accountId` is the Supabase user id and
 * carries no foreign key on purpose: `auth` is managed by Supabase migrations,
 * not by drizzle, and coupling the two would make either one's migration order
 * depend on the other's. A deleted user leaves a row here that nothing reads.
 *
 * Reading progress lives here so it follows the person across devices. Signed
 * out, the existing signed `lotm-reader-boundary` cookie remains authoritative
 * — see `src/lib/reader-progress.ts` for the one place that arbitrates.
 */
export const accounts = readerSchema.table(
  "accounts",
  {
    accountId: uuid("account_id").primaryKey(),
    email: text("email"),
    chapter: integer("chapter"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check(
      "accounts_chapter_positive",
      sql`${table.chapter} is null or ${table.chapter} > 0`,
    ),
  ],
);

/**
 * One conversation with the guide, owned by exactly one account.
 *
 * `chapter` records the boundary the conversation was started at. It is
 * reporting, not authority: every answer is re-gated at request time against
 * the reader's CURRENT chapter, so re-opening an old chat after reading further
 * never replays stale permissions, and a chat started at chapter 400 shows
 * nothing extra to an account that has since been lowered to chapter 3.
 */
export const chats = readerSchema.table(
  "chats",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id").notNull(),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    /** The opening question, trimmed — what the chat is called in a list. */
    title: text("title").notNull(),
    chapter: integer("chapter").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("chats_account_idx").on(table.accountId, table.updatedAt),
    check("chats_title_nonempty", sql`length(trim(${table.title})) > 0`),
    check("chats_chapter_positive", sql`${table.chapter} > 0`),
  ],
);

/**
 * One turn. Assistant turns keep the sources, follow-ups, and lookup trace that
 * were shown at the time, so re-opening a chat shows what the reader actually
 * saw rather than a re-run that might answer differently.
 *
 * A stored source link is a URL that was valid when written. Slugs are a
 * rebuildable projection, so a link can go stale; `/entity/*` and the internal
 * slug both still resolve, and a dead link 404s like any other.
 */
export const chatMessages = readerSchema.table(
  "chat_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    role: text("role").$type<"user" | "assistant">().notNull(),
    content: text("content").notNull(),
    /** `[{ name, chapter, href }]` exactly as rendered. Empty for user turns. */
    sources: jsonb("sources").$type<
      Array<{ name: string; chapter: number | null; href: string | null }>
    >(),
    followUps: jsonb("follow_ups").$type<string[]>(),
    steps: jsonb("steps").$type<Array<{ tool: string; detail: string }>>(),
    /** The reader boundary this specific turn was answered at. */
    chapter: integer("chapter").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    index("chat_messages_chat_idx").on(table.chatId, table.createdAt),
    check(
      "chat_messages_role_known",
      sql`${table.role} in ('user', 'assistant')`,
    ),
    check("chat_messages_chapter_positive", sql`${table.chapter} > 0`),
  ],
);

/**
 * Who may review reported mistakes.
 *
 * Keyed by EMAIL, not by account id, so an administrator can be designated
 * before they have ever signed in — there is no account row until a first
 * sign-in creates one. Populated after migration rather than from `seed.sql`,
 * because seeds are wiped and re-run by `db:reset` while this is an operational
 * fact about the deployment.
 */
export const adminEmails = readerSchema.table("admin_emails", {
  email: text("email").primaryKey(),
  createdAt: createdAt(),
});

/**
 * A reader's report that something in the guide is wrong.
 *
 * A report is a SUBMISSION and never touches the corpus. Claims are an
 * evidence-backed ledger whose published rows are immutable, and whose only
 * removal path is adjudication; a stranger with a form cannot be an authority
 * over that. These rows queue for a human, and acting on one is a separate,
 * deliberate act performed through the pipeline's own mechanisms.
 *
 * Deliberately no foreign key to `entities` or `books`. Corpus rows are
 * regenerable and a rebuild reissues their ids — a cascade would delete the
 * reader's words along with the article they were about. The artifact is
 * recorded by the slug and id as they stood, which is enough to find it again
 * and honest about being a snapshot.
 */
export const corrections = readerSchema.table(
  "corrections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id").notNull(),
    /** The book slug, not its id: ids do not survive a rebuild. */
    bookSlug: text("book_slug").notNull(),
    /** Public slug of the artifact as it stood when reported. */
    artifactSlug: text("artifact_slug"),
    /** Soft reference; may point at an entity a later rebuild replaced. */
    entityId: uuid("entity_id"),
    /** The reader's boundary when reporting, so the claim can be located. */
    chapter: integer("chapter").notNull(),
    body: text("body").notNull(),
    status: text("status")
      .$type<"open" | "accepted" | "declined">()
      .default("open")
      .notNull(),
    /** Reviewer's note. The reader is never shown a bare status flip. */
    resolution: text("resolution"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("corrections_status_idx").on(table.status, table.createdAt),
    index("corrections_account_idx").on(table.accountId, table.createdAt),
    check("corrections_body_nonempty", sql`length(trim(${table.body})) > 0`),
    check(
      "corrections_status_known",
      sql`${table.status} in ('open', 'accepted', 'declined')`,
    ),
    check("corrections_chapter_positive", sql`${table.chapter} > 0`),
  ],
);

/**
 * One stored recap per chapter — what happened in Chapter N, in plain prose.
 *
 * A projection over the immutable chapter text, generated once on first demand
 * (a chapter's words never change, so neither does its recap) and readable
 * forever after. Exists for the ask agent: audited chats show questions like
 * "what happened in the chapter I just read?" failing because no chapter-shaped
 * retrieval existed — full-text search has a literal dead zone for the phrase
 * "chapter 8" while 105 chapter-8 documents sat unreachable beside it.
 *
 * Spoiler gating deliberately does NOT live here (source tables are not
 * reader-scoped): the ONLY read path is the recap library, which refuses any
 * chapter above the caller's reader scope.
 */
export const chapterRecaps = readerSchema.table(
  "chapter_recaps",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    chapter: integer("chapter").notNull(),
    body: text("body").notNull(),
    /**
     * Entities the recap mentions, resolved at generation against a scope
     * pinned to this chapter. Soft references (no FK): a rebuild reissues
     * entity ids, and the slugs/names remain honest as written. They exist so
     * a recap-grounded answer can CITE — without them the flagship "what
     * happened in chapter N" flow produced answers with zero linkable sources.
     */
    mentions: jsonb("mentions").$type<
      Array<{ entityId: string; slug: string; name: string }>
    >(),
    /** Which model wrote it — recaps are regenerable, provenance is honesty. */
    model: text("model").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("chapter_recaps_book_chapter_idx").on(
      table.bookId,
      table.chapter,
    ),
    check("chapter_recaps_chapter_positive", sql`${table.chapter} > 0`),
    check("chapter_recaps_body_nonempty", sql`length(trim(${table.body})) > 0`),
  ],
);

/**
 * The model-written prose sections of an entity page: a current status and an
 * extended character portrait, as of one article version.
 *
 * Keyed by (entity, as_of_chapter) where as_of_chapter is the article's last
 * milestone at the viewer's boundary — the article is identical for every
 * reader chapter between milestones, so the digest is too, and version-pinned
 * views (?chapter=) reuse the same rows. Generated read-time through the
 * Gateway and cached here; this is the second documented exception to "reader
 * requests never call a language model", flagged READER_ENTITY_DIGEST.
 *
 * Inputs are exactly the chapter-scoped ReaderEntityPage being rendered, so a
 * digest can never contain a fact the requesting reader could not already see.
 * Cascades with entities: a corpus rebuild reissues entity ids and these rows
 * are regenerable derivations, not records.
 */
export const entityDigests = readerSchema.table(
  "entity_digests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    entityId: uuid("entity_id")
      .notNull()
      .references(() => entities.id, { onDelete: "cascade" }),
    asOfChapter: integer("as_of_chapter").notNull(),
    status: text("status").notNull(),
    portrait: text("portrait").notNull(),
    /**
     * sha256 of the exact serialized input the digest was written from. The
     * milestone alone is NOT a sufficient cache key: claim adjudications change
     * articles under an unchanged milestone routinely (1,287 adjudication rows
     * existed in a 15-chapter corpus), so a read that finds a row with a stale
     * hash regenerates in place instead of serving prose about retracted facts.
     */
    inputHash: text("input_hash").notNull(),
    model: text("model").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("entity_digests_entity_chapter_idx").on(
      table.entityId,
      table.asOfChapter,
    ),
    index("entity_digests_book_idx").on(table.bookId),
    check("entity_digests_chapter_positive", sql`${table.asOfChapter} > 0`),
    check(
      "entity_digests_status_nonempty",
      sql`length(trim(${table.status})) > 0`,
    ),
    check(
      "entity_digests_portrait_nonempty",
      sql`length(trim(${table.portrait})) > 0`,
    ),
  ],
);
