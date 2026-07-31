import type { APIRoute } from "astro";
import { getReaderImageAsset } from "@lotm/db";
import { createClient } from "@supabase/supabase-js";
import { db, readerScope } from "@/lib/database";

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const GET: APIRoute = async ({ params, locals }) => {
  const annotationId = params.id ?? "";
  if (!uuid.test(annotationId)) {
    return new Response("Image unavailable.", { status: 404 });
  }
  const scope = await readerScope(locals.reader.chapter);
  const asset = await getReaderImageAsset(
    db,
    scope,
    annotationId,
  );
  if (!asset?.storageObjectPath) {
    return new Response("Image unavailable.", { status: 404 });
  }
  const storage = createClient(
    import.meta.env.SUPABASE_URL,
    import.meta.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  ).storage;
  const { data, error } = await storage
    .from("book-assets")
    .download(asset.storageObjectPath);
  if (error || !data) {
    return new Response("Image unavailable.", { status: 404 });
  }
  return new Response(await data.arrayBuffer(), {
    headers: {
      "Content-Type": asset.mediaType,
      "Content-Disposition": "inline",
      "Cache-Control": "private, no-store, max-age=0",
    },
  });
};

