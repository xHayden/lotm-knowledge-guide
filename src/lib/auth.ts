import type { AstroCookies } from "astro";
import { createServerClient } from "@supabase/ssr";
import { eq } from "drizzle-orm";
import { accounts } from "@lotm/db";
import { db } from "@/lib/database";
import runtimeDefaults from "../../config/runtime-defaults.json";

/**
 * The auth fixture: Supabase Auth, held in httpOnly cookies, resolved once per
 * request in middleware.
 *
 * Identity is Supabase's; `reader.accounts` is the guide's own row for that
 * person. Nothing here reads or writes the corpus — an account gates ownership
 * of chats and (later) corrections, and carries reading progress. It never
 * widens what a reader may see: chapter gating is the same repository filter
 * for a signed-in reader as for an anonymous one.
 *
 * Sign-in is a magic link over PKCE. The alternative implicit flow returns the
 * session in a URL fragment, which never reaches the server, so a server-
 * rendered site cannot complete it.
 */

export interface Account {
  id: string;
  email: string | null;
}

/**
 * How long a sign-in link stays valid, in minutes.
 *
 * Mirrors `auth.email.otp_expiry` in `supabase/config.toml` (3600 seconds).
 * Stated once here because the number appears in reader-facing copy on two
 * surfaces, and a promise about expiry that disagrees with the server is worse
 * than no promise at all.
 */
export const signInLinkExpiryMinutes = 60;

/**
 * Where sign-in mail lands in local development.
 *
 * Supabase's local stack runs Mailpit on `inbucket.port` from
 * `supabase/config.toml` (55324). No mail leaves the machine, so "check your
 * email" is otherwise a dead end for a developer. Linked from the sent state
 * under `import.meta.env.DEV` only — it must never render on a deployment,
 * where the address is meaningless and the hint is noise.
 */
export const localMailboxUrl = "http://127.0.0.1:55324";

const supabaseUrl = () =>
  import.meta.env.SUPABASE_URL ?? runtimeDefaults.supabaseUrl;

/**
 * The publishable (anon) key — safe to reach the browser, and the only key that
 * may touch an end-user session. The service-role key must never be used here:
 * it bypasses every policy and would turn a session bug into total access.
 */
const supabasePublishableKey = () =>
  import.meta.env.SUPABASE_PUBLISHABLE_KEY ??
  import.meta.env.PUBLIC_SUPABASE_ANON_KEY ??
  "";

export function authIsConfigured() {
  return Boolean(supabaseUrl() && supabasePublishableKey());
}

/**
 * A request-scoped Supabase client that reads and writes Astro's cookies, so a
 * refreshed session is persisted on the response that triggered the refresh.
 */
export function createAuthClient(cookies: AstroCookies, request: Request) {
  return createServerClient(supabaseUrl(), supabasePublishableKey(), {
    auth: { flowType: "pkce" },
    cookies: {
      getAll() {
        const header = request.headers.get("cookie") ?? "";
        return header
          .split(";")
          .map((pair) => pair.trim())
          .filter(Boolean)
          .map((pair) => {
            const index = pair.indexOf("=");
            return index < 0
              ? { name: pair, value: "" }
              : {
                  name: pair.slice(0, index),
                  value: decodeURIComponent(pair.slice(index + 1)),
                };
          });
      },
      setAll(list) {
        for (const cookie of list) {
          cookies.set(cookie.name, cookie.value, {
            path: "/",
            httpOnly: true,
            sameSite: "lax",
            secure: import.meta.env.PROD,
            ...cookie.options,
          });
        }
      },
    },
  });
}

/**
 * The signed-in account, or null.
 *
 * `getUser` is deliberate: it verifies the token with the auth server rather
 * than trusting the cookie's decoded claims, which is the difference between
 * an account boundary and a suggestion.
 */
export async function resolveAccount(
  cookies: AstroCookies,
  request: Request,
): Promise<Account | null> {
  if (!authIsConfigured()) return null;
  try {
    const client = createAuthClient(cookies, request);
    const { data, error } = await client.auth.getUser();
    if (error || !data.user) return null;
    return { id: data.user.id, email: data.user.email ?? null };
  } catch {
    // A auth outage must degrade to "signed out", never to a 500 on every page.
    return null;
  }
}

/** Ensures the guide's own row exists for this account. Idempotent. */
export async function ensureAccountRow(account: Account) {
  await db
    .insert(accounts)
    .values({ accountId: account.id, email: account.email })
    .onConflictDoUpdate({
      target: accounts.accountId,
      set: { email: account.email, updatedAt: new Date() },
    });
}

export async function accountChapter(accountId: string) {
  const [row] = await db
    .select({ chapter: accounts.chapter })
    .from(accounts)
    .where(eq(accounts.accountId, accountId))
    .limit(1);
  return row?.chapter ?? null;
}

export async function setAccountChapter(accountId: string, chapter: number) {
  await db
    .insert(accounts)
    .values({ accountId, chapter })
    .onConflictDoUpdate({
      target: accounts.accountId,
      set: { chapter, updatedAt: new Date() },
    });
}
