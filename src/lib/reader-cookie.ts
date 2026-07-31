export function readerCookieOptions(production: boolean) {
  return {
    httpOnly: true,
    sameSite: "strict" as const,
    secure: production,
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  };
}
