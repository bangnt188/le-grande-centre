import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { once } from "node:events";
import { readFile, writeFile, mkdir, symlink, cp } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { createServer as createNetServer } from "node:net";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { verifyOwnedLocalDatabase } from "./local-database-guard.mjs";

// This runner is deliberately separate from dev/start: those load production credentials.
await verifyOwnedLocalDatabase();
const root = process.env.LOCAL_DATABASE_TEST_ROOT;
const contextPath = join(root, "admin-smoke-context.json");
const certPath = join(root, "localhost.crt");
const keyPath = join(root, "localhost.key");
const appDir = join(root, "app");

if (process.argv.includes("--serve")) {
  const context = JSON.parse(await readFile(contextPath, "utf8"));
  const base = new URL(context.baseUrl);
  assert.equal(base.hostname, "localhost");
  const images = new Map([["admin-smoke/logo.png", { bytes: await readFile(join(root, "logo.png")), mime: "image/png" }]]);
  images.set("client-reference/legacy/icon.png", images.get("admin-smoke/logo.png"));
  const documents = new Map();
  const privateBucket = {
    async list() { return { objects: [...documents].map(([key, value]) => ({ key, size: value.bytes.length })), truncated: false }; },
    async put(key, bytes, options) { documents.set(key, { bytes: new Uint8Array(bytes), mime: options.httpMetadata.contentType }); },
    async delete(key) { documents.delete(key); },
    async get(key, options) {
      const object = documents.get(key);
      if (!object) return null;
      const bytes = options?.range ? object.bytes.slice(options.range.offset, options.range.offset + options.range.length) : object.bytes;
      return { body: new Response(bytes).body, size: bytes.length };
    },
  };
  globalThis[Symbol.for("__cloudflare-context__")] = {
    env: { PUBLIC_ASSETS: { async list() { return { objects: [], truncated: false }; } }, PRIVATE_DOCUMENTS: privateBucket },
    ctx: { waitUntil() {} },
  };
  let emailSettings = { revision: "owned-email-1", from: "notification@example.test", replyTo: null, senderVerifiedAt: null, providerConfigured: false, dailyLimit: 100, recipients: [] };
  const storage = createHttpServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://localhost");
      if (url.pathname.startsWith("/v1/email-settings")) {
        if (request.headers.authorization !== `Bearer ${process.env.NOTIFICATIONS_API_KEY}`) { response.writeHead(401).end(); return; }
        if (request.method !== "GET") {
          const chunks = []; for await (const chunk of request) chunks.push(chunk);
          const body = JSON.parse(Buffer.concat(chunks).toString());
          if (body.expectedRevision !== emailSettings.revision) { response.writeHead(409, { "content-type": "application/json" }).end(JSON.stringify({ error: "CONFLICT" })); return; }
          emailSettings = { ...emailSettings, revision: `owned-email-${Number(emailSettings.revision.split("-").at(-1)) + 1}`, ...(body.recipients ? { recipients: body.recipients.map(email => ({ email, verifiedAt: null })) } : {}) };
        }
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(emailSettings)); return;
      }
      if (request.headers["x-secret"] !== process.env.MEDIA_ORIGIN_SECRET) { response.writeHead(401).end(); return; }
      const key = url.searchParams.get("key");
      if (!key) { response.writeHead(400).end(); return; }
      if (request.method === "PUT") {
        const chunks = []; for await (const chunk of request) chunks.push(chunk);
        images.set(key, { bytes: Buffer.concat(chunks), mime: request.headers["content-type"] });
        response.writeHead(201).end(); return;
      }
      if (request.method === "DELETE") { images.delete(key); response.writeHead(204).end(); return; }
      const object = images.get(key);
      if (!object) { response.writeHead(404).end(); return; }
      const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? "");
      const bytes = range ? object.bytes.subarray(Number(range[1]), Number(range[2]) + 1) : object.bytes;
      response.writeHead(range ? 206 : 200, { "content-type": object.mime, "content-length": bytes.length }).end(bytes);
    } catch { response.writeHead(500).end(); }
  });
  storage.listen(0, "127.0.0.1"); await once(storage, "listening");
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (["owned-admin-media.invalid", "owned-admin-email.invalid"].includes(url.hostname)) {
      return nativeFetch(`http://127.0.0.1:${storage.address().port}${url.pathname}${url.search}`, init);
    }
    if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) throw new Error("Owned admin smoke refuses external server fetch");
    return nativeFetch(input, init);
  };
  const { default: next } = await import("next");
  const app = next({ dev: true, webpack: true, turbopack: false, dir: appDir, hostname: "localhost", port: Number(base.port) });
  await app.prepare();
  const handle = app.getRequestHandler();
  const server = createHttpsServer({ key: await readFile(keyPath), cert: await readFile(certPath) }, (request, response) => {
    const url = new URL(request.url, base);
    if (url.pathname.startsWith("/media/")) {
      const object = images.get(decodeURIComponent(url.pathname.slice(7)));
      if (!object) { response.writeHead(404).end(); return; }
      response.writeHead(200, { "content-type": object.mime, "content-length": object.bytes.length, "cache-control": "no-store" }).end(object.bytes); return;
    }
    return handle(request, response);
  });
  server.listen(Number(base.port), "127.0.0.1"); await once(server, "listening");
  console.log("Owned admin HTTPS runtime ready.");
  process.send?.({ ready: true });
  const stop = async () => { server.closeAllConnections(); server.close(); storage.closeAllConnections(); storage.close(); await app.close(); process.exit(0); };
  process.once("SIGTERM", stop); process.once("SIGINT", stop);
} else {
  const socket = createNetServer(); socket.listen(0, "127.0.0.1"); await once(socket, "listening");
  const port = socket.address().port; await new Promise(resolve => socket.close(resolve));
  const baseUrl = `https://localhost:${port}/`;
  await promisify(execFile)("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", keyPath, "-out", certPath, "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1"]);
  Object.assign(process.env, {
    NEON_AUTH_COOKIE_SECRET: "owned-admin-session-" + crypto.randomUUID(),
    NEON_AUTH_BASE_URL: "https://owned-admin-auth.invalid/",
    NEON_MEDIA_FUNCTION_URL: "https://owned-admin-media.invalid/",
    MEDIA_ORIGIN_SECRET: "owned-admin-media-" + crypto.randomUUID(),
    AWS_ENDPOINT_URL_S3: baseUrl, R2_PRIVATE_BUCKET: "owned-admin-documents",
    NOTIFICATIONS_URL: "https://owned-admin-email.invalid/v1/notifications",
    NOTIFICATIONS_API_KEY: "owned-admin-email-" + crypto.randomUUID(),
    NEXT_PUBLIC_SITE_URL: baseUrl, NEXT_PUBLIC_NEON_MEDIA_BASE_URL: `${baseUrl}media`, SEO_INDEXABLE: "false",
  });
  const { getDatabase, withTransaction, resolveAdminIdentity } = await import("../src/server/database.ts");
  const { mintAdminSession, sessionDTO, ADMIN_COOKIE } = await import("../src/server/admin-session.ts");
  const { PhotonImage } = await import("@cf-wasm/photon");
  const clock = getDatabase();
  try {
    const { rows: [config] } = await clock.query(`SELECT format('ALTER DATABASE %I SET TimeZone TO %L', current_database(),
      CASE WHEN (now() AT TIME ZONE 'Etc/GMT+12')::date <> (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
      THEN 'Etc/GMT+12' ELSE 'Pacific/Kiritimati' END) AS skew`);
    await clock.query(config.skew);
  } finally { await clock.end(); }
  const probe = getDatabase();
  try {
    const { rows: [dates] } = await probe.query("SELECT CURRENT_DATE::text AS server_day,(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS business_day");
    assert.notEqual(dates.server_day, dates.business_day);
    console.log("Owned HTTP runtime exercises a database default across the Vietnam date boundary.");
  } finally { await probe.end(); }
  const image = new PhotonImage(new Uint8Array([24, 92, 64, 255]), 1, 1);
  const logo = image.get_bytes(); image.free();
  await writeFile(join(root, "logo.png"), logo, { mode: 0o600 });
  const propertyId = await withTransaction("owned-admin-smoke:setup", async client => {
    const property = (await client.query("SELECT id FROM leasing.properties WHERE code='le-grande-centre'")).rows[0];
    assert.ok(property);
    await client.query("UPDATE leasing.document_versions SET object_key='admin-smoke/logo.png',public_url=$2,byte_size=$3,sha256=$4 WHERE id=(SELECT logo_media_id FROM leasing.website_settings WHERE property_id=$1)", [property.id, `${baseUrl}media/admin-smoke/logo.png`, logo.length, Buffer.from(await crypto.subtle.digest("SHA-256", logo)).toString("hex")]);
    await client.query("UPDATE leasing.media_storage SET used_bytes=$2 WHERE property_id=$1", [property.id, logo.length]);
    for (const role of ["administrator", "editor"]) await client.query("INSERT INTO leasing.admin_allowlist(property_id,email,role_code) VALUES($1,$2,$3)", [property.id, `owned-smoke-${role}@example.test`, role]);
    return property.id;
  });
  const actors = {};
  for (const role of ["administrator", "editor"]) {
    const provider = { issuer: process.env.NEON_AUTH_BASE_URL, subject: crypto.randomUUID(), expiresAt: Date.now() + 3_600_000 };
    const identity = await resolveAdminIdentity({ ...provider, email: `owned-smoke-${role}@example.test`, emailVerified: true });
    assert.equal(identity?.propertyId, propertyId);
    const minted = await mintAdminSession(identity, provider);
    actors[role] = { ...sessionDTO(minted.identity), cookie: `${ADMIN_COOKIE}=${minted.token}` };
  }
  await writeFile(contextPath, JSON.stringify({ baseUrl, actors }), { mode: 0o600 });
  await mkdir(appDir);
  await cp(resolve("src"), join(appDir, "src"), { recursive: true });
  for (const name of ["public", "packages", "node_modules"]) await symlink(resolve(name), join(appDir, name), "dir");
  await writeFile(join(appDir, "package.json"), await readFile("package.json"));
  await writeFile(join(appDir, "tsconfig.json"), JSON.stringify({ extends: resolve("tsconfig.json"), compilerOptions: { baseUrl: appDir, paths: { "@/*": ["src/*"] } }, include: ["next-env.d.ts", "src/**/*.ts", "src/**/*.tsx", ".next/types/**/*.ts"], exclude: ["node_modules"] }));
  await writeFile(join(appDir, "next.config.mjs"), `
    import config from ${JSON.stringify(resolve("next.config.ts"))};
    export default { ...config, output: undefined, distDir: ".next", devIndicators: false,
      webpack(configuration, { isServer }) {
        configuration.resolve.alias["@"] = ${JSON.stringify(join(appDir, "src"))};
        if (isServer) configuration.resolve.alias["@neondatabase/serverless"] = ${JSON.stringify(resolve("scripts/local-database-transport.mjs"))};
        return configuration;
      }
    };
  `);
  let server;
  let browser;
  const stop = () => { browser?.kill("SIGTERM"); server?.kill("SIGTERM"); };
  process.once("SIGINT", stop); process.once("SIGTERM", stop);
  try {
    server = spawn(process.execPath, ["--import", "tsx", "scripts/test-admin-runtime.mjs", "--serve"], { env: { ...process.env, NODE_ENV: "test", NODE_EXTRA_CA_CERTS: certPath }, stdio: ["ignore", "inherit", "inherit", "ipc"] });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Owned admin runtime startup timed out")), 120_000);
      server.once("error", reject);
      server.once("exit", code => { clearTimeout(timer); reject(new Error(`Owned admin runtime exited ${code}`)); });
      server.on("message", message => { if (message.ready) { clearTimeout(timer); resolve(); } });
    });
    browser = spawn(process.execPath, ["scripts/smoke-admin-ui.mjs"], { env: { ...process.env, ADMIN_SMOKE_CONTEXT: contextPath, NODE_EXTRA_CA_CERTS: certPath }, stdio: "inherit" });
    const [code] = await once(browser, "exit");
    assert.equal(code, 0, "Admin browser acceptance failed");
  } finally {
    stop();
    if (server && server.exitCode === null) await once(server, "exit");
    // The owned cluster wrapper removes this runtime, its cache, certificates and cookies.
    process.off("SIGINT", stop); process.off("SIGTERM", stop);
  }
}
