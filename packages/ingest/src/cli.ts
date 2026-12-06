import { fileURLToPath } from "node:url";
import process from "node:process";
import { auditScope, auditOperation, auditConfiguration } from "@lotm/llm/audit";
import { sealAuditChapters } from "@lotm/llm/trail-pack";
import {
  books,
  createDatabase,
  ingestionRuns,
} from "@lotm/db";
import {
  and,
  count,
  desc,
  eq,
} from "drizzle-orm";
import { getConfig } from "./config";
import { auditReaderArticles } from "./audit/articles";
import { auditFutureRouteNoninterference } from "./audit/boundary";
import { auditChapterCoverage } from "./audit/coverage";
import { auditCorpusCanaries } from "./audit/corpus-canaries";
import { auditChapterReview } from "./audit/chapter-review";
import { parseClaimViewStatuses } from "./audit/claims-view";
import { inspectCorpusDatabase } from "./audit/database-inspector";
import { auditEntityResolution } from "./audit/entity-resolution";
import { auditSemanticRetrieval } from "./audit/search-retrieval";
import { auditTopicAdmission } from "./audit/topic-admission";
import { importParsedEpub } from "./epub/importer";
import { parseEpub, parseEpubOptions } from "./epub/parser";
import {
  ingestChapterRange,
  publishImportedImages,
} from "./pipeline/ingest";
import { modelUsageLedger } from "./pipeline/model-usage";
import { backfillPublishedSnapshots } from "./pipeline/snapshots";
import {
  buildReaderEditorialBoundary,
  projectReaderSlugBoundary,
  repairPublishedReaderArticles,
} from "./pipeline/repair";
import { chapterProjectionState } from "./pipeline/publication";
import { withCompilerWriteLock } from "./compiler-lock";

