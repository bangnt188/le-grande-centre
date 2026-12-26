import assert from "node:assert/strict";
import { test } from "node:test";
import { awaitingDecision, expiringHolds, HOLD_WARNING_MS } from "../src/features/admin/today-queue";

test("only submitted and reviewing requests wait for a decision", () => {
  const rows = ["submitted", "reviewing", "approved", "rejected"].map(status => ({ status }));
  assert.deepEqual(awaitingDecision(rows).map(row => row.status), ["submitted", "reviewing"]);
});

test("holds due within 72h or already expired are listed; others and bad dates are not", () => {
  const now = Date.parse("2026-01-10T00:00:00Z");
  const at = (ms: number) => new Date(now + ms).toISOString();
  const result = expiringHolds([
    { id: "past", status: "active", expiresAt: at(-1) },
    { id: "soon", status: "active", expiresAt: at(HOLD_WARNING_MS - 1) },
    { id: "later", status: "active", expiresAt: at(HOLD_WARNING_MS) },
    { id: "done", status: "converted", expiresAt: at(-1) },
    { id: "bad", status: "active", expiresAt: "not-a-date" },
  ], now);
  assert.deepEqual(result.map(item => [item.hold.id, item.expired]), [["past", true], ["soon", false]]);
});

test("requests screen accepts the awaiting filter used by the work queue", async () => {
  const { parseScreenQuery } = await import("../src/server/admin-screens");
  assert.equal(parseScreenQuery("requests", new URLSearchParams("status=awaiting&pageSize=100")).status, "awaiting");
  assert.throws(() => parseScreenQuery("leases", new URLSearchParams("status=awaiting")));
});
