import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Where a sign-in should land, carried across the magic-link round trip.
 *
 * The destination cannot travel through the email: Supabase's redirect
 * allow-list is exact-match, and a callback URL with a query string risks the
 * silent rewrite to site_url that loses the code entirely. So it waits here,
 * server-side, in a short-lived signed cookie set when the link is requested
 * and consumed by the callback.
 *
 * sameSite is LAX, deliberately: clicking a magic link in an email client is a
 * cross-site-initiated top-level navigation, and a Strict cookie is simply not
 * sent on any hop of that chain — including the same-origin stray-code
 * recovery redirect, which inherits the cross-site initiator. Lax covers all
 * of them; the HMAC covers integrity.
 */

export const authNextCookieName = "lotm-auth-next";

export function authNextCookieOptions(production: boolean) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: production,
    path: "/",
    maxAge: 15 * 60,
  };
}

function signature(payload: string, secret: string) {
  return createHmac("sha256", secret)
    .update(`v1:${payload}`)
    .digest("base64url");
}

/** Only a same-site path may ever be a destination. */
function safePath(value: string | null | undefined): string | null {
  if (!value) return null;
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  if (value.length > 512) return null;
  // Landing back on the sign-in flow would loop.
  if (value === "/sign-in" || value.startsWith("/sign-in?")) return null;
  if (value.startsWith("/auth/")) return null;
  return value;
}

export function encodeAuthNext(path: string, secret: string): string | null {
  const safe = safePath(path);
  if (!safe) return null;
  const encoded = Buffer.from(safe, "utf8").toString("base64url");
  return `v1.${encoded}.${signature(encoded, secret)}`;
}

export function decodeAuthNext(
  value: string | undefined,
  secret: string,
): string | null {
  if (!value) return null;
  const [version, encoded, suppliedSignature, extra] = value.split(".");
  if (version !== "v1" || !encoded || !suppliedSignature || extra !== undefined) {
    return null;
  }
  const expected = signature(encoded, secret);
  const suppliedBytes = Buffer.from(suppliedSignature);
  const expectedBytes = Buffer.from(expected);
  if (
    suppliedBytes.length !== expectedBytes.length ||
    !timingSafeEqual(suppliedBytes, expectedBytes)
  ) {
    return null;
  }
  try {
    // Re-guarded after decode: the signature proves WE wrote it, the guard
    // proves what we wrote is still a same-site path.
    return safePath(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}
