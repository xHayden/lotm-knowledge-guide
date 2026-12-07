import {
  isIdentityPredicate,
  type ReaderContextualMention,
  type ReaderEntityPage,
  type ReaderObservation,
  type ReaderRelationship,
  type ReaderStructuredConnection,
  type ReaderStructuredDetail,
} from "@lotm/db";
import {
  cachedFactTokens,
  FactDuplicateIndex,
  normalizedFactWording,
  substantiallyDuplicatesFact,
  type FactTokens,
} from "@lotm/editorial";

/**
 * `READER_CONNECTION_RECORD` (default on). A page with no own observation or
 * structured detail is known only through claims that other topics own; the
 * reviewed typed connections among them (relationships and structured details
 * with this page as an endpoint) are its record. With the flag on, such a
 * page's chapter record lists those claims in their stored, cited wording,
 * and no lead is written by code: the lead is the summary, else an own fact,
 * else the most relevant typed connection, else none. Code selects and
 * orders; it writes no sentence. The former fallback lead was a code-written
 * sentence naming the subject of the first Context row, a name-string match,
 * so a page called "Lord" read "known through its connection to Lord Ye".
 * Context rows keep their own section. `0` restores the former lead and the
 * empty record.
 */
export function connectionRecordEnabled(
  env: Record<string, string | undefined> = process.env,
) {
  return env.READER_CONNECTION_RECORD !== "0";
}

/**
 * `READER_FACT_DEDUPE_MECHANICAL` (default on). The article collapses one
 * fact into another only where their sameness is a recorded fact: equal
 * normalized wording, or evidence spans that overlap in one source block
 * together with the wording rule. The former filter applied the
 * wording rule (72% of the shorter fact's words shared) to any two facts on
 * the page, so a sentence in another paragraph or chapter that shared common
 * words hid a different fact. Whether two sentences about different evidence
 * state one fact is a language judgment, and code does not make it. `0`
 * restores the former filter.
 */
export function mechanicalFactDedupeEnabled(
  env: Record<string, string | undefined> = process.env,
) {
  return env.READER_FACT_DEDUPE_MECHANICAL !== "0";
}

export interface ReaderArticleOptions {
  /** Defaults to `connectionRecordEnabled()`. */
  connectionRecord?: boolean;
  /** Defaults to `mechanicalFactDedupeEnabled()`. */
  mechanicalFactDedupe?: boolean;
}

type EvidencedText = Pick<
  ReaderObservation,
  "text" | "evidenceBlockId" | "evidenceStart" | "evidenceEnd"
>;

function evidenceOverlaps(left: EvidencedText, right: EvidencedText) {
  return (
    left.evidenceBlockId !== undefined &&
    left.evidenceBlockId === right.evidenceBlockId &&
    left.evidenceStart !== undefined &&
    left.evidenceEnd !== undefined &&
    right.evidenceStart !== undefined &&
    right.evidenceEnd !== undefined &&
    left.evidenceStart < right.evidenceEnd &&
    right.evidenceStart < left.evidenceEnd
  );
}

/** Whether `right` restates `left` under the mechanical rule. */
function restatesFact(
  left: EvidencedText,
  right: EvidencedText,
  tokens: FactTokens,
) {
  const wording = normalizedFactWording(left.text);
  return (
    (wording !== "" && wording === normalizedFactWording(right.text)) ||
    (evidenceOverlaps(left, right) &&
      substantiallyDuplicatesFact(left.text, right.text, tokens))
  );
}

/** A fact's evidence span, by claim id. */
type EvidenceById = ReadonlyMap<string, EvidencedText>;

export interface ArticleFact {
  id: string;
  text: string;
  quote: string | null;
  chapter: number;
  importance: ReaderObservation["importance"];
  status: ReaderObservation["status"];
}

export interface ArticleSection {
  title: string;
  facts: ArticleFact[];
}

export interface ReaderArticle {
  lead: string | null;
  sections: ArticleSection[];
  chapterRecord: Array<{
    chapter: number;
    facts: ArticleFact[];
  }>;
}

export interface ReaderChapterTimeline {
  chapter: number;
  items: Array<{ text: string; claimIds: string[] }>;
}

