import test from "node:test";
import assert from "node:assert/strict";
import { verifyOwnedLocalDatabase } from "../scripts/local-database-guard.mjs";
import { getDatabase, resolveAdminIdentity, withTransaction, WorkspaceError, type AdminIdentity } from "../src/server/database";
import { executeCommand } from "../src/server/workspace";
import { readAdminScreen } from "../src/server/admin-screens";
import { readAdminCollection, readAdminCollectionItem } from "../src/server/admin-collections";
import { listStaffAccounts, revokeStaffAccount, saveStaffAccount } from "../src/server/staff-accounts";
import { readPublicWebsiteData } from "../src/server/public-data";
import { parseAdminCommand } from "../src/shared/admin/parse-command";
import { vietnamToday } from "../src/shared/admin/validation";
import type { AdminCommand, LeadInput } from "../src/shared/admin/contracts";
import type { CompanyInput } from "../src/shared/admin/b2b-model";

const statusError = (status: number) => (error: unknown) => error instanceof WorkspaceError && error.status === status;
const addDays = (day: string, days: number) => new Date(Date.parse(day) + days * 86400000).toISOString().slice(0, 10);

// All writes go through the real parser/transaction seam. SQL is limited to actor
// setup, clock-controlled expiry and persisted invariants. Unique records isolate
// this suite from live-workspace; immutable histories die with the attested cluster.
test("owned PostgreSQL: adversarial admin business acceptance", { skip: process.env.RUN_LOCAL_DATABASE_TESTS !== "1" }, async t => {
  await verifyOwnedLocalDatabase();
  const token = crypto.randomUUID().slice(0, 8);
  const issuer = `https://business-${process.env.LOCAL_DATABASE_TEST_NONCE}.invalid`;
  const email = `business-${token}@example.test`;
  const subject = crypto.randomUUID();
  await withTransaction("test:business-setup", async client => {
    await client.query("INSERT INTO leasing.admin_allowlist(property_id,email,role_code) SELECT id,$1,'administrator' FROM leasing.properties WHERE code='le-grande-centre'", [email]);
  });
  const resolved = await resolveAdminIdentity({ issuer, subject, email, emailVerified: true });
  assert.ok(resolved);
  const trusted = (identity: AdminIdentity, authSubject: string): AdminIdentity => ({ ...identity, verifiedSession: { issuer, subject: authSubject, expiresAt: Date.now() + 3600000 } });
  const admin = trusted(resolved, subject);
  const editorEmail = `business-editor-${token}@example.test`, editorSubject = crypto.randomUUID();
  await saveStaffAccount(admin, editorEmail, "editor");
  const resolvedEditor = await resolveAdminIdentity({ issuer, subject: editorSubject, email: editorEmail, emailVerified: true });
  assert.ok(resolvedEditor);
  const editor = trusted(resolvedEditor, editorSubject);
  const revision = async () => (await readAdminScreen(admin, "floors")).revision;
  const run = async (command: AdminCommand, actor = admin) => executeCommand(actor, { command: parseAdminCommand(command), expectedRevision: await revision(), idempotencyKey: crypto.randomUUID() });
  const companyValues = (label: string): CompanyInput => ({ name: `${label} ${token}`, industry: "Acceptance retail", brand: "Private brand", contact: "Private contact", email: `customer-${token}@example.test`, phone: "0901234567", owner: "Private owner", note: `private-note-${token}`, taxId: `TAX-${token}`, address: `private-address-${token}` });
  const createCompany = async (label: string) => (await run({ type: "upsert-company", values: companyValues(label) }, editor)).entityId;
  const initialSettings = (await readAdminScreen(admin, "settings")).settings;
  const initialFloors = await readAdminScreen(admin, "floors");
  const floor = initialFloors.floors.find(item => item.number === 4)!;
  const floorSpaces = await readAdminScreen(admin, "spaces", { floor: 4 });
  const occupiedIds = await withTransaction(admin.id, async client => (await client.query("SELECT slot_id FROM leasing.slot_allocations WHERE property_id=$1 AND released_at IS NULL", [admin.propertyId])).rows.map(row => row.slot_id as string));
  const available = floorSpaces.slots.filter(slot => slot.status === "Còn trống" && !slot.tenant && !occupiedIds.includes(slot.id) && !floorSpaces.groups.some(group => group.slotIds.includes(slot.id)));
  const first = available.find(slot => available.some(other => other.id !== slot.id && slot.connectedSlotIds?.includes(other.id)));
  assert.ok(first, "requires two uncommitted connected floor-4 slots");
  const second = available.find(slot => slot.id !== first.id && first.connectedSlotIds?.includes(slot.id))!;
  const remaining = available.filter(slot => slot.id !== first.id && slot.id !== second.id);
  assert.ok(remaining.length >= 5);
  const [statusSlot, requestSlot, leaseSlot, currentLeaseSlot, dateSlot] = remaining;
  const start = vietnamToday(), end = addDays(start, 30);

  t.after(async () => {
    // Restore shared public content even if an adversarial assertion fails.
    await run({ type: "update-settings", values: initialSettings });
    await run({ type: "update-floor", floor: 4, purpose: floor.purpose, publicTitle: floor.publicTitle, publicDescription: floor.publicDescription });
    await revokeStaffAccount(admin, editorEmail).catch(error => { if (!statusError(404)(error)) throw error; });
    await revokeStaffAccount(admin, email);
  });

  await t.test("two different users cannot lose a company update; same-key races replay once and keys are actor-scoped", async () => {
    const id = await createCompany("Concurrent company");
    const before = (await readAdminCollectionItem(admin, "companies", id)).item;
    const base = await revision();
    const inputs = [admin, editor].map((actor, index) => ({ actor, input: { command: { type: "save-company" as const, companyId: id, note: `writer-${index}-${token}` }, expectedRevision: base, idempotencyKey: crypto.randomUUID() } }));
    const results = await Promise.allSettled(inputs.map(({ actor, input }) => executeCommand(actor, input)));
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    const winner = results.findIndex(result => result.status === "fulfilled");
    const loser = results[1 - winner];
    assert.equal(loser.status, "rejected");
    if (loser.status === "rejected") assert.ok(statusError(409)(loser.reason));
    const saved = (await readAdminCollectionItem(editor, "companies", id)).item;
    assert.equal(saved.note, inputs[winner].input.command.note);
    assert.equal(saved.version, before.version + 1);
    assert.equal(await revision(), base + 1);
    await executeCommand(inputs[1 - winner].actor, { ...inputs[1 - winner].input, expectedRevision: base + 1 });
    assert.equal((await readAdminCollectionItem(admin, "companies", id)).item.note, inputs[1 - winner].input.command.note);

    const replayInput = { command: { type: "upsert-company" as const, values: companyValues("Same key company") }, expectedRevision: await revision(), idempotencyKey: crypto.randomUUID() };
    const receipts = await Promise.all([executeCommand(admin, replayInput), executeCommand(admin, replayInput)]);
    assert.deepEqual(receipts[0], receipts[1]);
    assert.equal((await readAdminCollection(admin, "companies", { query: replayInput.command.values.name })).totalItems, 1);
    await assert.rejects(executeCommand(editor, replayInput), statusError(409));
    const otherActor = await executeCommand(editor, { ...replayInput, expectedRevision: receipts[0].revision });
    assert.notEqual(otherActor.entityId, receipts[0].entityId);
    assert.deepEqual(await executeCommand(admin, replayInput), receipts[0], "replay survives later actor writes");
    await withTransaction(admin.id, async client => {
      const rows = (await client.query("SELECT actor_user_id,count(*)::int AS n FROM leasing.command_receipts WHERE property_id=$1 AND idempotency_key=$2 GROUP BY actor_user_id", [admin.propertyId, replayInput.idempotencyKey])).rows;
      assert.equal(rows.length, 2);
      assert.ok(rows.every(row => row.n === 1));
    });
    for (const companyId of [id, receipts[0].entityId, otherActor.entityId]) await run({ type: "delete-company", companyId });
  });

  await t.test("company full-field edits, clearing values, lead lifecycle and protected customer deletion persist through collections", async () => {
    const companyId = await createCompany("Editable customer");
    const updated = { ...companyValues("Changed customer"), industry: "Food", brand: "Changed brand", contact: "Changed contact", email: `changed-${token}@example.test`, phone: "0987654321", owner: "Changed owner", note: "Changed note", taxId: "1234567890", address: "Changed address" };
    await run({ type: "upsert-company", companyId, values: updated }, editor);
    const record = (await readAdminCollectionItem(editor, "companies", companyId)).item;
    for (const [key, value] of Object.entries(updated)) assert.equal(record[key as keyof typeof record], value, key);
    const cleared = { ...updated, brand: "", contact: "", email: "", phone: "", owner: "", note: "", taxId: "", address: "" };
    await run({ type: "upsert-company", companyId, values: cleared }, editor);
    const empty = (await readAdminCollectionItem(admin, "companies", companyId)).item;
    for (const key of ["brand", "contact", "email", "phone", "owner", "note"] as const) assert.equal(empty[key], "");
    assert.equal(empty.taxId, undefined); assert.equal(empty.address, undefined);
    assert.equal((await readAdminCollection(admin, "companies", { query: updated.name, ids: [companyId] })).totalItems, 1);
    const values: LeadInput = { name: `Private lead ${token}`, interest: "Retail", floor: 4, source: "Admin", status: "Mới", note: `lead-private-${token}`, companyId, email: `lead-${token}@example.test`, phone: "0901234567" };
    const leadId = (await run({ type: "save-lead", values }, editor)).entityId;
    for (const status of ["Đang tư vấn", "Đã xử lý"] as const) {
      await run({ type: "save-lead", leadId, values: { ...values, status } }, editor);
      const page = await readAdminCollection(admin, "leads", { companyId, status });
      assert.equal(page.totalItems, 1); assert.equal(page.items[0].id, leadId); assert.equal(page.items[0].status, status);
    }
    await assert.rejects(run({ type: "delete-company", companyId }), statusError(409));
    await run({ type: "delete-lead", leadId }, editor);
    await assert.rejects(readAdminCollectionItem(admin, "leads", leadId), statusError(404));
    await assert.rejects(run({ type: "save-lead", leadId, values }, editor));
    assert.equal((await readAdminCollection(admin, "leads", { ids: [leadId] })).totalItems, 0);
    // Historical references deliberately retain the company even after soft deletion.
    await assert.rejects(run({ type: "delete-company", companyId }), statusError(409));
    const deletable = await createCompany("Unreferenced customer");
    const deleteInput = { command: { type: "delete-company" as const, companyId: deletable }, expectedRevision: await revision(), idempotencyKey: crypto.randomUUID() };
    const deleted = await executeCommand(editor, deleteInput);
    assert.deepEqual(await executeCommand(editor, deleteInput), deleted);
    await assert.rejects(readAdminCollectionItem(admin, "companies", deletable), statusError(404));
    await assert.rejects(run({ type: "upsert-company", companyId: deletable, values: updated }));
    const publicText = JSON.stringify(await readPublicWebsiteData(process.env.DATABASE_URL));
    for (const privateValue of [values.name, values.email!, values.note, updated.name]) assert.ok(!publicText.includes(privateValue));
  });

  await t.test("all six CMS statuses map to public labels without internal tenant fields; floor edits separate public copy", async () => {
    try {
      for (const [status, publicStatus] of [["Còn trống", "Còn trống"], ["Có Lead", "Liên hệ"], ["Đang thương lượng", "Liên hệ"], ["Giữ chỗ", "Liên hệ"], ["Đã ký", "Liên hệ"], ["Đã thuê", "Đã thuê"]] as const) {
        await run({ type: "update-slot", slotId: statusSlot.id, status, tenant: `private-occupant-${token}` });
        const internal = (await readAdminScreen(admin, "slot", { id: statusSlot.id })).slots.find(slot => slot.id === statusSlot.id)!;
        assert.equal(internal.status, status);
        assert.equal(internal.tenant, status === "Còn trống" ? "" : `private-occupant-${token}`);
        const projection = await readPublicWebsiteData(process.env.DATABASE_URL);
        assert.equal(projection.units.find(unit => unit.id === statusSlot.id)?.status, publicStatus);
        assert.ok(projection.units.every(unit => !("tenant" in unit) && !("business_status" in unit) && !("businessStatus" in unit)));
        assert.ok(!JSON.stringify(projection).includes(`private-occupant-${token}`));
      }
      await run({ type: "update-floor", floor: 4, purpose: `private-purpose-${token}`, publicTitle: `Public title ${token}`, publicDescription: `Public description ${token}` }, editor);
      const projectedFloor = (await readPublicWebsiteData(process.env.DATABASE_URL)).floors.find(item => item.number === 4)!;
      assert.equal(projectedFloor.publicTitle, `Public title ${token}`);
      assert.equal(projectedFloor.publicDescription, `Public description ${token}`);
      assert.ok(!("purpose" in projectedFloor));
      assert.equal((await readAdminScreen(admin, "floors")).floors.find(item => item.number === 4)?.purpose, `private-purpose-${token}`);
    } finally {
      await run({ type: "update-slot", slotId: statusSlot.id, status: statusSlot.status, tenant: statusSlot.tenant });
      await run({ type: "update-floor", floor: 4, purpose: floor.purpose, publicTitle: floor.publicTitle, publicDescription: floor.publicDescription });
    }
  });

  await t.test("group members remain atomic through partial requests, holds, cancellation and split", async () => {
    const companyId = await createCompany("Group customer");
    const ids = [first.id, second.id];
    const groupId = (await run({ type: "merge", floor: 4, slotIds: ids, name: `Group ${token}` }, editor)).entityId;
    const requestValues = { companyId, floor: 4 as const, slotIds: ids, start, end, note: `group-request-${token}` };
    await assert.rejects(run({ type: "update-slot", slotId: first.id, status: "Có Lead", tenant: "" }));
    await assert.rejects(run({ type: "save-request", values: { ...requestValues, slotIds: [first.id] } }, editor));
    for (const status of ["Có Lead", "Đang thương lượng", "Giữ chỗ", "Đã ký", "Đã thuê", "Còn trống"] as const) {
      await run({ type: "update-group", groupId, name: `Renamed ${token}`, status });
      const slots = (await readAdminScreen(admin, "spaces", { floor: 4 })).slots.filter(slot => ids.includes(slot.id));
      assert.equal(slots.length, 2); assert.ok(slots.every(slot => slot.status === status));
    }
    const requestId = (await run({ type: "save-request", values: requestValues }, editor)).entityId;
    const holdId = (await run({ type: "approve-request", requestId, holdHours: 1, note: "Group hold" }, editor)).entityId;
    await assert.rejects(run({ type: "split", groupId }, editor), statusError(409));
    await assert.rejects(run({ type: "update-group", groupId, name: "Cannot overwrite", status: "Còn trống" }), statusError(409));
    await withTransaction(admin.id, async client => {
      const allocated = (await client.query("SELECT slot_id FROM leasing.slot_allocations WHERE reservation_id=$1 AND released_at IS NULL", [holdId])).rows.map(row => row.slot_id);
      assert.deepEqual(new Set(allocated), new Set(ids));
    });
    await run({ type: "cancel-hold", reservationId: holdId, reason: "Release group" }, editor);
    await run({ type: "split", groupId }, editor);
    assert.ok(!(await readAdminScreen(admin, "spaces", { floor: 4 })).groups.some(group => group.id === groupId));
    const history = await readAdminScreen(admin, "requests", { id: requestId });
    assert.deepEqual(new Set(history.requests[0].slotIds), new Set(ids));
    assert.equal(history.reservations.find(hold => hold.id === holdId)?.status, "cancelled");
    await assert.rejects(run({ type: "split", groupId }, editor));
  });

  await t.test("request edits preserve review state and revised area; competing approvals have exactly one winner; expiry releases inventory", async () => {
    const companyId = await createCompany("Request customer");
    const values = { companyId, floor: 4 as const, slotIds: [requestSlot.id], start, end, note: "Original request" };
    const requestId = (await run({ type: "save-request", values }, editor)).entityId;
    const rivalId = (await run({ type: "save-request", values: { ...values, note: "Competing request" } }, editor)).entityId;
    await run({ type: "review-request", requestId }, editor);
    await run({ type: "save-request", requestId, values: { ...values, note: "Changed request", end: addDays(end, 1) } }, editor);
    await run({ type: "update-slot", slotId: requestSlot.id, status: "Còn trống", tenant: "", area: requestSlot.area + 2 });
    const request = (await readAdminScreen(admin, "requests", { id: requestId })).requests[0];
    assert.equal(request.status, "reviewing"); assert.equal(request.note, "Changed request");
    assert.equal(request.end, addDays(end, 1)); assert.equal(request.area, requestSlot.area + 2);
    assert.equal((await readAdminScreen(admin, "requests", { id: rivalId })).requests[0].area, requestSlot.area + 2);
    const base = await revision();
    const contenders = [requestId, rivalId];
    const results = await Promise.allSettled(contenders.map((id, index) => executeCommand(index ? editor : admin, { command: { type: "approve-request", requestId: id, holdHours: 1, note: "Race" }, expectedRevision: base, idempotencyKey: crypto.randomUUID() })));
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    const winner = results.findIndex(result => result.status === "fulfilled");
    const successful = results[winner]; assert.equal(successful.status, "fulfilled");
    if (successful.status !== "fulfilled") throw new Error("missing approval receipt");
    const holdId = successful.value.entityId;
    await assert.rejects(run({ type: "approve-request", requestId: contenders[1 - winner], holdHours: 1, note: "Retry at fresh revision" }), statusError(409));
    await assert.rejects(run({ type: "save-request", requestId: contenders[winner], values }));
    await withTransaction(admin.id, async client => {
      await client.query("UPDATE leasing.reservations SET held_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' WHERE id=$1", [holdId]);
    });
    await assert.rejects(run({ type: "record-lease", reservationId: holdId }));
    // A successful command commits expiration; a rejected lease must not partially commit it.
    await run({ type: "save-company", companyId, note: "Commit expiration" }, editor);
    assert.equal((await readAdminScreen(admin, "requests", { status: "expired", companyId })).reservations.find(hold => hold.id === holdId)?.status, "expired");
    await withTransaction(admin.id, async client => {
      assert.equal((await client.query("SELECT count(*)::int AS n FROM leasing.slot_allocations WHERE reservation_id=$1 AND released_at IS NULL", [holdId])).rows[0].n, 0);
    });
    const nextHold = (await run({ type: "approve-request", requestId: contenders[1 - winner], holdHours: 1, note: "Inventory available again" })).entityId;
    await run({ type: "cancel-hold", reservationId: nextHold, reason: "Cleanup hold" });
    await run({ type: "update-slot", slotId: requestSlot.id, status: "Còn trống", tenant: "", area: requestSlot.area });
  });

  await t.test("future metadata lease stays contact-only and does not publish tenant; effective lease publishes only approved logo/name", async () => {
    const companyId = await createCompany("Logo tenant");
    await run({ type: "upsert-company", companyId, values: { ...companyValues("Logo tenant"), logoMediaId: initialSettings.website.logoMediaId } }, editor);
    assert.ok(!(await readPublicWebsiteData(process.env.DATABASE_URL)).tenants.some(tenant => tenant.id === companyId));
    const future = addDays(start, 30);
    const requestId = (await run({ type: "save-request", values: { companyId, floor: 4, slotIds: [leaseSlot.id], start: future, end: addDays(future, 30), note: `private-request-${token}` } }, editor)).entityId;
    const holdId = (await run({ type: "approve-request", requestId, holdHours: 24, note: `private-hold-${token}` }, editor)).entityId;
    const input = { command: { type: "record-lease" as const, reservationId: holdId, rentNote: `private-rent-${token}`, referenceNumber: `private-contract-${token}` }, expectedRevision: await revision(), idempotencyKey: crypto.randomUUID() };
    const [receipt, replay] = await Promise.all([executeCommand(editor, input), executeCommand(editor, input)]);
    assert.deepEqual(receipt, replay);
    const lease = (await readAdminScreen(admin, "leases", { reservationId: holdId })).leases[0];
    assert.equal(lease.id, receipt.entityId); assert.equal(lease.referenceNumber, input.command.referenceNumber); assert.equal(lease.documentMediaId, null);
    assert.equal((await readAdminScreen(admin, "slot", { id: leaseSlot.id })).slots[0].status, "Đã ký");
    let projection = await readPublicWebsiteData(process.env.DATABASE_URL);
    assert.equal(projection.units.find(unit => unit.id === leaseSlot.id)?.status, "Liên hệ");
    assert.ok(!projection.tenants.some(tenant => tenant.id === companyId));
    await assert.rejects(run({ type: "cancel-hold", reservationId: holdId, reason: "Converted" }));
    await assert.rejects(run({ type: "delete-company", companyId }), statusError(409));
    await assert.rejects(run({ type: "update-slot", slotId: leaseSlot.id, status: "Còn trống", tenant: "" }), statusError(409));

    // Frozen lease versions remain immutable. A second real current-period lease
    // proves publication without rewriting the future commitment or its history.
    const currentRequest = (await run({ type: "save-request", values: { companyId, floor: 4, slotIds: [currentLeaseSlot.id], start, end, note: "Effective lease" } }, editor)).entityId;
    const currentHold = (await run({ type: "approve-request", requestId: currentRequest, holdHours: 24, note: "" }, editor)).entityId;
    await run({ type: "record-lease", reservationId: currentHold, referenceNumber: `effective-${token}` }, editor);
    projection = await readPublicWebsiteData(process.env.DATABASE_URL);
    assert.equal(projection.units.find(unit => unit.id === leaseSlot.id)?.status, "Liên hệ");
    assert.equal(projection.units.find(unit => unit.id === currentLeaseSlot.id)?.status, "Đã thuê");
    assert.deepEqual(projection.tenants.find(tenant => tenant.id === companyId), { id: companyId, name: companyValues("Logo tenant").name, logoUrl: projection.logoUrl });
    for (const secret of [companyValues("Logo tenant").email, companyValues("Logo tenant").note, input.command.referenceNumber, input.command.rentNote, `private-hold-${token}`, `private-request-${token}`]) assert.ok(!JSON.stringify(projection).includes(secret));
    assert.ok(projection.tenants.every(tenant => Object.keys(tenant).sort().join(",") === "id,logoUrl,name"));
    await run({ type: "upsert-company", companyId, values: { ...companyValues("Logo tenant renamed"), logoMediaId: "" } }, editor);
    assert.ok(!(await readPublicWebsiteData(process.env.DATABASE_URL)).tenants.some(tenant => tenant.id === companyId));
  });

  await t.test("effective occupancy uses the Vietnam business date even when the database default crosses midnight", async () => {
    const companyId = (await run({ type: "upsert-company", values: { ...companyValues("Date boundary"), logoMediaId: initialSettings.website.logoMediaId } })).entityId;
    const requestId = (await run({ type: "save-request", values: { companyId, floor: 4, slotIds: [dateSlot.id], start, end: start, note: "" } }, editor)).entityId;
    const reservationId = (await run({ type: "approve-request", requestId, holdHours: 24, note: "" }, editor)).entityId;
    await run({ type: "record-lease", reservationId, referenceNumber: `one-day-${token}` }, editor);
    // Only this attested disposable database changes its session default.
    // Opposite offsets guarantee a different date without editing frozen leases.
    const clock = getDatabase();
    const { rows: [config] } = await clock.query(`SELECT
      format('ALTER DATABASE %I SET TimeZone TO %L', current_database(),
        CASE WHEN (now() AT TIME ZONE 'Etc/GMT+12')::date <> $1::date THEN 'Etc/GMT+12' ELSE 'Pacific/Kiritimati' END) AS skew,
      format('ALTER DATABASE %I RESET TimeZone', current_database()) AS restore`, [start]);
    try {
      await clock.query(config.skew);
      const probe = getDatabase();
      try { assert.notEqual((await probe.query("SELECT CURRENT_DATE::text AS day")).rows[0].day, start); }
      finally { await probe.end(); }
      const projection = await readPublicWebsiteData(process.env.DATABASE_URL);
      assert.equal(projection.units.find(unit => unit.id === dateSlot.id)?.status, "Đã thuê");
      assert.ok(projection.tenants.some(tenant => tenant.id === companyId));
      const spaces = await readAdminScreen(editor, "spaces", { floor: 4 });
      assert.equal(spaces.slots.find(slot => slot.id === dateSlot.id)?.status, "Đã thuê");
      assert.equal((await readAdminScreen(editor, "floors")).slots.find(slot => slot.id === dateSlot.id)?.status, "Đã thuê");
      const tenants = await readAdminScreen(editor, "tenants", { companyId });
      assert.ok(tenants.slots.some(slot => slot.id === dateSlot.id));
    } finally {
      try { await clock.query(config.restore); } finally { await clock.end(); }
    }
  });

  await t.test("appointments allow adjacent intervals, reject overlap and stale cross-user transitions, and cancellation frees the time", async () => {
    const companyId = await createCompany("Appointment customer");
    const startsAt = `${addDays(start, 800)}T02:00:00.000Z`;
    const values = { companyId, purpose: `Visit ${token}`, startsAt, location: "Acceptance room", durationMinutes: 30 };
    const id = (await run({ type: "save-appointment", values }, editor)).entityId;
    const adjacent = (await run({ type: "save-appointment", values: { ...values, startsAt: new Date(Date.parse(startsAt) + 30 * 60000).toISOString() } }, editor)).entityId;
    const base = await revision();
    await assert.rejects(run({ type: "save-appointment", values: { ...values, startsAt: new Date(Date.parse(startsAt) + 29 * 60000).toISOString() } }), statusError(409));
    assert.equal(await revision(), base);
    await run({ type: "confirm-appointment", appointmentId: id }, editor);
    await assert.rejects(executeCommand(admin, { command: { type: "cancel-appointment", appointmentId: id }, expectedRevision: base, idempotencyKey: crypto.randomUUID() }), statusError(409));
    assert.equal((await readAdminCollectionItem(admin, "appointments", id)).item.status, "confirmed");
    await assert.rejects(run({ type: "delete-appointment", appointmentId: id }), statusError(409));
    await run({ type: "save-appointment", appointmentId: id, values: { ...values, purpose: "Confirmed edited visit" } }, editor);
    assert.equal((await readAdminCollectionItem(admin, "appointments", id)).item.status, "confirmed");
    await run({ type: "cancel-appointment", appointmentId: id }, editor);
    await assert.rejects(run({ type: "save-appointment", appointmentId: id, values }));
    await assert.rejects(run({ type: "confirm-appointment", appointmentId: id }));
    const replacement = (await run({ type: "save-appointment", values }, editor)).entityId;
    assert.equal((await readAdminCollection(admin, "appointments", { companyId, status: "cancelled" })).items[0].id, id);
    for (const appointmentId of [id, adjacent, replacement]) {
      await run({ type: "delete-appointment", appointmentId }, editor);
      await assert.rejects(readAdminCollectionItem(admin, "appointments", appointmentId), statusError(404));
    }
  });

  await t.test("website/default settings persist to their intended projections and Editor cannot change either settings command", async () => {
    const website = { ...initialSettings.website, email: `public-${token}@example.test`, hotline: "0901234567", secondaryPhone: "0901234568", managementPhone: "0901234569", address: `Public address ${token}`, zaloUrl: "https://zalo.me/0901234567" };
    try {
      await run({ type: "update-website-settings", values: website });
      assert.deepEqual((await readPublicWebsiteData(process.env.DATABASE_URL)).website, website);
      assert.deepEqual((await readAdminScreen(admin, "settings")).settings.website, website);
      const values = { ...initialSettings, website, propertyName: `Property ${token}`, defaultHoldHours: 72, appointmentMinutes: 45, appointmentLocation: `Private room ${token}`, contactEmail: `internal-${token}@example.test` };
      await run({ type: "update-settings", values });
      assert.deepEqual((await readAdminScreen(admin, "defaults")).defaults, { defaultHoldHours: 72, appointmentMinutes: 45, appointmentLocation: values.appointmentLocation });
      assert.deepEqual((await readAdminScreen(admin, "settings")).settings, values);
      assert.ok(!JSON.stringify(await readPublicWebsiteData(process.env.DATABASE_URL)).includes(values.contactEmail));
      await assert.rejects(run({ type: "update-website-settings", values: { ...website, logoMediaId: crypto.randomUUID() } }));
      const before = await revision();
      await assert.rejects(run({ type: "update-settings", values }, editor), statusError(403));
      await assert.rejects(run({ type: "update-website-settings", values: { ...website, address: `Unauthorized ${token}` } }, editor), statusError(403));
      assert.equal(await revision(), before);
      assert.deepEqual((await readPublicWebsiteData(process.env.DATABASE_URL)).website, website);
    } finally {
      await run({ type: "update-settings", values: initialSettings });
    }
  });

  await t.test("staff normalization, demotion, revoke and re-invite retain identity without duplicate active roles", async () => {
    const staffEmail = `lifecycle-${token}@example.test`, staffSubject = crypto.randomUUID();
    const invitation = await saveStaffAccount(admin, ` ${staffEmail.toUpperCase()} `, "administrator");
    assert.equal(invitation.email, staffEmail); assert.equal(invitation.status, "invited");
    const verified = { issuer, subject: staffSubject, email: staffEmail, emailVerified: true };
    try {
      assert.equal(await resolveAdminIdentity({ ...verified, emailVerified: false }), null);
      const firstIdentity = await resolveAdminIdentity(verified); assert.ok(firstIdentity); assert.equal(firstIdentity.role, "administrator");
      await saveStaffAccount(admin, staffEmail, "editor");
      const demoted = await resolveAdminIdentity(verified); assert.ok(demoted); assert.equal(demoted.role, "editor"); assert.equal(demoted.id, firstIdentity.id);
      await assert.rejects(listStaffAccounts(trusted(demoted, staffSubject)), statusError(403));
      await revokeStaffAccount(admin, staffEmail);
      assert.equal(await resolveAdminIdentity(verified), null);
      assert.equal((await listStaffAccounts(admin)).find(account => account.email === staffEmail)?.status, "revoked");
      await assert.rejects(revokeStaffAccount(admin, staffEmail), statusError(404));
      const restored = await saveStaffAccount(admin, staffEmail, "administrator");
      assert.equal(restored.id, invitation.id); assert.equal(restored.status, "active");
      const restoredIdentity = await resolveAdminIdentity(verified); assert.equal(restoredIdentity?.id, firstIdentity.id); assert.equal(restoredIdentity?.role, "administrator");
      await withTransaction(admin.id, async client => {
        const roles = (await client.query("SELECT role_code FROM leasing.staff_assignments WHERE property_id=$1 AND user_id=$2 AND revoked_at IS NULL AND deleted_at IS NULL", [admin.propertyId, firstIdentity.id])).rows;
        assert.deepEqual(roles.map(row => row.role_code), ["administrator"]);
      });
      await assert.rejects(saveStaffAccount(admin, "root@legrandecentre.vn", "editor"), statusError(403));
    } finally {
      await revokeStaffAccount(admin, staffEmail).catch(error => { if (!statusError(404)(error)) throw error; });
    }
  });
});
