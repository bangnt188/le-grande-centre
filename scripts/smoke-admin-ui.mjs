import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

// Run only against the owned disposable runtime bootstrapped by test-admin-runtime.mjs.
// No envfile is loaded, credentials are never logged, and business APIs are never fulfilled.
assert(process.env.ADMIN_SMOKE_CONTEXT, "ADMIN_SMOKE_CONTEXT must point to the private runtime context");
const context = JSON.parse(await readFile(process.env.ADMIN_SMOKE_CONTEXT, "utf8"));
const base = new URL(context.baseUrl);
assert(["localhost", "127.0.0.1", "[::1]"].includes(base.hostname), "Refusing a non-loopback application");
assert(["http:", "https:"].includes(base.protocol) && !base.username && !base.password && !base.search && !base.hash && base.pathname === "/", "Expected a loopback origin, without credentials or a path");
for (const role of ["administrator", "editor"]) {
  const actor = context.actors?.[role];
  assert(actor?.role === role && actor.actorId && actor.propertyId, `Missing ${role} context`);
  assert(/^__Host-lgc_admin=[^;\s]+$/.test(actor.cookie), "Expected one signed admin cookie");
  assert(actor.expiresAt > Date.now() + 60_000, "Actor session is expired or too close to expiry");
}
assert.equal(context.actors.administrator.propertyId, context.actors.editor.propertyId, "Actors must share the owned property");
const secrets = Object.values(context.actors).flatMap(actor => [actor.cookie, actor.cookie.split("=").slice(1).join("=")]);
const safe = value => secrets.reduce((text, secret) => text.replaceAll(secret, "[REDACTED]"), String(value));
const profile = await mkdtemp(join(tmpdir(), "lgc-admin-smoke-"));
const chrome = spawn(process.env.CHROME_BIN ?? (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "chromium"), [
  "--headless=new", "--ignore-certificate-errors", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "about:blank",
], { stdio: ["ignore", "ignore", "pipe"] });
const stopped = new Promise(resolve => { chrome.once("exit", resolve); chrome.once("error", resolve); });
let socket;
let send;
let stage = "Chrome startup";
const passed = [];
const residual = [
  "Managed Auth signup/login/password/reset/logout and session-expiry/renewal (signed fixture sessions only)",
  "Hold expiry and concurrent business conflicts beyond the owned PostgreSQL suite",
  "Slot merge/split, occupied/held-slot business restrictions and all six CMS transitions beyond the owned PostgreSQL suite",
  "Company deletion, lead new-company qualification, collection pagination/filter combinations and browser Back/Forward restoration",
  "PDF quarantine/review/download, reconciliation/orphan cleanup, storage quota/oversize/invalid-image/partial-upload recovery and upload conflict retry",
  "Logo removal and cross-floor library restrictions beyond the owned PostgreSQL suite",
  "Email provider verification/delivery/inbox proof, owner-account protection and staff regrant",
  "Keyboard-only focus trap/return, 320px layout, screen-reader audit and production Cloudflare cache propagation",
];
try {
  const endpoint = await new Promise((resolve, reject) => {
    let stderr = "";
    const timer = setTimeout(() => reject(new Error("Chrome startup timed out")), 15_000);
    chrome.once("error", error => { clearTimeout(timer); reject(error); });
    chrome.once("exit", code => { clearTimeout(timer); reject(new Error(`Chrome exited during startup (${code})`)); });
    chrome.stderr.on("data", chunk => {
      stderr += chunk;
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
  });
  const discovery = new URL(endpoint);
  discovery.protocol = "http:";
  discovery.pathname = "/json/list";
  const targets = await (await fetch(discovery, { signal: AbortSignal.timeout(15_000) })).json();
  socket = new WebSocket(targets.find(target => target.type === "page").webSocketDebuggerUrl);
  await once(socket, "open");
  const pending = new Map();
  const errors = [];
  const active = new Map();
  const requests = new Map();
  const responses = [];
  const deliberate = new Set();
  let sequence = 0;
  let interception;
  let publicInterception;
  let scriptsDisabled = false;
  send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, method === "Page.navigate" ? 120_000 : 30_000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const request = pending.get(message.id);
      if (!request) return;
      pending.delete(message.id); clearTimeout(request.timer);
      if (message.error) request.reject(new Error(message.error.message));
      else request.resolve(message.result);
      return;
    }
    const p = message.params;
    // Requests from a discarded document must not keep the next identity's page busy.
    if (message.method === "Page.frameNavigated" && !p.frame.parentId) active.clear();
    if (message.method === "Runtime.exceptionThrown") errors.push(`Runtime: ${safe(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text)}`);
    if (message.method === "Network.requestWillBeSent") {
      if (scriptsDisabled && p.type === "Script") deliberate.add(p.requestId);
      const url = new URL(p.request.url);
      const item = { path: url.pathname, method: p.request.method, local: url.origin === base.origin };
      requests.set(p.requestId, item);
      if (item.local && item.path.startsWith("/api/admin/")) active.set(p.requestId, item);
    }
    if (message.method === "Network.responseReceived") {
      responses.push({ id: p.requestId, status: p.response.status, ...requests.get(p.requestId) });
      if (p.response.status >= 400 && !deliberate.has(p.requestId)) errors.push(`HTTP ${p.response.status}: ${new URL(p.response.url).pathname}`);
    }
    if (["Network.loadingFinished", "Network.loadingFailed"].includes(message.method)) active.delete(p.requestId);
    if (message.method === "Network.loadingFailed" && !p.canceled && !deliberate.has(p.requestId)) {
      errors.push(`Network: ${requests.get(p.requestId)?.path ?? "unknown resource"}: ${p.errorText}`);
    }
    if (message.method === "Fetch.requestPaused") {
      const rule = interception;
      if (publicInterception && p.request.method === "GET" && new URL(p.request.url).pathname === "/api/public/website/") {
        const resolve = publicInterception;
        publicInterception = undefined;
        resolve(p);
      } else if (rule && p.request.method === "POST" && new URL(p.request.url).pathname === "/api/admin/commands/") {
        interception = undefined;
        rule.resolve(p);
      } else void send(p.responseStatusCode ? "Fetch.continueResponse" : "Fetch.continueRequest", { requestId: p.requestId }).catch(error => errors.push(safe(error.message)));
    }
  });
  async function evaluate(fn, ...args) {
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
      expression: `(${fn})(${args.map(arg => JSON.stringify(arg)).join(",")})`, returnByValue: true, awaitPromise: true,
    });
    assert(!exceptionDetails, safe(exceptionDetails?.exception?.description ?? exceptionDetails?.text ?? "Browser evaluation failed"));
    return result.value;
  }
  async function until(check, description) {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      if (errors.length) throw new Error(errors.join("\n"));
      const result = await check();
      if (result) return result;
      await sleep(75); // Bounded condition polling, not a guessed animation/network delay.
    }
    throw new Error(`Timed out: ${description}`);
  }
  const waitFor = (fn, ...args) => until(() => evaluate(fn, ...args), `${fn} ${JSON.stringify(args)}`);
  const visible = selector => waitFor(selector => [...document.querySelectorAll(selector)].some(el => el.checkVisibility()), selector);
  async function idle() {
    await until(() => active.size === 0, "admin requests settled");
    await evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
  }
  async function click(selector) {
    await idle();
    const { x, y, touch } = await waitFor(async selector => {
      const el = [...document.querySelectorAll(selector)].filter(el => el.checkVisibility()).at(-1);
      if (!el || el.disabled) return false;
      const dialog = el.closest('[role="dialog"]');
      if (dialog?.getAnimations().some(animation => animation.playState === "running")) return false;
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: "center", behavior: "instant" });
      const before = el.getBoundingClientRect();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const box = el.getBoundingClientRect();
      if (!el.isConnected || ["x", "y", "width", "height"].some(key => Math.abs(before[key] - box[key]) > 0.5)) return false;
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      if (!box.width || !box.height || !el.contains(document.elementFromPoint(x, y))) return false;
      window.__smokeClickReceived = false;
      el.addEventListener("click", () => { window.__smokeClickReceived = true; }, { once: true });
      return { x, y, touch: navigator.maxTouchPoints > 0 };
    }, selector);
    if (touch) {
      await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, radiusX: 1, radiusY: 1 }] });
      await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } else {
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", buttons: 1, clickCount: 1, x, y });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", buttons: 0, clickCount: 1, x, y });
    }
    assert(await evaluate(() => window.__smokeClickReceived), `Native click missed ${selector}`);
  }
  async function button(label, scope = "body") {
    await waitFor((label, scope) => {
      document.querySelectorAll("[data-smoke-click]").forEach(el => el.removeAttribute("data-smoke-click"));
      const el = [...document.querySelectorAll(`${scope} button, ${scope} [role=tab]`)].filter(el => el.checkVisibility() && !el.disabled && (el.textContent.trim() === label || el.getAttribute("aria-label") === label)).at(-1);
      el?.setAttribute("data-smoke-click", "");
      return !!el;
    }, label, scope);
    await click("[data-smoke-click]");
  }
  async function fill(selector, value) {
    await visible(selector);
    const textInput = await evaluate(selector => {
      const el = [...document.querySelectorAll(selector)].filter(el => el.checkVisibility()).at(-1);
      return el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement && ["text", "search", "email", "tel", "url", "password"].includes(el.type);
    }, selector);
    if (textInput) {
      await click(selector);
      await evaluate(selector => [...document.querySelectorAll(selector)].filter(el => el.checkVisibility()).at(-1).select(), selector);
      await send("Input.insertText", { text: String(value) });
    } else {
      await evaluate((selector, value) => {
        const el = [...document.querySelectorAll(selector)].filter(el => el.checkVisibility()).at(-1);
        el.focus();
        const prototype = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, "value").set.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }, selector, String(value));
    }
    assert.equal(await evaluate(selector => [...document.querySelectorAll(selector)].filter(el => el.checkVisibility()).at(-1)?.value, selector), String(value));
  }
  async function escape() {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  }
  async function api(path, expectedStatus = 200) {
    // Reads observe real persisted results; all mutations below originate from UI forms.
    const result = await evaluate(async path => {
      const response = await fetch(path, { cache: "no-store", credentials: "same-origin" });
      return { status: response.status, body: await response.json() };
    }, path);
    assert.equal(result.status, expectedStatus, `Read ${path} returned ${result.status}`);
    return result.body;
  }
  async function go(params = {}) {
    const url = new URL("admin/workspace/", base);
    url.search = new URLSearchParams(params).toString();
    await send("Page.navigate", { url: url.href });
    await waitFor(search => location.pathname === "/admin/workspace/" && location.search === search && !!document.querySelector("#admin-workspace"), url.search);
    await idle();
  }
  async function save(label = "Lưu thay đổi") {
    await button(label, ".admin-editor-form");
    await waitFor(() => !document.querySelector(".admin-editor-form"));
    await idle();
  }
  async function screenshot(name) {
    if (!process.env.SMOKE_SCREENSHOT_DIR) return;
    await mkdir(process.env.SMOKE_SCREENSHOT_DIR, { recursive: true });
    const shot = await send("Page.captureScreenshot", { format: "png" });
    await writeFile(join(process.env.SMOKE_SCREENSHOT_DIR, `${name}.png`), Buffer.from(shot.data, "base64"));
  }
  function pass(message) { passed.push(message); console.log(`PASS ${message}`); }
  async function session(role) {
    await send("Page.navigate", { url: "about:blank" });
    // Page.navigate acknowledges the navigation before the old document is gone.
    // Do not clear its cookie while its final API reads can still return Set-Cookie.
    await waitFor(() => location.href === "about:blank" && document.readyState === "complete");
    await send("Network.clearBrowserCookies");
    const actor = context.actors[role];
    assert(actor.expiresAt > Date.now() + 30_000, "Fixture session expired; mint fresh sessions and rerun");
    const cookie = await send("Network.setCookie", { name: "__Host-lgc_admin", value: actor.cookie.slice("__Host-lgc_admin=".length), url: base.href, path: "/", secure: true, httpOnly: true, sameSite: "Lax", expires: actor.expiresAt / 1000 });
    assert(cookie.success, "Chrome rejected the secure loopback cookie");
    await go();
    const actual = await api("/api/admin/session/");
    assert.equal(actual.actorId, actor.actorId);
    assert.equal(actual.role, role);
    assert.equal(actual.propertyId, actor.propertyId);
    await visible("#floor-overview-heading");
    await idle();
  }
  async function navigateModules(width, role) {
    const modules = [["floors", "Tầng"], ["spaces", "Căn / Mặt bằng"], ["customers", "Doanh nghiệp"], ["leads", "Khách tiềm năng"], ["requests", "Yêu cầu & giữ chỗ"], ["appointments", "Lịch hẹn"], ["media", "Media"], ...(role === "administrator" ? [["settings", "Cấu hình"]] : [])];
    const headings = { floors: "Danh sách tầng", spaces: "Danh sách slot", customers: "Doanh nghiệp", leads: "Khách quan tâm", requests: "Yêu cầu thuê", appointments: "Lịch tư vấn & khảo sát", media: "Thư viện tệp", settings: "Cài đặt vận hành" };
    for (const [view, label] of modules) {
      if (width === 390) await button("Mở điều hướng");
      await button(label, 'nav[aria-label="Điều hướng quản trị"]');
      await waitFor(view => new URLSearchParams(location.search).get("view") === view && !document.querySelector("[data-admin-navigation]"), view);
      await waitFor(title => [...document.querySelectorAll("#admin-workspace h2")].some(el => el.checkVisibility() && el.textContent.includes(title)), headings[view]);
      await idle();
      assert(await evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${role} ${view} overflows at ${width}px`);
    }
    if (role === "editor") {
      if (width === 390) await button("Mở điều hướng");
      assert.equal(await evaluate(() => [...document.querySelectorAll('nav[aria-label="Điều hướng quản trị"] button')].filter(el => el.checkVisibility()).some(el => el.getAttribute("aria-label") === "Cấu hình")), false, "Editor received the settings navigation");
      if (width === 390) await escape();
    } else {
      await go({ view: "leases" });
      await waitFor(() => [...document.querySelectorAll("#admin-workspace h2")].some(el => el.checkVisibility() && el.textContent.includes("Danh mục hợp đồng")));
    }
    await screenshot(`${role}-navigation-${width}`);
    pass(`${role} ${width}px: all available modules navigate without runtime/network errors or page overflow`);
  }
  async function upload(width, suffix) {
    const filename = `acceptance-${suffix}-${width}-${run}.png`;
    await go({ view: "media" });
    await button("Tải tệp lên");
    await visible("#media-files");
    const png = await evaluate(() => {
      const canvas = document.createElement("canvas"); canvas.width = 64; canvas.height = 64;
      const ctx = canvas.getContext("2d"); ctx.fillStyle = "#176b56"; ctx.fillRect(0, 0, 64, 64); ctx.fillStyle = "#ffffff"; ctx.fillRect(16, 16, 32, 32);
      return canvas.toDataURL("image/png").split(",")[1];
    });
    const file = join(profile, filename);
    await writeFile(file, Buffer.from(png, "base64"));
    const { root } = await send("DOM.getDocument");
    const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector: "#media-files" });
    assert(nodeId, "Upload file input missing");
    await send("DOM.setFileInputFiles", { nodeId, files: [file] });
    await waitFor(filename => document.querySelector(".admin-editor-form")?.textContent.includes(filename) && !document.querySelector(".admin-editor-form")?.textContent.includes("Đang kiểm tra tệp"), filename);
    await save("Lưu tệp");
    const page = await api(`/api/admin/media/?source=uploaded&query=${encodeURIComponent(filename)}`);
    const item = page.items.find(item => item.name === filename);
    assert(item?.hasUploadedFile && item.kind === "Ảnh" && item.url, "Upload ACK did not produce a persisted image");
    await go({ view: "media", detail: "media", id: item.id });
    await waitFor(name => [...document.querySelectorAll('[role="dialog"] img')].some(img => img.alt === name && img.complete && img.naturalWidth === 64 && img.naturalHeight === 64), item.name);
    await screenshot(`upload-${suffix}-${width}`);
    return item;
  }
  async function chooseLibrary(item) {
    await button("Chọn ảnh từ thư viện", ".admin-editor-form");
    await fill('input[placeholder="Tìm tên ảnh…"]', item.name);
    await click(`[data-media-id="${item.id}"] button[aria-label=${JSON.stringify(`Chọn ảnh ${item.name}`)}]`);
    await button("Dùng 1 ảnh");
    await waitFor(() => !document.querySelector('input[placeholder="Tìm tên ảnh…"]'));
  }
  async function deleteMedia(item) {
    await go({ view: "media", detail: "media", id: item.id });
    await button("Xóa tệp", "[role=dialog]");
    await waitFor(() => [...document.querySelectorAll('[role="dialog"]')].some(el => el.textContent.includes("Xóa tệp đã lưu?")));
    await button("Xóa tệp", "[role=dialog]");
    await waitFor(() => !document.querySelector('[role="dialog"]'));
    await idle();
    const page = await api(`/api/admin/media/?source=uploaded&query=${encodeURIComponent(item.name)}`);
    assert(!page.items.some(row => row.id === item.id), "Deleted upload still exists in the media collection");
  }
  async function holdNextCommand() {
    assert(!interception, "Only one command can be intercepted at a time");
    await send("Fetch.enable", { patterns: [{ urlPattern: `${base.origin}/api/admin/commands/*`, requestStage: "Request" }] });
    const { promise: request, resolve } = Promise.withResolvers();
    interception = { resolve };
    return { request };
  }
  async function dirtyDiscard() {
    await go({ view: "customers" });
    await button("Thêm doanh nghiệp");
    await fill("#company-name", `Discard ${run}`);
    await button("Hủy", ".admin-editor-form");
    await button("Tiếp tục sửa", "[role=dialog]");
    assert.equal(await evaluate(() => document.querySelector("#company-name")?.value), `Discard ${run}`);
    await escape();
    await button("Bỏ thay đổi", "[role=dialog]");
    await waitFor(() => !document.querySelector(".admin-editor-form"));
    assert.equal((await api(`/api/admin/collections/companies/?query=${encodeURIComponent(`Discard ${run}`)}`)).items.length, 0);
  }
  async function companyAndLead(width, logo) {
    const name = `Acceptance company ${width} ${run}`;
    await go({ view: "customers" });
    await button("Thêm doanh nghiệp");
    await fill("#company-name", name);
    await fill("#company-email", `company-${width}-${run}@example.invalid`);
    await fill("#company-note", "Synthetic acceptance record");
    await chooseLibrary(logo);
    if (width === 1366) {
      const held = await holdNextCommand();
      const before = responses.filter(item => item.path === "/api/admin/commands/").length;
      await button("Lưu thay đổi", ".admin-editor-form");
      const request = await until(() => Promise.race([held.request, Promise.resolve(false)]), "pending save intercepted");
      await waitFor(() => document.querySelector('.admin-editor-form button[type="submit"]')?.disabled);
      await escape();
      assert(await evaluate(() => !!document.querySelector("#company-name")), "Pending save dismissed the form");
      // Exercise the submit handler twice, not merely the disabled button's browser behavior.
      await evaluate(() => { const form = document.querySelector(".admin-editor-form"); form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
      await send("Fetch.continueRequest", { requestId: request.requestId });
      await waitFor(() => !document.querySelector(".admin-editor-form"));
      await idle();
      await send("Fetch.disable");
      assert.equal(responses.filter(item => item.path === "/api/admin/commands/").length - before, 1, "Pending save submitted more than one command");
    } else await save();
    const matches = (await api(`/api/admin/collections/companies/?query=${encodeURIComponent(name)}`)).items.filter(item => item.name === name);
    assert.equal(matches.length, 1, "Company create must persist exactly once");
    const company = matches[0];
    assert.equal(company.logoMediaId, logo.id);
    await go({ view: "customers", action: "company", editId: company.id });
    const note = `Edited synthetic ${width} ${run}`;
    await fill("#company-note", note);
    if (width === 1366) {
      const held = await holdNextCommand();
      await button("Lưu thay đổi", ".admin-editor-form");
      const request = await until(() => Promise.race([held.request, Promise.resolve(false)]), "conflict command intercepted");
      assert(request.networkId, "Expected a Network request ID for deliberate conflict");
      deliberate.add(request.networkId);
      const body = JSON.parse(request.request.postData);
      assert(Number.isInteger(body.expectedRevision) && body.expectedRevision > 0);
      body.expectedRevision -= 1;
      // A genuine API 409, not a fulfilled fake response. Only the captured revision changes.
      await send("Fetch.continueRequest", { requestId: request.requestId, postData: Buffer.from(JSON.stringify(body)).toString("base64") });
      await until(() => responses.some(item => item.id === request.networkId && item.status === 409), "real conflict response");
      await waitFor(() => document.querySelector(".admin-editor-form [role=alert]") && !document.querySelector('.admin-editor-form button[type="submit"]')?.disabled);
      assert.equal(await evaluate(() => document.querySelector("#company-note")?.value), note, "409 discarded the draft");
      assert.notEqual((await api(`/api/admin/collections/companies/${company.id}/`)).item.note, note, "Rejected save persisted its draft");
      await screenshot(`conflict-draft-${width}`);
      await send("Fetch.disable");
      await button("Hủy", ".admin-editor-form");
      await button("Bỏ thay đổi", "[role=dialog]");
      await waitFor(() => !document.querySelector(".admin-editor-form"));
      await go({ view: "customers", action: "company", editId: company.id });
      await fill("#company-note", note);
    }
    await save();
    assert.equal((await api(`/api/admin/collections/companies/${company.id}/`)).item.note, note);
    await go({ view: "leads" });
    await button("Thêm khách quan tâm");
    const leadName = `Acceptance lead ${width} ${run}`;
    await fill("#lead-name", leadName);
    await fill("#lead-interest", "Synthetic retail consultation");
    await fill("#lead-source", "Owned acceptance runtime");
    await save();
    const leads = (await api(`/api/admin/collections/leads/?query=${encodeURIComponent(leadName)}`)).items.filter(item => item.name === leadName);
    assert.equal(leads.length, 1);
    const lead = leads[0];
    assert(!lead.companyId);
    await button("Liên kết doanh nghiệp có sẵn", "[role=dialog]");
    await fill('.admin-editor-form input[role="combobox"]', name);
    await waitFor(name => [...document.querySelectorAll('[role="option"]')].some(el => el.textContent.includes(name)), name);
    await evaluate(name => {
      const option = [...document.querySelectorAll('[role="option"]')].find(el => el.textContent.includes(name));
      option.setAttribute("data-smoke-option", "");
    }, name);
    await click("[data-smoke-option]");
    await click("#qualified-company-confirm");
    await save("Xác nhận liên kết");
    const linked = (await api(`/api/admin/collections/leads/${lead.id}/`)).item;
    assert.equal(linked.companyId, company.id);
    assert.equal(linked.status, lead.status, "Link changed consultation status");
    await screenshot(`company-lead-${width}`);
    pass(`${width}px: company create/edit/logo and lead create/existing-company link persist through real APIs`);
    return company;
  }
  async function deniedWebsiteSave() {
    const before = await api("/api/public/website/");
    const defaults = await api("/api/admin/screens/defaults/");
    const held = await holdNextCommand();
    const resultPromise = evaluate(async payload => {
      const response = await fetch("/api/admin/commands/", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify(payload) });
      return { status: response.status, body: await response.json() };
    }, { expectedRevision: defaults.revision, command: { type: "update-website-settings", values: before.website } });
    const request = await until(() => Promise.race([held.request, Promise.resolve(false)]), "Editor denial request intercepted");
    deliberate.add(request.networkId);
    await send("Fetch.continueRequest", { requestId: request.requestId });
    const result = await resultPromise;
    assert.equal(result.status, 403, JSON.stringify(result.body));
    await send("Fetch.disable");
    assert.equal((await api("/api/admin/screens/defaults/")).revision, defaults.revision);
    assert.deepEqual((await api("/api/public/website/")).website, before.website);
    pass("Editor direct website-settings HTTP command returns 403 without changing revision or public data");
  }
  async function businessFlow(width, company) {
    const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
    const end = today; // A one-day lease exposes a DB/calendar timezone mismatch over real HTTP.
    async function createRequest(note) {
      const spaces = await api("/api/admin/screens/spaces/?floor=2");
      const slot = spaces.slots.find(item => item.status === "Còn trống" && !spaces.groups.some(group => group.slotIds.includes(item.id)));
      assert(slot, "Business acceptance requires a free catalog slot");
      await go({ view: "requests", action: "request", formCompany: company.id, actionFloor: 2, actionSlots: slot.id });
      await waitFor(id => document.querySelector(`input[name="slotIds"][value="${id}"]`)?.checked, slot.id);
      await fill("#request-start", today);
      await fill("#request-end", end);
      await fill("#request-note", note);
      await save();
      const id = await evaluate(() => new URLSearchParams(location.search).get("id"));
      const request = (await api(`/api/admin/screens/requests/?id=${id}`)).requests.find(item => item.id === id);
      assert.equal(request?.companyId, company.id);
      assert.deepEqual(request.slotIds, [slot.id]);
      return { id, slot };
    }
    const request = await createRequest(`Lease request ${width} ${run}`);
    await button("Sửa yêu cầu", "[role=dialog]");
    const note = `Edited request ${width} ${run}`;
    await fill("#request-note", note);
    await save();
    assert.equal((await api(`/api/admin/screens/requests/?id=${request.id}`)).requests.find(item => item.id === request.id)?.note, note);
    await button("Tiếp nhận xét duyệt", "[role=dialog]");
    await waitFor(() => ![...document.querySelectorAll('[role="dialog"] button')].some(el => el.textContent.trim() === "Tiếp nhận xét duyệt"));
    assert.equal((await api(`/api/admin/screens/requests/?id=${request.id}`)).requests.find(item => item.id === request.id)?.status, "reviewing");
    await button("Duyệt & giữ chỗ", "[role=dialog]");
    await fill("#hold-hours", 24);
    await save();
    const hold = (await api(`/api/admin/screens/requests/?id=${request.id}`)).reservations.find(item => item.requestId === request.id);
    assert.equal(hold?.status, "active");
    await button("Ghi nhận hợp đồng & chuyển thuê", "[role=dialog]");
    const reference = `BROWSER-${width}-${run}`;
    await fill("#lease-ref", reference);
    await save("Ghi nhận hợp đồng & chuyển thuê");
    const leaseId = await evaluate(() => new URLSearchParams(location.search).get("id"));
    const lease = (await api(`/api/admin/screens/leases/?id=${leaseId}`)).leases.find(item => item.id === leaseId);
    assert.equal(lease?.reservationId, hold.id);
    assert.equal(lease.referenceNumber, reference);
    const published = await api("/api/public/website/");
    assert.equal(published.units.find(item => item.id === request.slot.id)?.status, "Đã thuê");
    const currentCompany = (await api(`/api/admin/collections/companies/${company.id}/`)).item;
    assert.deepEqual(published.tenants.find(item => item.id === company.id), { id: company.id, name: currentCompany.name, logoUrl: currentCompany.logoUrl });

    const rejected = await createRequest(`Reject request ${width} ${run}`);
    await button("Từ chối yêu cầu", "[role=dialog]");
    await fill('.admin-editor-form [name="reason"]', "Owned acceptance rejection");
    await save();
    assert.equal((await api(`/api/admin/screens/requests/?id=${rejected.id}`)).requests.find(item => item.id === rejected.id)?.status, "rejected");
    const cancelled = await createRequest(`Cancel hold ${width} ${run}`);
    await button("Duyệt & giữ chỗ", "[role=dialog]");
    await fill("#hold-hours", 24);
    await save();
    await button("Hủy toàn bộ giữ chỗ", "[role=dialog]");
    await fill('.admin-editor-form [name="reason"]', "Owned acceptance cancellation");
    await save();
    assert.equal((await api(`/api/admin/screens/requests/?id=${cancelled.id}`)).reservations.find(item => item.requestId === cancelled.id)?.status, "cancelled");

    await go({ view: "customers", detail: "customers", id: company.id });
    await button("Tạo lịch hẹn", "[role=dialog]");
    const purpose = `Acceptance appointment ${width} ${run}`;
    await fill("#appointment-purpose", purpose);
    await fill("#appointment-start", new Date(Date.now() + (width === 390 ? 72 : 48) * 3600000 + 7 * 3600000).toISOString().slice(0, 16));
    await save();
    const appointmentId = await evaluate(() => new URLSearchParams(location.search).get("id"));
    const appointmentPath = `/api/admin/collections/appointments/${appointmentId}/`;
    assert.equal((await api(appointmentPath)).item.companyId, company.id);
    await button("Sửa lịch", "[role=dialog]");
    await fill("#appointment-purpose", `${purpose} edited`);
    await save();
    assert.equal((await api(appointmentPath)).item.purpose, `${purpose} edited`);
    await button("Xác nhận lịch", "[role=dialog]");
    await waitFor(() => ![...document.querySelectorAll('[role="dialog"] button')].some(el => el.textContent.trim() === "Xác nhận lịch"));
    assert.equal((await api(appointmentPath)).item.status, "confirmed");
    await button("Hủy lịch", "[role=dialog]");
    await button("Xác nhận hủy lịch", "[role=dialog]");
    await waitFor(() => ![...document.querySelectorAll('[role="dialog"] button')].some(el => el.textContent.trim() === "Xác nhận hủy lịch"));
    assert.equal((await api(appointmentPath)).item.status, "cancelled");
    pass(`editor ${width}px: request create/edit/review/reject, approve/cancel hold, effective lease/public status and appointment create/edit/confirm/cancel persist`);
  }
  async function floorAndSlot(width, image) {
    await go({ view: "floors" });
    // Select the first visible floor action; desktop and mobile Table DOM differ.
    await button("Sửa nội dung");
    const title = `Acceptance floor ${width} ${run}`;
    await fill('.admin-editor-form [name="publicTitle"]', title);
    await fill('.admin-editor-form [name="publicDescription"]', `Synthetic public floor description ${width} ${run}`);
    await chooseLibrary(image);
    const floor = await evaluate(() => Number(document.querySelector('[id="floor-content-media"]')?.closest('[role="dialog"]')?.querySelector("h2")?.textContent.match(/\d+/)?.[0]));
    assert(Number.isInteger(floor) && floor >= 1 && floor <= 6, "Floor editor title must identify its floor");
    await save();
    const website = await api("/api/public/website/");
    assert.equal(website.floors.find(row => row.number === floor)?.publicTitle, title);
    assert.equal((await api(`/api/admin/media/${image.id}/`)).item.scope, `Tầng ${floor}`);
    await send("Page.navigate", { url: new URL("tong-quan-tang/", base).href });
    await waitFor(title => document.body.innerText.includes(title), title);
    const spaces = await api(`/api/admin/screens/spaces/?floor=${floor}`);
    const slot = spaces.slots.find(item => item.status === "Còn trống" && !spaces.groups.some(group => group.slotIds.includes(item.id)));
    assert(slot, "Owned catalog needs a free ungrouped slot");
    await go({ view: "spaces", floor, detail: "slot", id: slot.id, detailFloor: floor });
    await button("Sửa slot", "[role=dialog]");
    await fill('.admin-editor-form [name="status"]', "Có Lead");
    await fill('.admin-editor-form [name="tenant"]', `Synthetic private tenant ${run}`);
    await fill('.admin-editor-form [name="area"]', (slot.area + 0.25).toFixed(2));
    await save();
    const publicAfter = await api("/api/public/website/");
    const unit = publicAfter.units.find(item => item.id === slot.id);
    assert.equal(unit?.status, "Liên hệ");
    assert.equal(unit?.area, Number((slot.area + 0.25).toFixed(2)));
    assert(!JSON.stringify(publicAfter).includes(`Synthetic private tenant ${run}`), "Private tenant leaked into public projection");
    await screenshot(`floor-slot-${width}`);
    pass(`${width}px: floor content/library linking and slot area/status edits update public API and rendered floor page`);
  }
  async function settings(width, logo) {
    await go({ view: "settings" });
    await button("Sửa cài đặt");
    const location = `Acceptance meeting ${width} ${run}`;
    await fill('.admin-editor-form [name="appointmentLocation"]', location);
    await save();
    assert.equal((await api("/api/admin/screens/settings/")).settings.appointmentLocation, location);
    await button("Cấu hình website", "[role=tablist]");
    await button("Sửa cấu hình website");
    await chooseLibrary(logo);
    const address = `Acceptance public address ${width} ${run}`;
    await fill('.admin-editor-form [name="address"]', address);
    await save();
    const website = await api("/api/public/website/");
    assert.equal(website.website.logoMediaId, logo.id);
    assert.equal(website.website.address, address);
    assert.equal(website.logoUrl, logo.url);
    await button("Tài khoản nhân sự", "[role=tablist]");
    await button("Thêm tài khoản");
    const email = `staff-${width}-${run}@example.invalid`;
    await fill('.admin-editor-form [name="email"]', email);
    await save("Cấp quyền");
    assert((await api("/api/admin/staff/")).some(item => item.email === email && item.role === "editor" && item.status === "invited"));
    await button("Thông báo email", "[role=tablist]");
    await button("Sửa danh sách nhận");
    await fill("#notification-email-recipients", email);
    await save();
    const notifications = await api("/api/admin/notifications/email/");
    assert(notifications.recipients.some(item => item.email === email), "Email settings did not retain the recipient");
    await screenshot(`settings-staff-email-${width}`);
    pass(`${width}px: Administrator saves operational/public/logo settings, staff invitation and email recipient registry`);
  }

  async function directUploadForms(width, company, source) {
    async function attach(selector, suffix) {
      const name = `direct-${suffix}-${width}-${run}.png`;
      const file = join(profile, name);
      await writeFile(file, await readFile(join(profile, source.name)));
      await waitFor(selector => { const input = document.querySelector(selector); return input instanceof HTMLInputElement && !input.disabled; }, selector);
      const { root } = await send("DOM.getDocument");
      const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector });
      await send("DOM.setFileInputFiles", { nodeId, files: [file] });
      await waitFor(name => document.querySelector(".admin-editor-form")?.textContent.includes(name), name);
      return name;
    }
    async function uploaded(name) {
      const page = await api(`/api/admin/media/?source=uploaded&query=${encodeURIComponent(name)}`);
      const matches = page.items.filter(item => item.name === name);
      assert.equal(matches.length, 1, "A form uploaded the same selection more than once");
      const item = matches[0];
      assert(item.hasUploadedFile && item.url);
      assert.deepEqual(await evaluate(async url => {
        const image = new Image(); image.src = url; await image.decode();
        return [image.naturalWidth, image.naturalHeight];
      }, item.url), [64, 64]);
      return item;
    }
    await go({ view: "customers", action: "company", editId: company.id });
    const companyName = await attach("#company-logo-file", "company");
    await save();
    const companyImage = await uploaded(companyName);
    const savedCompany = (await api(`/api/admin/collections/companies/${company.id}/`)).item;
    assert.equal(savedCompany.logoMediaId, companyImage.id);
    assert.notEqual(savedCompany.logoMediaId, company.logoMediaId);

    await go({ view: "settings" });
    await button("Cấu hình website", "[role=tablist]");
    await button("Sửa cấu hình website");
    const websiteName = await attach("#website-logo-file", "website");
    await save();
    const websiteImage = await uploaded(websiteName);
    const website = await api("/api/public/website/");
    assert.equal(website.website.logoMediaId, websiteImage.id);
    assert.equal(website.logoUrl, websiteImage.url);

    await go({ view: "floors" });
    await button("Sửa nội dung");
    const floor = await evaluate(() => Number(document.querySelector("#floor-content-media").closest('[role="dialog"]').querySelector("h2").textContent.match(/\d+/)?.[0]));
    const description = `Direct-upload public description ${width} ${run}`;
    await fill('.admin-editor-form [name="publicDescription"]', description);
    const contentName = await attach("#floor-content-media", "floor-content");
    await save();
    assert.equal((await uploaded(contentName)).scope, `Tầng ${floor}`);
    assert.equal((await api("/api/public/website/")).floors.find(item => item.number === floor)?.publicDescription, description);

    await button("Thêm media tầng 1");
    const floorName = await attach("#floor-media-files", "floor-add");
    await save("Lưu media");
    const floorImage = await uploaded(floorName);
    assert.equal(floorImage.scope, "Tầng 1");
    await go({ view: "media", detail: "media", id: floorImage.id });
    await button("Đổi tên", "[role=dialog]");
    const renamed = `renamed-${floorName}`;
    await fill('.admin-editor-form [name="name"]', renamed);
    await save();
    const renamedItem = (await api(`/api/admin/media/${floorImage.id}/`)).item;
    assert.equal(renamedItem.name, renamed);
    assert.equal(renamedItem.url, floorImage.url);
    await deleteMedia(renamedItem);
    await screenshot(`direct-upload-forms-${width}`);
    pass(`${width}px: all five upload entry points transfer decoded bytes; company/website logos, floor content/add, rename and Administrator delete persist`);
  }

  async function publicLoading() {
    const expected = await api("/api/public/website/");
    // Hold a completed read: Strict Mode may cancel the first request before its response.
    await send("Fetch.enable", { patterns: [{ urlPattern: `${base.origin}/api/public/website/*`, requestStage: "Response" }] });
    try {
      let held = new Promise(resolve => { publicInterception = resolve; });
      await send("Page.navigate", { url: new URL("mat-bang/A.1/", base).href });
      const request = await held;
      await visible('[data-public-data-state="loading"]');
      assert(await evaluate(() => !!document.querySelector('[data-ui-loading-screen]') && !document.querySelector("#unit-title")), "Page must paint its loading shell without inventing live facts while the API is held");
      await screenshot("public-api-held");
      await send("Fetch.continueResponse", { requestId: request.requestId });
      await waitFor(() => document.querySelector("#unit-title em")?.textContent === "A.1");
      const area = await evaluate(() => Number(document.querySelector('section[aria-labelledby="unit-title"] dl dd').textContent.replace(/[^\d,.-]/g, "").replaceAll(".", "").replace(",", ".")));
      assert.equal(area, expected.units.find(unit => unit.code === "A.1").area);

      held = new Promise(resolve => { publicInterception = resolve; });
      await send("Page.navigate", { url: new URL("mat-bang/B.1/", base).href });
      const failed = await held;
      deliberate.add(failed.networkId);
      await send("Fetch.fulfillRequest", { requestId: failed.requestId, responseCode: 503, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify({ error: "Injected public read outage" })).toString("base64") });
      await visible('[data-public-data-state="error"] [role="alert"]');
      assert(await evaluate(() => !document.querySelector("#unit-title") && !document.querySelector("[data-status]")), "API failure must not publish an old catalog or fake availability");
      await button("Thử lại");
      await waitFor(() => document.querySelector("#unit-title em")?.textContent === "B.1");
      await screenshot("public-recovered");
      pass("Public shell paints before its API; real catalog renders after release; API failure shows recovery without stale facts and manual retry loads real data");
    } finally {
      publicInterception = undefined;
      await send("Fetch.disable");
    }
  }

  async function publicSlotRoutes() {
    const website = await api("/api/public/website/");
    assert.equal(website.units.length, 81);
    await send("Page.navigate", { url: base.href });
    await waitFor(() => !!document.querySelector("#home-title"));
    assert(await evaluate(address => document.body.innerText.includes(address), website.website.address), "Public footer retained stale contact settings");
    assert.equal(await evaluate(() => document.querySelector('header a[aria-label="Le Grande Centre — Trang chủ"] img')?.getAttribute("src")), website.logoUrl);
    for (const tenant of website.tenants) assert(await evaluate(name => [...document.images].some(image => image.alt === name), tenant.name), "Active tenant logo missing");
    for (const unit of website.units) {
      await send("Page.navigate", { url: new URL(`mat-bang/${encodeURIComponent(unit.code)}/`, base).href });
      await waitFor(code => document.querySelector("#unit-title em")?.textContent === code, unit.code);
      const result = await evaluate(() => {
        const area = document.querySelector('section[aria-labelledby="unit-title"] dl dd')?.textContent ?? "";
        return { area: Number(area.replace(/[^\d,.-]/g, "").replaceAll(".", "").replace(",", ".")), availability: document.querySelector('section[aria-labelledby="unit-title"] [data-status]')?.getAttribute("data-status") };
      });
      assert.equal(result.area, unit.area, `${unit.code} browser area differs from the saved catalog`);
      assert.equal(result.availability, { "Còn trống": "available", "Liên hệ": "contact", "Đã thuê": "leased" }[unit.status], `${unit.code} browser status is stale`);
    }
    pass("All 81 public slot pages render current area/status from the API after admin mutations; public address, website logo and active tenant logos match saved data");
  }

  async function coldLogin() {
    stage = "login before JavaScript hydration";
    scriptsDisabled = true;
    await send("Emulation.setScriptExecutionDisabled", { value: true });
    try {
      await send("Page.navigate", { url: new URL("admin/", base).href });
      await visible("#admin-email");
      const form = await evaluate(() => ({
        method: document.querySelector("#admin-email").form.method,
        inputsDisabled: ["admin-email", "admin-password"].every(id => document.getElementById(id).disabled),
        submitDisabled: document.querySelector("form button[type=submit]").disabled,
      }));
      assert.equal(form.method, "post", "Native login must never serialize credentials into a GET URL");
      assert(form.inputsDisabled && form.submitDisabled, "Login accepts credentials before its submit handler is ready");
      await evaluate(() => document.querySelector("form button[type=submit]").click());
      await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
      assert.equal(await evaluate(() => location.search), "");
      assert.equal([...requests.values()].filter(item => item.local && item.method === "POST").length, 0);
    } finally {
      await send("Emulation.setScriptExecutionDisabled", { value: false });
      scriptsDisabled = false;
    }
    await send("Page.navigate", { url: new URL("admin/", base).href });
    await waitFor(() => ["admin-email", "admin-password"].every(id => { const input = document.getElementById(id); return input && !input.disabled; }) && !document.querySelector("form button[type=submit]").disabled);
    await screenshot("login-ready");
    pass("Cold/no-JavaScript login cannot submit credentials; hydration enables the form and native fallback uses POST");
  }

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");
  await send("Page.bringToFront");
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  const run = Date.now().toString(36);
  await coldLogin();
  for (const width of [1366, 390]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: width === 390 ? 844 : 900, deviceScaleFactor: 1, mobile: width === 390 });
    await send("Emulation.setTouchEmulationEnabled", { enabled: width === 390, maxTouchPoints: 1 });
    stage = `administrator ${width}px navigation`;
    await session("administrator");
    await navigateModules(width, "administrator");
    stage = `administrator ${width}px dirty discard`;
    await dirtyDiscard();
    stage = `administrator ${width}px uploads`;
    const logo = await upload(width, "logo");
    const floorImage = await upload(width, "floor");
    stage = `administrator ${width}px companies/leads`;
    const company = await companyAndLead(width, logo);
    stage = `administrator ${width}px floors/slots`;
    await floorAndSlot(width, floorImage);
    stage = `administrator ${width}px settings/staff/email`;
    await settings(width, logo);
    stage = `administrator ${width}px all direct upload forms`;
    await directUploadForms(width, company, logo);
    stage = `editor ${width}px navigation/upload/delete`;
    await session("editor");
    await navigateModules(width, "editor");
    if (width === 1366) await deniedWebsiteSave();
    const editorImage = await upload(width, "editor");
    await deleteMedia(editorImage);
    pass(`editor ${width}px: real image upload, decoded image and confirmed deletion persist`);
    stage = `editor ${width}px requests/holds/leases/appointments`;
    await businessFlow(width, company);
  }
  stage = "public loading, failure and recovery";
  await publicLoading();
  stage = "all public slot browser routes";
  await publicSlotRoutes();
  await idle();
  assert.equal(errors.length, 0, errors.join("\n"));
  console.log(`PASS ${passed.length} real admin acceptance groups; dirty discard on both viewports; pending/double-submit and genuine 409 on desktop.`);
  console.log(`NOT SCRIPTED:\n${residual.map(item => `- ${item}`).join("\n")}`);
} catch (error) {
  if (send) {
    try {
      const { result } = await send("Runtime.evaluate", { expression: `JSON.stringify({url:location.href,dialogs:[...document.querySelectorAll('[role="dialog"]')].map(el=>({visible:el.checkVisibility(),text:el.innerText})),buttons:[...document.querySelectorAll('button')].filter(el=>el.checkVisibility()).map(el=>({label:el.getAttribute('aria-label'),text:el.innerText})),invalid:[...document.querySelectorAll('input:invalid,select:invalid,textarea:invalid')].map(el=>({id:el.id,reason:el.validationMessage}))})`, returnByValue: true });
      console.error(safe(`Browser state: ${result.value}`));
      const failurePath = join(tmpdir(), `lgc-admin-failure-${Date.now()}.png`);
      const shot = await send("Page.captureScreenshot", { format: "png" });
      await writeFile(failurePath, Buffer.from(shot.data, "base64"));
      console.error(`Failure screenshot: ${failurePath}`);
    } catch { /* Preserve the original failure. */ }
  }
  if (send && process.env.SMOKE_SCREENSHOT_DIR) {
    try {
      await mkdir(process.env.SMOKE_SCREENSHOT_DIR, { recursive: true });
      const shot = await send("Page.captureScreenshot", { format: "png" });
      await writeFile(join(process.env.SMOKE_SCREENSHOT_DIR, "admin-failure.png"), Buffer.from(shot.data, "base64"));
    } catch { /* Preserve the original failure. */ }
  }
  console.error(safe(`FAIL ${stage}: ${error.message}`));
  console.error(`Completed ${passed.length} groups. Unscripted scope remains:\n${residual.map(item => `- ${item}`).join("\n")}`);
  process.exitCode = 1;
} finally {
  socket?.close();
  chrome.kill("SIGTERM");
  await Promise.race([stopped, sleep(3000)]);
  if (chrome.exitCode === null && chrome.signalCode === null) { chrome.kill("SIGKILL"); await stopped; }
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
