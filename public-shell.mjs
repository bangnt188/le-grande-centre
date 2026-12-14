import manifest from "./.open-next/public-shell-manifest.mjs";

const knownRoutes = manifest.knownRoutes.map((source) => new RegExp(source));

/** True when no Next route can answer this path, so Next would only render its 404. */
function isUnknownPath(pathname) {
  const path = pathname.startsWith(manifest.basePath) ? pathname.slice(manifest.basePath.length) || "/" : pathname;
  return !path.startsWith("/_next/") && !knownRoutes.some((route) => route.test(path));
}

/** Serve only built public pages; undefined delegates to the existing Worker. */
export async function servePublicShell(request, assets) {
  if (!assets || (request.method !== "GET" && request.method !== "HEAD")
    || ["authorization", "next-action", "x-prerender-revalidate", "x-next-revalidated-tags"].some((name) => request.headers.has(name))
    || /(?:^|;\s*)(?:__prerender_bypass|__next_preview_data)=/.test(request.headers.get("cookie") ?? "")) return undefined;

  const url = new URL(request.url);
  const protocol = manifest.protocol;
  let pathname = url.pathname;
  let isRsc = request.headers.get(protocol.header) === "1";
  let segment = isRsc ? request.headers.get(protocol.prefetchSegmentHeader) : null;
  const segmentIndex = pathname.lastIndexOf(protocol.prefetchSegmentDirSuffix + "/");
  if (segmentIndex !== -1 && pathname.endsWith(protocol.prefetchSegmentSuffix)) {
    segment = pathname.slice(segmentIndex + protocol.prefetchSegmentDirSuffix.length, -protocol.prefetchSegmentSuffix.length);
    pathname = pathname.slice(0, segmentIndex) || "/";
    isRsc = true;
  } else if (Object.hasOwn(manifest.dataRoutes, pathname)) {
    pathname = manifest.dataRoutes[pathname];
    isRsc = true;
  }
  if (pathname !== "/" && pathname.endsWith("/")) pathname = pathname.slice(0, -1);
  let route = Object.hasOwn(manifest.routes, pathname) ? manifest.routes[pathname] : undefined;
  const notFound = !route && isUnknownPath(url.pathname);
  if (notFound) {
    route = manifest.notFound;
    segment = null;
  }
  if (!route) return undefined;
  // trailingSlash: true — one indexable URL per page; slashless HTML would otherwise be a 200 duplicate.
  if (!notFound && !isRsc && pathname === url.pathname && !url.pathname.endsWith("/")) {
    url.pathname += "/";
    return Response.redirect(url.href, 308);
  }
  const asset = isRsc
    ? (segment === null ? route.rsc : Object.hasOwn(route.segments, segment) ? route.segments[segment] : undefined)
    : route.html;
  // A missing segment is not interchangeable with full-page Flight data.
  if (!asset) return undefined;

  url.pathname = asset;
  url.search = "";
  const conditionals = new Headers();
  for (const name of ["if-none-match", "if-modified-since", "if-match", "if-unmodified-since", "accept-encoding"]) {
    const value = request.headers.get(name);
    if (value !== null && (!notFound || name === "accept-encoding")) conditionals.set(name, value);
  }
  const response = await assets.fetch(new Request(url, { method: request.method, headers: conditionals }));
  // Never leak a storage redirect, missing asset, or an ASSETS fallback as a page.
  if (![200, 304, 412].includes(response.status)
    || response.headers.get("content-type")?.includes("text/html")) {
    await response.body?.cancel();
    return undefined;
  }
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(route.headers)) headers.set(name, value);
  headers.set("content-type", isRsc ? protocol.contentTypeHeader : "text/html; charset=utf-8");
  headers.set("cache-control", notFound ? "private, no-cache, no-store, max-age=0, must-revalidate" : "public, max-age=0, must-revalidate");
  headers.set("vary", [...new Set(`${headers.get("vary") ?? ""},${protocol.varyHeader},Next-Url`.split(",").map((value) => value.trim()).filter(Boolean))].join(", "));
  if (isRsc && segment !== null) {
    headers.set("x-nextjs-prerender", "1");
    headers.set(protocol.didPostponeHeader, "2");
  }
  return new Response(request.method === "HEAD" || response.status === 304 ? null : response.body, {
    status: notFound ? 404 : response.status,
    headers,
  });
}
