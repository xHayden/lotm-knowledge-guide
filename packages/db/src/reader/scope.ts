import { z } from "zod";

export const readerChapterSchema = z.number().int().positive().brand(
  "ReaderChapter",
);

export type ReaderChapter = z.infer<typeof readerChapterSchema>;

export interface ReaderScope {
  readonly bookId: string;
  readonly bookSlug: string;
  readonly chapter: ReaderChapter;
  readonly publishedThroughChapter: number;
}

export function createReaderScope(input: {
  bookId: string;
  bookSlug: string;
  requestedChapter: number;
  publishedThroughChapter: number;
}): ReaderScope {
  const publishedBoundary = Math.max(1, input.publishedThroughChapter);
  const chapter = readerChapterSchema.parse(
    Math.max(1, Math.min(input.requestedChapter, publishedBoundary)),
  );

  return {
    bookId: input.bookId,
    bookSlug: input.bookSlug,
    chapter,
    publishedThroughChapter: input.publishedThroughChapter,
  };
}
