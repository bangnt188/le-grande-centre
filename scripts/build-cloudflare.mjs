import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { getPrerenderRouteCacheKey, normalizeAppPath } from "@opennextjs/aws/utils/routeCacheKey.js";

async function emitPublicShells() {
  const { getCacheAssets } = await import(new URL("../cli/commands/populate-cache.js", import.meta.resolve("@opennextjs/cloudflare")));
  const json = (file) => JSON.parse(readFileSync(file, "utf8"));
  const buildId = readFileSync(".next/BUILD_ID", "utf8").trim();
  const prerenderManifest = json(".next/prerender-manifest.json");
  const appPaths = Object.keys(json(".next/server/app-paths-manifest.json"));
  const routing = json(".next/routes-manifest.json");
  const configuredHeaders = (pathname) => {
    const headers = {};
    for (const rule of routing.headers) {
      if (!new RegExp(rule.regex).test(`${routing.basePath}${pathname}`)) continue;
      if (rule.has?.length || rule.missing?.length) throw new Error(`Conditional public headers need native handling: ${pathname}`);
      for (const { key, value } of rule.headers) headers[key.toLowerCase()] = value;
    }
    return headers;
  };
  const publicPages = new Set(appPaths.filter((path) => path.startsWith("/(public)/") && path.endsWith("/page")));
  if (!publicPages.size) throw new Error("No public app pages found");
  const sources = new Set([...publicPages].map(normalizeAppPath));
  const assets = new Map(getCacheAssets({ outputDir: resolve(".open-next") })
    .filter((asset) => !asset.isFetch && asset.buildId === buildId)
    .map((asset) => [asset.key, asset.fullPath]));
  const prefix = `/__public-shell/${buildId}`;
  const directory = join(".open-next/assets", prefix);
  mkdirSync(directory, { recursive: true });
  const emitted = new Set();
  const emit = (body) => {
    const name = `${createHash("sha256").update(body).digest("hex")}.bin`;
    if (!emitted.has(name)) {
      writeFileSync(join(directory, name), body);
      emitted.add(name);
    }
    return `${prefix}/${name}`;
  };
  const routes = {};
  const dataRoutes = {};
  const covered = new Set();
  for (const [pathname, prerender] of Object.entries(prerenderManifest.routes)) {
    const source = prerender.srcRoute ?? pathname;
    if (!sources.has(source)) continue;
    const key = getPrerenderRouteCacheKey(pathname, { prerenderManifest, appPaths, pagesManifest: {} });
    const file = assets.get(key);
    if (!file) throw new Error(`Missing public shell cache: ${pathname}`);
    const cached = json(file);
    if (cached.type !== "app" || !publicPages.has(cached.meta?.routeCache?.owner?.sourceRoute)
      || cached.meta?.routeCache?.isFallback || cached.meta?.postponed
      || (cached.meta?.status ?? 200) !== 200 || prerender.initialRevalidateSeconds !== false
      || typeof cached.html !== "string" || !cached.html
      || typeof cached.rsc !== "string" || !cached.rsc
      || !cached.segmentData?.["/_tree"] || !prerender.dataRoute) {
      throw new Error(`Public route is not a complete static shell: ${pathname}`);
    }
    const segments = {};
    for (const segment of cached.meta.segmentPaths ?? []) {
      if (typeof cached.segmentData[segment] !== "string") {
        throw new Error(`Missing public prefetch segment: ${pathname} ${segment}`);
      }
    }
    for (const [segment, body] of Object.entries(cached.segmentData)) {
      if (typeof body !== "string" || !body) throw new Error(`Invalid public prefetch segment: ${pathname} ${segment}`);
      segments[segment] = emit(body);
    }
    const headers = configuredHeaders(pathname);
    for (const [key, value] of Object.entries(cached.meta.headers ?? {})) {
      if (key.toLowerCase() !== "x-next-cache-tags") headers[key.toLowerCase()] = value;
    }
    const route = `${routing.basePath}${pathname}`;
    routes[route] = { html: emit(cached.html), rsc: emit(cached.rsc), segments, headers };
    dataRoutes[`${routing.basePath}${prerender.dataRoute}`] = route;
    covered.add(source);
  }
  for (const source of sources) {
    if (!covered.has(source)) throw new Error(`Public app page has no emitted shell: ${source}`);
  }
  // Unknown URLs (bot scans, unlisted slot IDs) get the prerendered 404 instead of cold-starting Next SSR.
  // Dynamic public pages with dynamicParams=false are fully enumerated above, so their pattern is not "known".
  const enumerated = new Set([...sources].filter((page) => prerenderManifest.dynamicRoutes[page]?.fallback === false));
  const knownRoutes = [...routing.staticRoutes, ...routing.dynamicRoutes].filter((route) => !enumerated.has(route.page)).map((route) => route.regex);
  const notFoundFile = assets.get(getPrerenderRouteCacheKey("/_not-found", { prerenderManifest, appPaths, pagesManifest: {} }));
  const notFoundCache = notFoundFile && json(notFoundFile);
  if (typeof notFoundCache?.html !== "string" || !notFoundCache.html || typeof notFoundCache.rsc !== "string" || !notFoundCache.rsc) {
    throw new Error("Missing static not-found shell");
  }
  const notFound = { html: emit(notFoundCache.html), rsc: emit(notFoundCache.rsc), segments: {}, headers: configuredHeaders("/_not-found") };
  writeFileSync(".open-next/public-shell-manifest.mjs", `export default ${JSON.stringify({ buildId, routes, dataRoutes, notFound, knownRoutes, basePath: routing.basePath, protocol: routing.rsc, apiHeaders: configuredHeaders("/api/public/website/") })};\n`);
  console.log(`Emitted ${Object.keys(routes).length} public shells + not-found (${emitted.size} static payloads, ${knownRoutes.length} dynamic-handled routes)`);
}

// OpenNext embeds standard .env files in its Worker bundle. Runtime credentials
// belong to Wrangler secrets, never to a portable build artifact.
const hidden = mkdtempSync(join(tmpdir(), "le-grande-build-env-"));
const files = [".env", ".env.local", ".env.production", ".env.production.local", ".env.development", ".env.development.local", ".env.test", ".env.test.local"];
const moved = [];
let result;
try {
  for (const file of files) {
    const source = resolve(file);
    if (!existsSync(source)) continue;
    const destination = join(hidden, file);
    renameSync(source, destination);
    moved.push([source, destination]);
  }
  const env = { ...process.env, SEO_INDEXABLE: "true" };
  result = spawnSync("npm", ["exec", "--", "opennextjs-cloudflare", "build"], { stdio: "inherit", env });
  if (result.error) throw result.error;
  if (result.status === 0) await emitPublicShells();
} finally {
  for (const [source, destination] of moved) renameSync(destination, source);
  rmSync(hidden, { recursive: true });
}
process.exitCode = result.status ?? 1;