function sectionFor(
  entityKind: string | undefined,
  fact: ReaderObservation | ReaderStructuredDetail,
): string | null {
  const text = fact.text.toLocaleLowerCase();
  const detailKind = "kind" in fact ? fact.kind : "";

  if (entityKind === "currency") {
    if (/portrait|front|back|color|shimmer|appearance/.test(text))
      return "Appearance";
    if (/denomination|halfpence|quarter-pence|five pence/.test(text))
      return "Denominations";
    if (/purchasing power|worth|value|cost/.test(text)) return "Value";
    if (/mint|circulat|ascend|issued/.test(text))
      return "Circulation";
  }
  if (entityKind === "ritual") {
    if (detailKind === "ritual_prerequisite") return "Requirements";
    if (detailKind === "ritual_step") return "Procedure";
    if (
      ["ritual_risk", "ritual_result"].includes(detailKind) ||
      /risk|result|effect|cause/.test(text)
    )
      return "Effects and risks";
  }
  if (entityKind === "recipe") {
    if (detailKind.startsWith("recipe_ingredient")) return "Ingredients";
    if (
      detailKind === "recipe_quantity" ||
      detailKind === "recipe_substitution"
    )
      return "Measurements and substitutions";
    if (detailKind === "recipe_instruction") return "Preparation";
  }
  if (entityKind === "ability") {
    if (detailKind === "ability_effect") return "Effects";
    if (detailKind === "ability_cost") return "Costs";
    if (detailKind === "ability_limit") return "Limitations";
    if (detailKind === "ability_countermeasure") return "Countermeasures";
  }
  if (entityKind === "person" || entityKind === "identity") {
    if (
      /\bappearance\b|\b(?:black|brown|blue|green|gray|grey|blond|blonde|red|white|dark|light)\s+(?:eyes|hair)\b|\b(?:eyes|hair)\b.{0,30}\b(?:black|brown|blue|green|gray|grey|blond|blonde|red|white|dark|light)\b|\b(?:thin|slender|stocky|broad|tall|short|average)\s+(?:build|features?|figure|man|woman)\b|\bwear(?:s|ing)?\b/.test(
        text,
      )
    )
      return "Appearance";
    if (
      /works?|graduate|family|brother|sister|born|origin|citizen|lives?|mother|father|education|university|school/.test(
        text,
      )
    )
      return "Background";
    if (fact.importance === "critical") return "Current circumstances";
    // Episodic observations remain in the chapter chronology. They are not a
    // substitute for a current encyclopedia section.
    return null;
  }
  if (entityKind === "place") return "Description";
  if (entityKind === "document") return "Description";
  if (entityKind === "item" || entityKind === "artifact") {
    if (detailKind === "use" || /used|use|function|purpose/.test(text))
      return "Use";
    return "Description";
  }
  if (
    ["classification", "definition", "title", "domain", "symbol"].includes(
      detailKind,
    )
  )
    return "Overview";
  return "Overview";
}

function sectionLimit(title: string) {
  if (title === "Current circumstances") return 2;
  if (title === "Appearance") return 4;
  if (
    [
      "Requirements",
      "Procedure",
      "Effects and risks",
      "Ingredients",
      "Measurements and substitutions",
      "Preparation",
    ].includes(title)
  ) {
    return 8;
  }
  return 6;
}

function curateSectionFacts(
  title: string,
  facts: ArticleFact[],
  tokens: FactTokens,
  evidence: EvidenceById | null,
) {
  const importance = { critical: 3, notable: 2, context: 1 } as const;
  const curated: ArticleFact[] = [];
  for (const fact of [...facts].sort(
    (left, right) =>
      (importance[right.importance] ?? 0) -
        (importance[left.importance] ?? 0) ||
      right.chapter - left.chapter,
  )) {
    if (
      curated.some((existing) =>
        evidence
          ? restatesFact(
              evidence.get(existing.id) ?? existing,
              evidence.get(fact.id) ?? fact,
              tokens,
            )
          : substantiallyDuplicatesFact(existing.text, fact.text, tokens),
      )
    ) {
      continue;
    }
    curated.push(fact);
    if (curated.length >= sectionLimit(title)) break;
  }
  return curated;
}

