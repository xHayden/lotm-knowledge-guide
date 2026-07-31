import {
  createHmac,
  timingSafeEqual,
} from "node:crypto";

export const readerCookieName = "lotm-reader-boundary";

export interface ReaderState {
  chapter: number;
  isFirstVisit: boolean;
}

function signature(chapter: number, secret: string) {
  return createHmac("sha256", secret)
    .update(`v1:${chapter}`)
    .digest("base64url");
}

export function encodeReaderState(chapter: number, secret: string) {
  const safeChapter = Math.max(1, Math.trunc(chapter));
  return `v1.${safeChapter}.${signature(safeChapter, secret)}`;
}

export function decodeReaderState(
  value: string | undefined,
  secret: string,
): ReaderState {
  if (!value) return { chapter: 1, isFirstVisit: true };
  const [version, rawChapter, suppliedSignature, extra] = value.split(".");
  const chapter = Number.parseInt(rawChapter ?? "", 10);
  if (
    version !== "v1" ||
    extra !== undefined ||
    !Number.isSafeInteger(chapter) ||
    chapter < 1 ||
    chapter > 100_000 ||
    !suppliedSignature
  ) {
    return { chapter: 1, isFirstVisit: true };
  }
  const expected = signature(chapter, secret);
  const suppliedBytes = Buffer.from(suppliedSignature);
  const expectedBytes = Buffer.from(expected);
  if (
    suppliedBytes.length !== expectedBytes.length ||
    !timingSafeEqual(suppliedBytes, expectedBytes)
  ) {
    return { chapter: 1, isFirstVisit: true };
  }
  return { chapter, isFirstVisit: false };
}

