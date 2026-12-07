import type { CloudflareContext } from "@opennextjs/cloudflare/cloudflare-context";
import r2IncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache";
import { parsePublicWebsite } from "../shared/public/parse-website";
import { PUBLIC_WEBSITE_CACHE_TAG, readPublicWebsiteData } from "./public-data";

const CACHE_SECONDS = 60;
const READ_AT_HEADER = "x-public-projection-read-at";
const RESPONSE_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };

/** Run inside OpenNext's runWithCloudflareRequestContext, with OPEN_NEXT_BUILD_ID set. */
export async function handlePublicWebsiteRequest(
  request: Request,
  env: CloudflareContext["env"] & { DATABASE_URL?: string },
): Promise<Response | undefined> {
  const path = new URL(request.url).pathname;
  if ((path !== "/api/public/website/" && path !== "/api/public/website") ||
      (request.method !== "GET" && request.method !== "HEAD")) return undefined;

  try {
    const buildId = process.env.OPEN_NEXT_BUILD_ID;
    const db = env.NEXT_TAG_CACHE_D1;
    if (!buildId || !db || !env.DATABASE_URL) throw new Error("Public cache configuration is missing");
    const database = new URL(env.DATABASE_URL);
    const key = `native-public-website-v1:${database.host}${database.pathname}`;
    // OpenNext 1.20 D1NextModeTagCache.getCacheKey uses this exact build/tag key.
    // Read the shared table directly: its getConfig needs Next globals, and its
    // read helpers swallow D1 failures, which cannot prove hard-expiration safety.
    const tagKey = `${buildId}/${PUBLIC_WEBSITE_CACHE_TAG}`.replaceAll("//", "/");
    const [cached, tag] = await Promise.all([
      r2IncrementalCache.get(key, "fetch"),
      db.prepare("SELECT revalidatedAt, expire FROM revalidations WHERE tag = ?")
        .bind(tagKey).first<{ revalidatedAt: number; expire: number | null }>(),
    ]);
    const now = Date.now();
    const readAt = Number(cached?.value?.data.headers[READ_AT_HEADER]);
    const expiredByTag = tag && (tag.expire === null
      ? tag.revalidatedAt >= readAt
      : tag.expire <= now && Math.max(tag.expire, tag.revalidatedAt) >= readAt);
    let body: string;
    if (cached?.value?.kind === "FETCH" && Number.isFinite(readAt) && readAt > 0 &&
        readAt <= now && now - readAt < CACHE_SECONDS * 1000 && !expiredByTag) {
      body = JSON.stringify(parsePublicWebsite(JSON.parse(cached.value.data.body)));
    } else {
      // Timestamp the read, not the R2 upload: a writer that commits during this
      // read must invalidate this entry even if its upload completes afterward.
      const startedAt = Date.now();
      body = JSON.stringify(parsePublicWebsite(await readPublicWebsiteData(env.DATABASE_URL)));
      await r2IncrementalCache.set(key, {
        kind: "FETCH",
        data: { body, headers: { [READ_AT_HEADER]: String(startedAt) }, url: "/api/public/website/", status: 200 },
        tags: [PUBLIC_WEBSITE_CACHE_TAG],
        revalidate: CACHE_SECONDS,
      }, "fetch");
    }
    return new Response(request.method === "HEAD" ? null : body, { headers: RESPONSE_HEADERS });
  } catch {
    return new Response(request.method === "HEAD" ? null : JSON.stringify({ error: "Không thể tải thông tin website." }), {
      status: 503,
      headers: RESPONSE_HEADERS,
    });
  }
}
