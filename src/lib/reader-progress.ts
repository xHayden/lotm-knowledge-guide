import type { AstroCookies } from "astro";
import type { Account } from "./auth";
import { accountChapter, ensureAccountRow, setAccountChapter } from "./auth";
import { encodeReaderState, readerCookieName } from "./reader-state";
import { readerCookieOptions } from "./reader-cookie";

/**
 * Where the reader's chapter comes from — the one place that arbitrates.
 *
 * Signed out, the signed `lotm-reader-boundary` cookie is authoritative,
 * exactly as before accounts existed. Signed in, the account is: progress is
 * the thing a reader most wants to follow them between devices.
 *
 * On first sign-in the account has no chapter yet and adopts the cookie's.
 * After that THE ACCOUNT WINS, including when the cookie is further ahead.
 *
 * That last rule is deliberately not "take the higher of the two". Higher means
 * more of the book revealed, so a device-local cookie could silently advance a
 * durable account — and on a shared or borrowed browser it would advance it to
 * a stranger's position and spoil the book on every device at once. In a guide
 * whose whole premise is not spoiling anyone, the conservative side is the
 * correct default. A reader who really has read further changes it on
 * /progress, which writes through to the account.
 */
export async function resolveReaderChapter(input: {
  account: Account | null;
  cookieChapter: number;
}): Promise<number> {
  if (!input.account) return input.cookieChapter;
  const stored = await accountChapter(input.account.id);
  if (stored !== null) return stored;
  await ensureAccountRow(input.account);
  await setAccountChapter(input.account.id, input.cookieChapter);
  return input.cookieChapter;
}

/**
 * Records a deliberate progress change. The cookie is always written so the
 * device keeps working if the reader later signs out; the account is written
 * too when there is one, so the change follows them.
 */
export async function writeReaderChapter(input: {
  account: Account | null;
  chapter: number;
  cookies: AstroCookies;
  secret: string;
  production: boolean;
}) {
  input.cookies.set(
    readerCookieName,
    encodeReaderState(input.chapter, input.secret),
    readerCookieOptions(input.production),
  );
  if (input.account) {
    await ensureAccountRow(input.account);
    await setAccountChapter(input.account.id, input.chapter);
  }
}
