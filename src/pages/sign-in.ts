import type { APIRoute } from "astro";

/**
 * Sign-in is a dialog, not a page. This keeps the conventional URL working —
 * bookmarks, the header link without JavaScript, and the callback's own error
 * redirects all point here — by handing off to the home page with the dialog
 * requested.
 *
 * There is deliberately no second copy of the form. One implementation cannot
 * drift from itself.
 */
export const GET: APIRoute = ({ url, redirect }) => {
  const target = new URL("/", url.origin);
  target.searchParams.set("signin", "1");
  for (const key of ["next", "state"] as const) {
    const value = url.searchParams.get(key);
    if (value) target.searchParams.set(key, value);
  }
  return redirect(target.pathname + target.search, 303);
};
