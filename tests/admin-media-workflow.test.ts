import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import test from "node:test";
import { PhotonImage } from "@cf-wasm/photon";
import { verifyOwnedLocalDatabase } from "../scripts/local-database-guard.mjs";
import { getDatabase, resolveAdminIdentity, withTransaction, type AdminIdentity } from "../src/server/database";
import { AdminSessionError } from "../src/server/admin-session";
import { readAdminScreen } from "../src/server/admin-screens";
import { readAdminCollectionItem } from "../src/server/admin-collections";
import { saveStaffAccount } from "../src/server/staff-accounts";
import { executeCommand } from "../src/server/workspace";
import { cleanupExpiredMedia, reviewMedia, uploadMedia, viewMedia } from "../src/server/media/repository";
import { readMediaDetail, readMediaPage } from "../src/server/media/queries";
import type { AdminCommand } from "../src/shared/admin/contracts";

const pixels = new Uint8Array([20, 100, 40, 255, 210, 50, 70, 255]);
function imageFile(name: string) {
  const image = new PhotonImage(pixels, 2, 1);
  try {
    // The stored image must contain decoded pixels, not this appended payload.
    return new File([Uint8Array.from(image.get_bytes()), "owned-trailing-payload"], name, { type: "image/png" });
  } finally { image.free(); }
}

async function ownedProvider() {
  const images = new Map<string, Buffer>();
  const documents = new Map<string, Uint8Array<ArrayBuffer>>();
  const events: { method: string; key: string }[] = [];
  const controls = { puts: 0, failPut: 0, failDelete: false, afterPut: undefined as (() => Promise<void>) | undefined };
  const secret = crypto.randomUUID();
  const server = createServer(async (request, response) => {
    try {
      if (request.headers["x-secret"] !== secret) { response.writeHead(403).end(); return; }
      const key = new URL(request.url!, "http://127.0.0.1").searchParams.get("key");
      if (!key) { response.writeHead(400).end(); return; }
      events.push({ method: request.method!, key });
      if (request.method === "PUT") {
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(Buffer.from(chunk));
        controls.puts++;
        if (controls.puts === controls.failPut) { response.writeHead(503).end(); return; }
        if (request.headers["content-type"] !== "image/png") { response.writeHead(415).end(); return; }
        images.set(key, Buffer.concat(chunks));
        await controls.afterPut?.();
        response.writeHead(201).end();
      } else if (request.method === "DELETE") {
        if (controls.failDelete) { response.writeHead(503).end(); return; }
        images.delete(key);
        response.writeHead(204).end();
      } else if (request.method === "GET") {
        const bytes = images.get(key);
        if (!bytes) { response.writeHead(404).end(); return; }
        const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? "");
        response.writeHead(range ? 206 : 200, { "content-type": "image/png" });
        response.end(range ? bytes.subarray(Number(range[1]), Number(range[2]) + 1) : bytes);
      } else response.writeHead(405).end();
    } catch { response.writeHead(500).end(); }
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const localOrigin = `http://127.0.0.1:${address.port}`;
  const remoteOrigin = "https://owned-media.invalid";
  const nativeFetch = globalThis.fetch;
  const env = { NEON_MEDIA_FUNCTION_URL: remoteOrigin, MEDIA_ORIGIN_SECRET: secret, AWS_ENDPOINT_URL_S3: remoteOrigin, R2_PRIVATE_BUCKET: "owned-private-documents" };
  const previousEnv = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  const contextSymbol = Symbol.for("__cloudflare-context__");
  const previousContext = Object.getOwnPropertyDescriptor(globalThis, contextSymbol);
  Object.assign(process.env, env);
  // Production requires HTTPS. Only this fake origin is rewritten to a real owned
  // loopback HTTP server; no provider request can fall through to the Internet.
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    assert.equal(url.origin, remoteOrigin, "Unexpected outbound request in owned media suite");
    return nativeFetch(`${localOrigin}${url.pathname}${url.search}`, init);
  };
  Object.defineProperty(globalThis, contextSymbol, { configurable: true, value: { env: {
    PUBLIC_ASSETS: { list: async () => ({ objects: [], truncated: false }) },
    PRIVATE_DOCUMENTS: {
      list: async () => ({ objects: [...documents].map(([key, bytes]) => ({ key, size: bytes.length })), truncated: false }),
      put: async (key: string, bytes: Uint8Array<ArrayBuffer>, options: { httpMetadata: { contentType: string; cacheControl: string } }) => {
        assert.deepEqual(options.httpMetadata, { contentType: "application/pdf", cacheControl: "private, no-store" });
        events.push({ method: "R2 PUT", key });
        documents.set(key, bytes.slice());
      },
      get: async (key: string, options?: { range: { offset: number; length: number } }) => {
        events.push({ method: "R2 GET", key });
        const bytes = documents.get(key);
        if (!bytes) return null;
        const range = options?.range;
        const content = range ? bytes.slice(range.offset, range.offset + range.length) : bytes.slice();
        return { body: new Response(content).body!, size: bytes.length };
      },
      delete: async (key: string) => { events.push({ method: "R2 DELETE", key }); documents.delete(key); },
    },
  } } });
  return { images, documents, events, controls, async close() {
    globalThis.fetch = nativeFetch;
    if (previousContext) Object.defineProperty(globalThis, contextSymbol, previousContext);
    else Reflect.deleteProperty(globalThis, contextSymbol);
    for (const key of Object.keys(env)) {
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
    }
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  } };
}