function contextualLead(mention: ReaderContextualMention) {
  const name = mention.sourceTopic.name;
  if (
    mention.sourceTopic.kind === "ritual" &&
    mention.kind === "ritual_step"
  ) {
    const ordinal = mention.text.match(
      /\b(first|second|third|fourth|fifth|sixth)\b/i,
    )?.[1];
    return ordinal
      ? `This name is used in the ${ordinal.toLocaleLowerCase()} step of ${name}.`
      : `This name is used as an invocation during ${name}.`;
  }
  return `This topic is known through its connection to ${name}.`;
}

/**
 * The page's typed connections in story order: every relationship except an
 * identity edge (the article's Connections omit those too) and every
 * structured detail with a related endpoint, from either side.
 */
function typedConnectionClaims(
  entity: ReaderEntityPage,
): Array<ReaderRelationship | ReaderStructuredConnection> {
  return [
    ...entity.relationships.filter(
      (relationship) => !isIdentityPredicate(relationship.predicate),
    ),
    ...entity.structuredConnections,
  ].sort(
    (left, right) =>
      left.chapter - right.chapter ||
      left.sequence - right.sequence ||
      left.id.localeCompare(right.id),
  );
}

/** The most relevant typed connection, earliest first among equals. */
function connectionLead(entity: ReaderEntityPage) {
  let lead: ReaderRelationship | ReaderStructuredConnection | null = null;
  for (const claim of typedConnectionClaims(entity)) {
    if (!lead || claim.relevance > lead.relevance) lead = claim;
  }
  return lead?.text ?? null;
}

function chooseLead(
  entity: ReaderEntityPage,
  facts: ArticleFact[],
  connectionRecord: boolean,
) {
  if (entity.summary) return entity.summary;
  if (connectionRecord) {
    return ownFactLead(entity, facts) ?? connectionLead(entity);
  }
  if (entity.contextualMentions[0]) {
    return contextualLead(entity.contextualMentions[0]);
  }
  return ownFactLead(entity, facts);
}

function ownFactLead(entity: ReaderEntityPage, facts: ArticleFact[]) {
  const direct = [
    ...entity.structuredDetails.filter((fact) => fact.kind === "definition"),
    ...entity.observations,
    ...entity.structuredDetails,
  ];
  const general =
    direct.find((fact) =>
      /\b(is|are|was|were|refers to|consists of|serves as)\b/i.test(fact.text),
    ) ?? direct[0];
  return general?.text ?? facts[0]?.text ?? null;
}

