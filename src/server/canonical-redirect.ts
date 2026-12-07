// Redirect www and plain-HTTP requests to the canonical origin; other hosts (local, preview) pass through.
export function canonicalRedirect(requestUrl: string, siteUrl: string | undefined): Response | null {
  if (!siteUrl) return null;
  const url = new URL(requestUrl);
  const canonical = new URL(siteUrl);
  if (url.hostname !== canonical.hostname && url.hostname !== `www.${canonical.hostname}`) return null;
  if (url.hostname === canonical.hostname && url.protocol === canonical.protocol) return null;
  url.protocol = canonical.protocol;
  url.host = canonical.host;
  return Response.redirect(url.href, 308);
}