test("owned PostgreSQL media workflows transfer bytes and preserve durable state", { skip: process.env.RUN_LOCAL_DATABASE_TESTS !== "1" }, async t => {
  await verifyOwnedLocalDatabase();
  const provider = await ownedProvider();
  try {
    const issuer = `https://owned-media-${process.env.LOCAL_DATABASE_TEST_NONCE}.invalid`;
    const email = `media-admin-${crypto.randomUUID()}@example.test`;
    const property = await withTransaction("test:media-setup", async client => {
      const row = (await client.query(`INSERT INTO leasing.properties(code,name,owner_organization_id)
        SELECT $1,'Owned media acceptance',owner_organization_id FROM leasing.properties WHERE code='le-grande-centre' RETURNING id`, ["media-" + crypto.randomUUID()])).rows[0];
      assert.ok(row);
      await client.query("INSERT INTO leasing.admin_allowlist(property_id,email,role_code) VALUES($1,$2,'administrator')", [row.id, email]);
      await client.query("INSERT INTO leasing.website_settings(property_id,email,hotline,address,zalo_url) VALUES($1,'media@example.test','0900000000','Owned fixture','https://zalo.me/0900000000')", [row.id]);
      const floor = (await client.query("INSERT INTO leasing.floors(property_id,floor_number,name) VALUES($1,1,'Owned floor') RETURNING id", [row.id])).rows[0];
      const slot = (await client.query("INSERT INTO leasing.slots(property_id,floor_id,code,display_order) VALUES($1,$2,'MEDIA.1',1) RETURNING id", [row.id, floor.id])).rows[0];
      return { id: row.id as string, slotId: slot.id as string };
    });
    async function login(actorEmail: string) {
      const subject = crypto.randomUUID();
      const resolved = await resolveAdminIdentity({ issuer, subject, email: actorEmail, emailVerified: true });
      assert.ok(resolved);
      return { ...resolved, verifiedSession: { issuer, subject, expiresAt: Date.now() + 3_600_000 } } satisfies AdminIdentity;
    }
    const admin = await login(email);
    const editorEmail = `media-editor-${crypto.randomUUID()}@example.test`;
    await saveStaffAccount(admin, editorEmail, "editor");
    const editor = await login(editorEmail);
    assert.equal(admin.role, "administrator");
    assert.equal(editor.role, "editor");
    assert.notEqual(admin.id, editor.id);
    async function rows(sql: string, values: unknown[] = []) {
      const pool = getDatabase();
      try { return (await pool.query(sql, values)).rows; } finally { await pool.end(); }
    }
    const revision = async () => Number((await rows("SELECT workspace_revision FROM leasing.properties WHERE id=$1", [property.id]))[0].workspace_revision);
    const ledger = async () => (await rows("SELECT used_bytes::text,reserved_bytes::text,external_bytes::text FROM leasing.media_storage WHERE property_id=$1", [property.id]))[0];
    const run = async (identity: AdminIdentity, command: AdminCommand) => executeCommand(identity, { command, expectedRevision: await revision(), idempotencyKey: crypto.randomUUID() });
    const stored = async (id: string) => (await rows(`SELECT v.*,d.classification,d.media_scope,s.state,s.batch_id FROM leasing.document_versions v
      JOIN leasing.documents d ON d.id=v.document_id JOIN leasing.media_object_state s ON s.document_version_id=v.id WHERE v.id=$1`, [id]))[0];
    const batch = async (key: string) => (await rows("SELECT * FROM leasing.media_batches WHERE property_id=$1 AND request_key=$2", [property.id, key]))[0];
    const audits = async (action: string, entity: string) => rows("SELECT actor_user_id,metadata FROM leasing.audit_events WHERE property_id=$1 AND action_code=$2 AND entity_id=$3", [property.id, action, entity]);
    let adminImage = "", editorImage = "";

    await t.test("Administrator and Editor upload sanitized image bytes, attributed metadata, shared visibility and real receipt replay", async () => {
      for (const [identity, name, scope] of [[admin, "administrator.png", "Toàn dự án"], [editor, "editor.png", "Tầng 1"]] as const) {
        const file = imageFile(name), key = crypto.randomUUID(), beforeRevision = await revision();
        const beforeBytes = Number((await ledger())?.used_bytes ?? 0);
        const receipt = await uploadMedia(identity, [file], scope, beforeRevision, key);
        assert.equal(receipt.revision, beforeRevision + 1);
        assert.equal(receipt.mediaIds.length, 1);
        const id = receipt.mediaIds[0];
        if (identity === admin) adminImage = id; else editorImage = id;
        const record = await stored(id), bytes = provider.images.get(record.object_key);
        assert.ok(bytes);
        assert.equal(bytes.includes(Buffer.from("owned-trailing-payload")), false);
        const decoded = PhotonImage.new_from_byteslice(bytes);
        try {
          assert.equal(decoded.get_width(), 2); assert.equal(decoded.get_height(), 1);
          assert.deepEqual(decoded.get_raw_pixels(), pixels);
        } finally { decoded.free(); }
        assert.equal(record.uploaded_by, identity.id);
        assert.equal(record.storage_provider, "neon"); assert.equal(record.classification, "public_media");
        assert.equal(record.state, "ready"); assert.equal(record.scan_state, "clean"); assert.ok(record.sealed_at);
        assert.equal(Number(record.byte_size), bytes.length);
        assert.equal(record.sha256, createHash("sha256").update(bytes).digest("hex"));
        assert.equal(record.media_scope, scope);
        const uploadAudit = await audits("media.upload", record.batch_id);
        assert.equal(uploadAudit.length, 1); assert.equal(uploadAudit[0].actor_user_id, identity.id);
        assert.deepEqual(uploadAudit[0].metadata, { files: [id], bytes: bytes.length });
        assert.deepEqual(await ledger(), { used_bytes: String(beforeBytes + bytes.length), reserved_bytes: "0", external_bytes: "0" });
        for (const reader of [admin, editor]) {
          const detail = (await readMediaDetail(reader, id)).item;
          assert.equal(detail.name, name); assert.equal(detail.url, record.public_url);
          assert.equal(detail.scope, scope); assert.equal(detail.canDelete, true);
          assert.equal((await readMediaPage(reader, { source: "uploaded", query: name, scope, kind: "Ảnh" })).items[0]?.id, id);
          const viewed = await viewMedia(reader, id, new Request("https://app.invalid/view"));
          assert.deepEqual(Buffer.from(await viewed.arrayBuffer()), bytes);
        }
        const requests = provider.events.length;
        assert.deepEqual(await uploadMedia(identity, [file], scope, beforeRevision, key), receipt);
        assert.equal(provider.events.length, requests);
        await assert.rejects(uploadMedia(identity, [imageFile("changed.png")], scope, beforeRevision, key), { status: 409 });
        assert.equal((await audits("media.upload", record.batch_id)).length, 1);
        assert.equal(await revision(), receipt.revision);
      }
    });

    await t.test("real image links and rename move scope exactly; invalid slot upload never reserves bytes", async () => {
      await run(editor, { type: "link-media", mediaId: editorImage, scope: `slot:${property.slotId}` });
      await run(editor, { type: "rename-media", mediaId: editorImage, name: "Editor slot illustration" });
      assert.equal((await readMediaDetail(admin, editorImage)).item.name, "Editor slot illustration");
      assert.equal((await stored(editorImage)).media_scope, `slot:${property.slotId}`);
      assert.deepEqual((await readMediaPage(admin, { source: "uploaded", scope: `slot:${property.slotId}` })).items.map(item => item.id), [editorImage]);
      assert.equal((await readMediaPage(editor, { source: "uploaded", scope: "Tầng 1" })).totalItems, 0);
      const beforeLedger = await ledger(), beforeRevision = await revision(), beforeRequests = provider.events.length;
      const key = crypto.randomUUID();
      await assert.rejects(uploadMedia(editor, [imageFile("nonexistent-slot.png")], `slot:${crypto.randomUUID()}`, beforeRevision, key), { status: 400 });
      assert.equal(await batch(key), undefined);
      assert.deepEqual(await ledger(), beforeLedger); assert.equal(await revision(), beforeRevision);
      assert.equal(provider.events.length, beforeRequests);
      const foreignProperty = (await rows("SELECT id FROM leasing.properties WHERE code='le-grande-centre'"))[0].id;
      const other = { ...editor, propertyId: foreignProperty };
      await assert.rejects(readMediaDetail(other, editorImage), { status: 404 });
      await assert.rejects(viewMedia(other, editorImage, new Request("https://app.invalid/view")), { status: 404 });
      const renamed = await audits("rename-media", editorImage);
      assert.equal(renamed.length, 1); assert.equal(renamed[0].actor_user_id, editor.id);
    });

    await t.test("uploaded website/company logos protect provider bytes until unlink; Editor can delete another staff member's unused image", async () => {
      const settings = (await readAdminScreen(admin, "settings")).settings;
      const first = { ...settings, website: { ...settings.website, logoMediaId: adminImage } };
      await run(admin, { type: "update-settings", values: first });
      assert.equal((await readAdminScreen(admin, "settings")).settings.website.logoMediaId, adminImage);
      assert.equal((await readMediaDetail(editor, adminImage)).item.canDelete, false);
      const protectedLedger = await ledger(), protectedRequests = provider.events.length;
      await assert.rejects(run(editor, { type: "delete-media", mediaId: adminImage }), { status: 400 });
      await assert.rejects(run(editor, { type: "update-settings", values: first }), { status: 403 });
      assert.deepEqual(await ledger(), protectedLedger); assert.equal(provider.events.length, protectedRequests);
      const values = { name: "Owned media customer " + crypto.randomUUID(), industry: "Retail", brand: "", contact: "", email: "", phone: "", owner: "", note: "", taxId: "", address: "", logoMediaId: editorImage };
      const company = await run(editor, { type: "upsert-company", values });
      assert.equal((await readAdminCollectionItem(admin, "companies", company.entityId)).item.logoUrl, (await stored(editorImage)).public_url);
      assert.equal((await readMediaDetail(admin, editorImage)).item.canDelete, false);
      await assert.rejects(run(admin, { type: "delete-media", mediaId: editorImage }), { status: 400 });
      await assert.rejects(run(editor, { type: "link-media", mediaId: editorImage, scope: "Tầng 1" }), { status: 400 });
      await run(editor, { type: "upsert-company", companyId: company.entityId, values: { ...values, logoMediaId: "" } });
      assert.equal((await readAdminCollectionItem(admin, "companies", company.entityId)).item.logoMediaId, undefined);
      await run(admin, { type: "update-settings", values: { ...first, website: { ...first.website, logoMediaId: editorImage } } });
      const record = await stored(adminImage), before = await ledger();
      assert.equal((await readMediaDetail(editor, adminImage)).item.canDelete, true);
      await run(editor, { type: "delete-media", mediaId: adminImage });
      assert.equal(provider.images.has(record.object_key), false);
      assert.equal((await stored(adminImage)).state, "deleted");
      assert.equal(Number((await ledger()).used_bytes), Number(before.used_bytes) - Number(record.byte_size));
      await assert.rejects(readMediaDetail(admin, adminImage), { status: 404 });
      assert.equal((await readMediaPage(editor, { source: "uploaded", query: "administrator.png" })).totalItems, 0);
      const deletion = await audits("delete-media", adminImage);
      assert.equal(deletion.length, 1); assert.equal(deletion[0].actor_user_id, editor.id);
    });

    await t.test("PDF quarantine preserves original bytes, external review attribution, ranges and private deletion", async () => {
      const bytes = new TextEncoder().encode("%PDF-1.7\nowned private document\n%%EOF");
      const beforeLedger = await ledger();
      const receipt = await uploadMedia(editor, [new File([bytes], "review.pdf", { type: "application/pdf" })], "Tầng 1", await revision(), crypto.randomUUID());
      const id = receipt.mediaIds[0], record = await stored(id);
      assert.equal(record.state, "quarantine"); assert.equal(record.scan_state, "pending");
      assert.equal(record.public_url, null); assert.equal(record.classification, "business_private");
      assert.deepEqual(provider.documents.get(record.object_key), bytes);
      const detail = (await readMediaDetail(admin, id)).item;
      assert.equal(detail.hasUploadedFile, false); assert.equal(detail.url, undefined); assert.ok(detail.reviewUrl);
      assert.equal((await readMediaPage(editor, { source: "uploaded", kind: "Tài liệu", query: "review.pdf" })).items[0]?.id, id);
      await assert.rejects(viewMedia(editor, id, new Request("https://app.invalid/view")), { status: 403 });
      await assert.rejects(run(editor, { type: "link-media", mediaId: id, scope: `slot:${property.slotId}` }), { status: 400 });
      const download = await viewMedia(admin, id, new Request("https://app.invalid/view?review=1"));
      assert.match(download.headers.get("content-disposition")!, /^attachment/);
      assert.equal(download.headers.get("cache-control"), "private, no-store");
      assert.deepEqual(new Uint8Array(await download.arrayBuffer()), bytes);
      const key = crypto.randomUUID(), expectedRevision = await revision(), note = "External fixture review; no malware scanner claimed";
      const reviewed = await reviewMedia(admin, id, note, expectedRevision, key);
      assert.deepEqual(await reviewMedia(admin, id, note, expectedRevision, key), reviewed);
      const released = await stored(id);
      assert.equal(released.state, "ready"); assert.equal(released.scan_state, "pending");
      assert.equal(released.manual_reviewed_by, admin.id); assert.equal(released.manual_review_note, note); assert.ok(released.sealed_at);
      const reviewAudit = await audits("media.manual-review", id);
      assert.equal(reviewAudit.length, 1); assert.equal(reviewAudit[0].actor_user_id, admin.id);
      assert.equal(reviewAudit[0].metadata.virusScanPerformed, false);
      assert.equal((await readMediaDetail(editor, id)).item.url, `/api/admin/media/${id}/view`);
      for (const [range, start, end] of [["bytes=2-7", 2, 8], ["bytes=-5", bytes.length - 5, bytes.length]] as const) {
        const response = await viewMedia(editor, id, new Request("https://app.invalid/view", { headers: { range } }));
        assert.equal(response.status, 206); assert.equal(response.headers.get("content-range"), `bytes ${start}-${end - 1}/${bytes.length}`);
        assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes.slice(start, end));
      }
      const beforeRequests = provider.events.length;
      const head = await viewMedia(editor, id, new Request("https://app.invalid/view", { method: "HEAD" }));
      assert.equal(head.status, 200); assert.equal(head.headers.get("content-length"), String(bytes.length)); assert.equal(await head.text(), "");
      const outside = await viewMedia(editor, id, new Request("https://app.invalid/view", { headers: { range: `bytes=${bytes.length}-` } }));
      assert.equal(outside.status, 416); assert.equal(outside.headers.get("content-range"), `bytes */${bytes.length}`);
      assert.equal(provider.events.length, beforeRequests);
      await run(editor, { type: "delete-media", mediaId: id });
      assert.equal(provider.documents.has(record.object_key), false);
      assert.equal((await stored(id)).state, "deleted"); assert.deepEqual(await ledger(), beforeLedger);
      await assert.rejects(viewMedia(admin, id, new Request("https://app.invalid/view")), { status: 404 });
    });

    await t.test("partial mixed-provider failure compensates all reserved objects and failed keys cannot duplicate uploads", async () => {
      const before = await ledger(), beforeRevision = await revision(), key = crypto.randomUUID();
      const files = [new File(["%PDF-1.7\ncompensate\n%%EOF"], "batch.pdf", { type: "application/pdf" }), imageFile("batch-first.png"), imageFile("batch-fails.png")];
      provider.controls.failPut = provider.controls.puts + 2;
      try { await assert.rejects(uploadMedia(editor, files, "Tầng 1", beforeRevision, key), { status: 502 }); }
      finally { provider.controls.failPut = 0; }
      const failed = await batch(key);
      assert.equal(failed.state, "failed"); assert.equal(failed.result_revision, null);
      const objects = await rows("SELECT v.object_key,s.state FROM leasing.document_versions v JOIN leasing.media_object_state s ON s.document_version_id=v.id WHERE s.batch_id=$1", [failed.id]);
      assert.equal(objects.length, 3); assert.ok(objects.every(row => row.state === "deleted"));
      for (const object of objects) {
        assert.equal(provider.images.has(object.object_key), false); assert.equal(provider.documents.has(object.object_key), false);
        assert.ok(provider.events.some(event => event.key === object.object_key && event.method.endsWith("DELETE")));
      }
      assert.deepEqual(await ledger(), before); assert.equal(await revision(), beforeRevision);
      assert.equal((await audits("media.upload", failed.id)).length, 0);
      assert.equal((await readMediaPage(admin, { source: "uploaded", query: "batch" })).totalItems, 0);
      const requests = provider.events.length;
      await assert.rejects(uploadMedia(editor, files, "Tầng 1", beforeRevision, key), { status: 409 });
      assert.equal(provider.events.length, requests);
    });

    await t.test("in-flight duplicate key and concurrent CAS fail without a second finalize or leaked bytes", async () => {
      const key = crypto.randomUUID(), before = await ledger(), beforeRevision = await revision(), file = imageFile("race.png");
      let release!: () => void, arrived!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      const transferred = new Promise<void>(resolve => { arrived = resolve; });
      provider.controls.afterPut = async () => { arrived(); await gate; };
      const pending = uploadMedia(editor, [file], "Tầng 1", beforeRevision, key);
      const rejected = assert.rejects(pending, { status: 409 });
      try {
        await transferred;
        await assert.rejects(uploadMedia(editor, [file], "Tầng 1", beforeRevision, key), { status: 409 });
        const winner = await run(admin, { type: "rename-media", mediaId: editorImage, name: "CAS winning rename" });
        assert.equal(winner.revision, beforeRevision + 1);
      } finally { provider.controls.afterPut = undefined; release(); await rejected; }
      const failed = await batch(key);
      assert.equal(failed.state, "failed"); assert.deepEqual(await ledger(), before);
      assert.equal((await audits("media.upload", failed.id)).length, 0);
      assert.equal((await readMediaPage(editor, { source: "uploaded", query: "race.png" })).totalItems, 0);
      assert.equal((await readMediaDetail(editor, editorImage)).item.name, "CAS winning rename");
      assert.equal(provider.images.size, 1);
    });

    await t.test("provider delete failure retains quota and metadata; expired upload retains durable reservation until authorized cleanup", async () => {
      const before = await ledger();
      const extra = await uploadMedia(editor, [imageFile("delete-retry.png")], "Tầng 1", await revision(), crypto.randomUUID());
      const id = extra.mediaIds[0], record = await stored(id), withImage = await ledger(), beforeRevision = await revision();
      provider.controls.failDelete = true;
      try { await assert.rejects(run(admin, { type: "delete-media", mediaId: id }), { status: 502 }); }
      finally { provider.controls.failDelete = false; }
      assert.equal((await stored(id)).state, "ready"); assert.ok(provider.images.has(record.object_key));
      assert.deepEqual(await ledger(), withImage); assert.equal(await revision(), beforeRevision);
      assert.equal((await audits("delete-media", id)).length, 0);
      await run(admin, { type: "delete-media", mediaId: id });
      assert.deepEqual(await ledger(), before);
      const expired = { ...editor, verifiedSession: { ...editor.verifiedSession, expiresAt: Date.now() - 1 } };
      const requests = provider.events.length;
      await assert.rejects(uploadMedia(expired, [imageFile("already-expired.png")], "Tầng 1", await revision(), crypto.randomUUID()), AdminSessionError);
      await assert.rejects(readMediaPage(expired), AdminSessionError);
      assert.equal(provider.events.length, requests);
      const expiring = { ...editor, verifiedSession: { ...editor.verifiedSession } }, key = crypto.randomUUID(), expiryRevision = await revision();
      provider.controls.afterPut = async () => { expiring.verifiedSession.expiresAt = Date.now() - 1; };
      try { await assert.rejects(uploadMedia(expiring, [imageFile("expires-during-upload.png")], "Tầng 1", expiryRevision, key), AdminSessionError); }
      finally { provider.controls.afterPut = undefined; }
      const reserved = await batch(key);
      assert.equal(reserved.state, "reserved"); assert.equal(await revision(), expiryRevision);
      assert.equal((await ledger()).used_bytes, before.used_bytes); assert.ok(Number((await ledger()).reserved_bytes) > 0);
      assert.equal((await readMediaPage(admin, { source: "uploaded", query: "expires-during-upload.png" })).totalItems, 0);
      assert.equal((await audits("media.upload", reserved.id)).length, 0);
      assert.equal(provider.images.size, 2);
      // Audit stamping intentionally preserves created_at. Add a transaction-local
      // fixture trigger after it; do not disable audit or integrity triggers.
      const clock = getDatabase();
      const clockClient = await clock.connect();
      try {
        await clockClient.query("BEGIN");
        await clockClient.query("SELECT set_config('app.actor_id',$1,true)", [admin.id]);
        await clockClient.query(`CREATE FUNCTION leasing.owned_media_clock() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN NEW.created_at := now()-interval '16 minutes'; RETURN NEW; END $$;
          CREATE TRIGGER zzz_owned_media_clock BEFORE UPDATE ON leasing.media_batches FOR EACH ROW EXECUTE FUNCTION leasing.owned_media_clock()`);
        await clockClient.query("UPDATE leasing.media_batches SET created_at=created_at WHERE id=$1", [reserved.id]);
        await clockClient.query("DROP TRIGGER zzz_owned_media_clock ON leasing.media_batches; DROP FUNCTION leasing.owned_media_clock(); COMMIT");
      } catch (error) { await clockClient.query("ROLLBACK"); throw error; }
      finally { clockClient.release(); await clock.end(); }
      await cleanupExpiredMedia(admin);
      assert.equal((await batch(key)).state, "failed"); assert.deepEqual(await ledger(), before);
      assert.equal(provider.images.size, 1);
      assert.equal((await rows("SELECT count(*)::int AS n FROM leasing.media_object_state WHERE batch_id=$1 AND state<>'deleted'", [reserved.id]))[0].n, 0);
    });
  } finally { await provider.close(); }
});