async function main() {
  const command = process.argv[2] ?? "inspect";
  const config = getConfig();
  if (command === "status") {
    const { db, connection } = createDatabase(config.DATABASE_URL);
    try {
      const [book] = await db
        .select({
          id: books.id,
          parsedThroughChapter: books.parsedThroughChapter,
          publishedThroughChapter: books.publishedThroughChapter,
          readerThroughChapter: books.readerThroughChapter,
          expectedChapters: books.expectedChapters,
        })
        .from(books)
        .where(eq(books.slug, config.BOOK_SLUG))
        .limit(1);
      const [latestRun] = await db
        .select({
          chapter: ingestionRuns.chapter,
          stage: ingestionRuns.stage,
          state: ingestionRuns.state,
          candidateCount: ingestionRuns.candidateCount,
          acceptedCount: ingestionRuns.acceptedCount,
          diagnosticCode: ingestionRuns.diagnosticCode,
          startedAt: ingestionRuns.startedAt,
          finishedAt: ingestionRuns.finishedAt,
        })
        .from(ingestionRuns)
        .where(eq(ingestionRuns.bookId, book?.id ?? "00000000-0000-0000-0000-000000000000"))
        .orderBy(desc(ingestionRuns.createdAt))
        .limit(1);
      const chapterRuns =
        book && latestRun?.chapter !== null && latestRun?.chapter !== undefined
          ? await db
              .select({
                stage: ingestionRuns.stage,
                state: ingestionRuns.state,
                runs: count(ingestionRuns.id),
              })
              .from(ingestionRuns)
              .where(
                and(
                  eq(ingestionRuns.bookId, book.id),
                  eq(ingestionRuns.chapter, latestRun.chapter),
                ),
              )
              .groupBy(ingestionRuns.stage, ingestionRuns.state)
          : [];
      process.stdout.write(
        `${JSON.stringify(
          {
            parsedThroughChapter: book?.parsedThroughChapter ?? 0,
            publishedThroughChapter: book?.publishedThroughChapter ?? 0,
            readerThroughChapter: book?.readerThroughChapter ?? 0,
            targetChapter: config.INGEST_TARGET_CHAPTER,
            expectedChapters: book?.expectedChapters ?? null,
            latestRun: latestRun ?? null,
            chapterRuns,
          },
          null,
          2,
        )}\n`,
      );
      return;
    } finally {
      await connection.end();
    }
  }
  const loadParsed = async () => {
    const workspaceRoot = fileURLToPath(
      new URL("../../../", import.meta.url),
    );
    const sourcePath = fileURLToPath(
      new URL(config.BOOK_SOURCE, `file://${workspaceRoot}/`),
    );
    return parseEpub(sourcePath, parseEpubOptions(config));
  };

  // After a chapter (and its reader boundary) commits, this process seals its own
  // decision-trail records of chapters <= N into verified packs (TRAIL_PACK=0: loose only).
  // Fail-soft and observational: it never changes corpus state or a chapter's outcome.
  const sealTrail = async (chapter: number) => {
    const report = await sealAuditChapters(chapter);
    if (!report) return;
    process.stdout.write(`${JSON.stringify({
      stage: "trail_pack",
      chapter,
      packs: report.packs.length,
      objects: report.packs.reduce((sum, pack) => sum + pack.objects, 0),
      rawBytes: report.packs.reduce((sum, pack) => sum + pack.rawBytes, 0),
      storedBytes: report.packs.reduce((sum, pack) => sum + pack.storedBytes, 0),
      removedLoose: report.removedLoose,
      keptShared: report.keptShared,
      ...(report.recheckRestored ? { recheckRestored: report.recheckRestored } : {}),
      ...(report.unreadablePacks.length ? { unreadablePacks: report.unreadablePacks.length } : {}),
      milliseconds: Math.round(report.milliseconds.total),
    })}\n`);
  };

  const executeCommand = () => auditScope({ context: { command, book: config.BOOK_SLUG } }, () =>
    auditOperation("compiler_command", { command, configuration: auditConfiguration(config) }, async () => {
    switch (command) {
    case "inspect": {
      const parsed = await loadParsed();
      process.stdout.write(`${JSON.stringify(parsed.inspection, null, 2)}\n`);
      return;
    }
    case "import": {
      const parsed = await loadParsed();
      const result = await importParsedEpub(parsed, config);
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return;
    }
    case "images": {
      const result = await publishImportedImages(
        config,
        readIntegerOption("--to"),
      );
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return;
    }
    case "snapshots": {
      const entitySlug = readStringOption("--entity");
      const result = await backfillPublishedSnapshots(
        config,
        {
          fromChapter: readIntegerOption("--from"),
          throughChapter: readIntegerOption("--to"),
          refresh: process.argv.includes("--refresh"),
          entitySlugs: entitySlug ? [entitySlug] : undefined,
        },
      );
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return;
    }
    case "audit": {
      const result = await auditReaderArticles(
        config,
        readIntegerOption("--to"),
        process.argv.includes("--details"),
      );
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      if (
        process.argv.includes("--strict") &&
        result.passingArticles !== result.canonicalArticles
      ) {
        throw new Error("ARTICLE_AUDIT_FAILED");
      }
      return;
    }
    case "search-probe": {
      const result = await auditSemanticRetrieval(config, {
        chapter: readIntegerOption("--chapter"),
        queries: readRepeatedStringOptions("--query"),
        limit: readIntegerOption("--limit"),
      });
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return;
    }
    case "boundary-audit": {
      const chapter = readIntegerOption("--chapter");
      if (!chapter) throw new Error("BOUNDARY_AUDIT_CHAPTER_REQUIRED");
      const result = await auditFutureRouteNoninterference(config, {
        chapter,
        baseUrl: readStringOption("--base-url"),
        limit: readIntegerOption("--limit"),
      });
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      if (result.failures.length > 0) {
        throw new Error("BOUNDARY_AUDIT_FAILED");
      }
      return;
    }
    case "coverage-audit": {
      const result = await auditChapterCoverage(
        config,
        readIntegerOption("--to"),
      );
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      if (
        process.argv.includes("--strict") &&
        (result.totals.missingWorkItems > 0 ||
          result.totals.targetedUnresolved > 0 ||
          result.totals.typedDesignationUnresolved > 0 ||
          result.totals.chaptersAudited !== result.through)
      ) {
        throw new Error("COVERAGE_AUDIT_INCOMPLETE");
      }
      return;
    }
    case "corpus-canaries": {
      const result = await auditCorpusCanaries(
        config,
        readIntegerOption("--to"),
      );
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      if (process.argv.includes("--strict") && !result.passed) {
        throw new Error("CORPUS_CANARY_AUDIT_FAILED");
      }
      return;
    }
    case "topic-admission-audit": {
      const result = await auditTopicAdmission(
        config,
        readIntegerOption("--to"),
        process.argv.includes("--include-all"),
      );
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return;
    }
    case "resolution-audit": {
      const chapter = readIntegerOption("--chapter");
      const includeToolPayloads =
        process.argv.includes("--tools");
      if (includeToolPayloads && chapter === undefined) {
        throw new Error(
          "RESOLUTION_AUDIT_TOOLS_REQUIRE_CHAPTER",
        );
      }
      const result = await auditEntityResolution(config, {
        through: readIntegerOption("--to"),
        chapter,
        includeDetails: process.argv.includes("--details"),
        detailMode: process.argv.includes("--suspects")
          ? "suspects"
          : undefined,
        includeToolPayloads,
      });
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return;
    }
    case "database-audit": {
      const result = await inspectCorpusDatabase(config, {
        chapter: readIntegerOption("--chapter"),
        entitySlug: readStringOption("--entity"),
        includeDetails: process.argv.includes("--details"),
        claims: process.argv.includes("--claims")
          ? { statuses: parseClaimViewStatuses(readStringOption("--status")) }
          : undefined,
      });
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return;
    }
    case "chapter-review-audit": {
      const chapter = readIntegerOption("--chapter");
      if (!chapter) throw new Error("CHAPTER_REVIEW_CHAPTER_REQUIRED");
      const result = await auditChapterReview(config, {
        chapter,
        includeToolPayloads: process.argv.includes("--tools"),
      });
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return;
    }
    case "repair-articles": {
      const chapter = readIntegerOption("--chapter");
      if (!chapter) throw new Error("ARTICLE_REPAIR_CHAPTER_REQUIRED");
      const result = await repairPublishedReaderArticles(
        config,
        chapter,
      );
      process.stdout.write(
        `${JSON.stringify(result, null, 2)}\n`,
      );
      if (
        result.finalAudit.passingArticles !==
        result.finalAudit.canonicalArticles
      ) {
        throw new Error("ARTICLE_REPAIR_INCOMPLETE");
      }
      return;
    }
    case "baseline": {
      const target = readIntegerOption("--to") ?? config.INGEST_TARGET_CHAPTER;
      const harvest = await ingestChapterRange(config, {
        to: target,
      });
      const projections = await backfillPublishedSnapshots(config, {
        fromChapter: 1,
        throughChapter: target,
        activateReaderBoundary: false,
      });
      // Baseline publishes designations exactly like `complete` does; the
      // public-URL projection has to follow or every article serves hashed.
      await projectReaderSlugBoundary(config, target);
      await sealTrail(target);
      const [coverage, articles] = await Promise.all([
        auditChapterCoverage(config, target),
        auditReaderArticles(config, target, false),
      ]);
      process.stdout.write(
        `${JSON.stringify(
          {
            status: "baseline_complete",
            target,
            harvest,
            projections,
            coverage: coverage.totals,
            articles: {
              canonical: articles.canonicalArticles,
              passing: articles.passingArticles,
              failures: articles.failures.length,
            },
          },
          null,
          2,
        )}\n`,
      );
      return;
    }
    case "complete": {
      const target = readIntegerOption("--to") ?? config.INGEST_TARGET_CHAPTER;
      const { db, connection } = createDatabase(config.DATABASE_URL);
      let publishedThroughChapter = 0;
      let readerThroughChapter = 0;
      let parsedThroughChapter = 0;
      try {
        const [book] = await db
          .select({
            parsedThroughChapter: books.parsedThroughChapter,
            publishedThroughChapter: books.publishedThroughChapter,
            readerThroughChapter: books.readerThroughChapter,
          })
          .from(books)
          .where(eq(books.slug, config.BOOK_SLUG))
          .limit(1);
        if (!book) throw new Error("INGEST_BOOK_NOT_CONFIGURED");
        parsedThroughChapter = book.parsedThroughChapter;
        publishedThroughChapter = book.publishedThroughChapter;
        readerThroughChapter = book.readerThroughChapter;
      } finally {
        await connection.end();
      }
      const through = Math.min(target, parsedThroughChapter);
      let readerBlockedAtChapter: number | null = null;
      if (readerThroughChapter < publishedThroughChapter) {
        for (
          let chapter = readerThroughChapter + 1;
          chapter <= publishedThroughChapter;
          chapter += 1
        ) {
          const editorial = await buildReaderEditorialBoundary(
            config,
            chapter,
          );
          readerThroughChapter = editorial.readerThroughChapter;
          if (readerThroughChapter < chapter) {
            readerBlockedAtChapter = chapter;
            process.stdout.write(
              `${JSON.stringify({
                chapter,
                state: "private_ready_reader_blocked",
                readerThroughChapter,
              })}\n`,
            );
            break;
          }
        }
      }
      let chaptersProcessed = 0;
      for (
        let chapter = publishedThroughChapter + 1;
        chapter <= through;
        chapter += 1
      ) {
        await ingestChapterRange(config, { to: chapter });
        const editorial = await buildReaderEditorialBoundary(
          config,
          chapter,
        );
        readerThroughChapter = editorial.readerThroughChapter;
        readerBlockedAtChapter ??=
          readerThroughChapter < chapter
            ? readerThroughChapter + 1
            : null;
        chaptersProcessed += 1;
        process.stdout.write(
          `${JSON.stringify({
            chapter,
            state: chapterProjectionState(
              readerThroughChapter,
              chapter,
            ),
            readerThroughChapter,
            readerBlockedAtChapter,
          })}\n`,
        );
        await sealTrail(chapter);
      }
      process.stdout.write(
        `${JSON.stringify(
          {
            status:
              readerThroughChapter >= through
                ? "complete"
                : "private_complete_reader_blocked",
            through,
            readerThroughChapter,
            readerBlockedAtChapter,
            chaptersProcessed,
          },
          null,
          2,
        )}\n`,
      );
      return;
    }
    case "ingest": {
      const result = await ingestChapterRange(config, {
        from: readIntegerOption("--from"),
        to: readIntegerOption("--to") ?? config.INGEST_TARGET_CHAPTER,
      });
      if (result.status === "published") await sealTrail(result.to);
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return;
    }
    default:
      throw new Error("INGEST_COMMAND_UNKNOWN");
    }
  }));

  // Token accounting observes every model call this command makes, including
  // the calls of a run that later fails, because they were already paid for.
  modelUsageLedger.install();
  try {
    if (
      [
        "import",
        "images",
        "snapshots",
        "repair-articles",
        "baseline",
        "complete",
        "ingest",
      ].includes(command)
    ) {
      await withCompilerWriteLock(
        config,
        executeCommand,
        { wait: command === "images" },
      );
      return;
    }

    await executeCommand();
  } finally {
    modelUsageLedger.uninstall();
    if (modelUsageLedger.report().calls > 0) {
      modelUsageLedger.reportRun({ command });
    }
  }
}

