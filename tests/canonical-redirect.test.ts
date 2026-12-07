import assert from "node:assert/strict";
import test from "node:test";
import { canonicalRedirect } from "../src/server/canonical-redirect";

const site = "https://legrandecentre.vn/";
const check = (from: string, to: string | null) => {
  const r = canonicalRedirect(from, site);
  assert.equal(r?.headers.get("location") ?? null, to);
  if (r) assert.equal(r.status, 308);
};

test("www and http redirect to canonical with path and query", () => {
  check("https://www.legrandecentre.vn/mat-bang/A.1/?x=1", "https://legrandecentre.vn/mat-bang/A.1/?x=1");
  check("http://legrandecentre.vn/lien-he/", "https://legrandecentre.vn/lien-he/");
  check("http://www.legrandecentre.vn/", "https://legrandecentre.vn/");
});

test("canonical and unrelated hosts pass through", () => {
  check("https://legrandecentre.vn/", null);
  check("http://localhost:8787/", null);
  assert.equal(canonicalRedirect("https://www.legrandecentre.vn/", undefined), null);
});