export function buildReaderArticle(
  entity: ReaderEntityPage,
  options: ReaderArticleOptions = {},
): ReaderArticle {
  const connectionRecord =
    options.connectionRecord ?? connectionRecordEnabled();
  const rawFacts = [
    ...entity.observations,
    ...entity.structuredDetails,
  ].sort(
    (left, right) =>
      left.chapter - right.chapter || left.sequence - right.sequence,
  );
  const tokens = cachedFactTokens();
  const evidence: EvidenceById | null =
    (options.mechanicalFactDedupe ?? mechanicalFactDedupeEnabled())
      ? new Map(
          [...rawFacts, ...entity.contextualMentions].map((fact) => [
            fact.id,
            fact,
          ]),
        )
      : null;
  const unique: typeof rawFacts = [];
  if (evidence) {
    // A fact is compared with the kept facts of its own wording or its own
    // source block: no other kept fact can restate it.
    const wordings = new Set<string>();
    const keptInBlock = new Map<string, typeof rawFacts>();
    for (const fact of rawFacts) {
      const wording = normalizedFactWording(fact.text);
      const block = fact.evidenceBlockId;
      const neighbours = block === undefined ? undefined : keptInBlock.get(block);
      if (
        (wording !== "" && wordings.has(wording)) ||
        neighbours?.some((existing) => restatesFact(existing, fact, tokens))
      ) {
        continue;
      }
      wordings.add(wording);
      if (neighbours) neighbours.push(fact);
      else if (block !== undefined) keptInBlock.set(block, [fact]);
      unique.push(fact);
    }
  } else {
    // Each fact is compared with the facts kept before it, through an index
    // that returns the same answer as comparing it with every one of them.
    const kept = new FactDuplicateIndex(
      rawFacts.map((fact) => fact.text),
      tokens,
    );
    for (const fact of rawFacts) {
      if (kept.duplicates(fact.text)) continue;
      kept.add(fact.text);
      unique.push(fact);
    }
  }
  const facts = unique.map<ArticleFact>((fact) => ({
    id: fact.id,
    text: fact.text,
    quote: fact.quote,
    chapter: fact.chapter,
    importance: fact.importance,
    status: fact.status,
  }));
  const lead = chooseLead(entity, facts, connectionRecord);
  // A lead taken from an own fact is compared as that fact. A summary is
  // prose with no evidence span, so its comparison stays the wording rule
  // under either setting (docs/follow-ups.md).
  const leadFact =
    evidence && lead !== entity.summary
      ? rawFacts.find((fact) => fact.text === lead)
      : undefined;
  const sections = new Map<string, ArticleFact[]>();
  for (const fact of unique) {
    if (
      lead &&
      (leadFact
        ? restatesFact(leadFact, fact, tokens)
        : substantiallyDuplicatesFact(lead, fact.text, tokens))
    ) {
      continue;
    }
    const title = sectionFor(entity.topic.kind, fact);
    if (!title) continue;
    const values = sections.get(title) ?? [];
    values.push({
      id: fact.id,
      text: fact.text,
      quote: fact.quote,
      chapter: fact.chapter,
      importance: fact.importance,
      status: fact.status,
    });
    sections.set(title, values);
  }
  if (entity.contextualMentions.length > 0) {
    const contextFacts = entity.contextualMentions.map<ArticleFact>(
      (mention) => ({
        id: mention.id,
        text: mention.text,
        quote: mention.quote,
        chapter: mention.chapter,
        importance: mention.importance,
        status: mention.status,
      }),
    );
    sections.set(
      "Context",
      curateSectionFacts("Context", contextFacts, tokens, evidence),
    );
  }
  const chapterRecord = new Map<number, ArticleFact[]>();
  for (const fact of facts) {
    const values = chapterRecord.get(fact.chapter) ?? [];
    values.push(fact);
    chapterRecord.set(fact.chapter, values);
  }
  return {
    lead,
    sections: [...sections]
      .map(([title, sectionFacts]) => ({
        title,
        facts: curateSectionFacts(title, sectionFacts, tokens, evidence),
      }))
      .filter((section) => section.facts.length > 0),
    chapterRecord: [...chapterRecord]
      .sort(([left], [right]) => right - left)
      .map(([chapter, chapterFacts]) => ({
        chapter,
        facts: chapterFacts,
      })),
  };
}

/**
 * The chapter record of a page with no own facts: its typed connections,
 * newest chapter first and in story order within a chapter. Claims with the
 * exact same stored text in one chapter share an item, keeping every citation.
 */
function connectionChapterRecord(
  entity: ReaderEntityPage,
): ReaderChapterTimeline[] {
  const byChapter = new Map<number, ReaderChapterTimeline["items"]>();
  for (const claim of typedConnectionClaims(entity)) {
    const items = byChapter.get(claim.chapter) ?? [];
    const same = items.find((item) => item.text === claim.text);
    if (same) same.claimIds.push(claim.id);
    else items.push({ text: claim.text, claimIds: [claim.id] });
    byChapter.set(claim.chapter, items);
  }
  return [...byChapter]
    .sort(([left], [right]) => right - left)
    .map(([chapter, items]) => ({ chapter, items }));
}

export function buildReaderChapterTimeline(
  entity: ReaderEntityPage,
  article: ReaderArticle,
  options: ReaderArticleOptions = {},
): ReaderChapterTimeline[] {
  if (entity.chapterUpdates.length > 0) {
    return entity.chapterUpdates.map((group) => ({
      chapter: group.chapter,
      items: group.items,
    }));
  }
  if (
    article.chapterRecord.length === 0 &&
    (options.connectionRecord ?? connectionRecordEnabled())
  ) {
    return connectionChapterRecord(entity);
  }
  return article.chapterRecord.map((group) => ({
    chapter: group.chapter,
    items: group.facts.map((fact) => ({
      text: fact.text,
      claimIds: [fact.id],
    })),
  }));
}
