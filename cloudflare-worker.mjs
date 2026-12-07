import worker from "./.open-next/worker.js";
import { dispatchScheduledNotifications } from "./src/server/notification-schedule.ts";
import process from "node:process";
import { runWithCloudflareRequestContext } from "./.open-next/cloudflare/init.js";
import manifest from "./.open-next/public-shell-manifest.mjs";
import { servePublicShell } from "./public-shell.mjs";
import { handlePublicWebsiteRequest } from "./src/server/public-worker.ts";
import { canonicalRedirect } from "./src/server/canonical-redirect.ts";

// Native public requests do not import the Next handler that normally sets this.
process.env.OPEN_NEXT_BUILD_ID = manifest.buildId;
const publicApiHeaders = Object.entries(manifest.apiHeaders);

// Preserve all installed OpenNext durable-object exports as the adapter evolves.
export * from "./.open-next/worker.js";

export default {
  ...worker,
  async fetch(request, env, ctx) {
    const redirect = canonicalRedirect(request.url, env.NEXT_PUBLIC_SITE_URL);
    if (redirect) return redirect;
    const pathname = new URL(request.url).pathname;
    if (/^\/api\/public\/website\/?$/.test(pathname) && (request.method === "GET" || request.method === "HEAD")) {
      const response = await runWithCloudflareRequestContext(request, env, ctx, () => handlePublicWebsiteRequest(request, env));
      if (response) {
        for (const [name, value] of publicApiHeaders) response.headers.set(name, value);
        return response;
      }
    }
    const shell = await servePublicShell(request, env.ASSETS);
    if (shell) return shell;
    const response = await worker.fetch(request, env, ctx);
    if (request.method === "POST" && /^\/api\/contact\/?$/.test(pathname) && response.status === 201) {
      // Event wake is immediate; the D1 scheduler recovers interrupted source work.
      ctx.waitUntil(dispatchScheduledNotifications(env));
    }
    return response;
  },
};