function readIntegerOption(name: string) {
  const index = process.argv.indexOf(name);
  if (index === -1) return undefined;
  const parsed = Number.parseInt(process.argv[index + 1] ?? "", 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error("INGEST_CHAPTER_RANGE_INVALID");
  }
  return parsed;
}

function readStringOption(name: string) {
  const index = process.argv.indexOf(name);
  if (index === -1) return undefined;
  const value = process.argv[index + 1]?.trim();
  if (!value || value.startsWith("--")) {
    throw new Error("INGEST_OPTION_VALUE_INVALID");
  }
  return value;
}

function readRepeatedStringOptions(name: string) {
  const values: string[] = [];
  for (let index = 0; index < process.argv.length; index += 1) {
    if (process.argv[index] !== name) continue;
    const value = process.argv[index + 1]?.trim();
    if (!value || value.startsWith("--")) {
      throw new Error("INGEST_OPTION_VALUE_INVALID");
    }
    values.push(value);
  }
  return values.length > 0 ? values : undefined;
}

main().catch((error) => {
  const code =
    error instanceof Error && /^[A-Z0-9_:.-]+$/.test(error.message)
      ? error.message
      : "INGEST_UNEXPECTED_FAILURE";
  process.stderr.write(`${code}\n`);
  if (process.env.INGEST_DEBUG === "1" && error instanceof Error) {
    process.stderr.write(`${error.stack ?? error.message}\n`);
    if (error.cause instanceof Error) {
      process.stderr.write(
        `Caused by: ${error.cause.stack ?? error.cause.message}\n`,
      );
    }
  }
  process.exitCode = 1;
});
