import assert from "node:assert/strict";
import test from "node:test";
import { parsePublicWebsite } from "../src/shared/public/parse-website";
import { DEFAULT_WEBSITE_SETTINGS } from "../src/shared/admin/website-defaults";
import { neonConfig } from "@neondatabase/serverless";
import r2Cache from "@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache";
import { handlePublicWebsiteRequest } from "../src/server/public-worker";

const projection = () => ({
  website: { ...DEFAULT_WEBSITE_SETTINGS }, logoUrl: null, tenants: [],
  floors: [{
    number: 1, publicTitle: "Tầng 1", publicDescription: "Nội dung công khai",
    plan: {
      floor: 1, versionId: "plan-v1", coordinateSystem: "diagram-reference",
      canvasWidth: 100, canvasHeight: 100, sourceDocument: null, sourcePage: null,
      sourceSheet: null, orientation: null, features: [], slots: [],
    },
  }],
  units: [{
    id: "6bd43851-f9b6-4c37-8448-92c78df62a4d", code: "A.1", floor: 1, area: 100,
    status: "Còn trống", geometry: { x: 0, y: 0, width: 10, height: 10 },
    types: [], orientation: "", dimensions: null, note: "",
  }],
});

test("public projection excludes private fields without mutating the response", () => {
  const expected = projection();
  const input = {
    ...expected, companies: [{ email: "private@example.test" }],
    website: { ...expected.website, sessionToken: "private-token" },
    units: expected.units.map(unit => ({ ...unit, tenant: "Private tenant", rent: 1234, businessStatus: "Đang thương lượng" })),
  };
  const before = structuredClone(input);
  assert.deepEqual(parsePublicWebsite(input), expected);
  assert.doesNotMatch(JSON.stringify(parsePublicWebsite(input)), /businessStatus|Đang thương lượng/);
  assert.deepEqual(input, before);
});

test("malformed public projections fail instead of producing a cached fallback", () => {
  for (const input of [
    null, { ...projection(), website: null }, { ...projection(), units: {} },
    { ...projection(), logoUrl: "javascript:alert(1)" },
    { ...projection(), units: [{ ...projection().units[0], floor: 7 }] },
    { ...projection(), units: [{ ...projection().units[0], area: NaN }] },
    { ...projection(), units: [{ ...projection().units[0], status: "private-state" }] },
    { ...projection(), units: [{ ...projection().units[0], status: "Đang thương lượng", businessStatus: "Đang thương lượng" }] },
    { ...projection(), floors: [{ ...projection().floors[0], plan: { ...projection().floors[0].plan, slots: [{ id: "private", code: "A.5", geometry: { x: 0, y: 0, width: 1, height: 1 }, status: "Đang thương lượng" }] } }] },
  ]) assert.throws(() => parsePublicWebsite(input));
});

test("native public cache honors TTL, concurrent invalidation and outages without serving stale facts", async t => {
  let now = 1_800_000_000_000;
  let tag: { revalidatedAt: number; expire: number } | null = null;
  let cached: { value: unknown; lastModified: number } | null = null;
  let source = projection();
  let reads = 0;
  let failDatabase = false;
  let failTags = false;
  let held: Promise<void> | undefined;
  let entered: (() => void) | undefined;
  const previousFetch = neonConfig.fetchFunction;
  const previousBuild = process.env.OPEN_NEXT_BUILD_ID;
  process.env.OPEN_NEXT_BUILD_ID = "owned-cache-regression";
  t.after(() => {
    neonConfig.fetchFunction = previousFetch;
    if (previousBuild === undefined) delete process.env.OPEN_NEXT_BUILD_ID;
    else process.env.OPEN_NEXT_BUILD_ID = previousBuild;
  });
  t.mock.method(Date, "now", () => now);
  t.mock.method(r2Cache, "get", async () => cached);
  t.mock.method(r2Cache, "set", async (_key: string, value: unknown) => { cached = { value, lastModified: now }; });
  neonConfig.fetchFunction = async () => {
    reads++;
    if (failDatabase) throw new Error("Injected database outage");
    const snapshot = structuredClone(source);
    entered?.();
    await held;
    return Response.json({ results: [
      { fields: [], rows: [] }, { fields: [], rows: [] },
      { fields: [{ name: "id", dataTypeID: 25 }], rows: [["owned-property"]] },
      { fields: Object.keys(snapshot).map(name => ({ name, dataTypeID: 3802 })), rows: [Object.values(snapshot).map(value => JSON.stringify(value))] },
    ] });
  };
  const env = {
    DATABASE_URL: "postgresql://fixture:fixture@ep-cache.example.invalid/owned",
    NEXT_TAG_CACHE_D1: { prepare: () => ({ bind: () => ({ first: async () => {
      if (failTags) throw new Error("Injected tag-store outage");
      return tag;
    } }) }) },
  } as unknown as Parameters<typeof handlePublicWebsiteRequest>[1];
  const request = () => handlePublicWebsiteRequest(new Request("https://owned.example.test/api/public/website/"), env);
  const area = async (response: Response | undefined) => {
    assert.equal(response?.status, 200);
    return (await response!.json()).units[0].area;
  };
  assert.equal(await area(await request()), 100);
  source.units[0].area = 200;
  assert.equal(await area(await request()), 100);
  assert.equal(reads, 1);
  now += 60_000;
  assert.equal(await area(await request()), 200, "TTL expires at 60 seconds");

  tag = { revalidatedAt: ++now, expire: now };
  let release!: () => void;
  held = new Promise(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { entered = resolve; });
  const inFlight = request();
  await started;
  source.units[0].area = 300;
  tag = { revalidatedAt: ++now, expire: now };
  now++; // The old SQL snapshot is uploaded AFTER the admin invalidation.
  release();
  assert.equal(await area(await inFlight), 200);
  held = undefined;
  entered = undefined;
  assert.equal(await area(await request()), 300, "Late R2 upload must not erase an intervening invalidation");
  assert.equal(reads, 4);

  now += 60_000;
  failDatabase = true;
  assert.equal((await request())?.status, 503, "Expired facts must not hide a database outage");
  failDatabase = false;
  assert.equal(await area(await request()), 300);
  failTags = true;
  assert.equal((await request())?.status, 503, "A tag-store failure cannot prove the cached facts are current");
});
