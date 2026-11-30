import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { publicCache } from "../middleware/publicCache.js";

// mongoose isn't installed where these tests run, so the model files are checked as text
const src = (f: string) => readFileSync(new URL(`../models/${f}.ts`, import.meta.url), "utf8").replace(/\s+/g, " ");

test("the hot queries have a compound index", () => {
  const want: Array<[string, string]> = [
    ["Order", "orderSchema.index({ user: 1, createdAt: -1 })"],
    ["Order", "orderSchema.index({ shop: 1, orderStatus: 1, createdAt: -1 })"],
    ["Delivery", "deliverySchema.index({ driver: 1, status: 1 })"],
    ["Settlement", "settlementSchema.index({ shop: 1, status: 1, createdAt: -1 })"],
    ["Shop", "shopSchema.index({ status: 1, location: 1 })"],
    ["Products", "productSchema.index({ shop: 1, isActive: 1, stock: 1 })"],
  ];
  for (const [m, line] of want) assert.ok(src(m).includes(line), `${m}: ${line}`);
});

function run(headers: Record<string, string>, method = "GET") {
  const set: Record<string, string> = {};
  let called = false;
  publicCache(20)({ method, headers } as any, { setHeader: (k: string, v: string) => (set[k] = v) } as any, () => (called = true));
  return { set, called };
}

test("publicCache caches anonymous reads only", () => {
  assert.match(run({}).set["Cache-Control"], /^public, max-age=20, stale-while-revalidate=60$/);
  assert.equal(run({ authorization: "Bearer x" }).set["Cache-Control"], "private, no-store");
  assert.equal(run({ cookie: "__session=1" }).set["Cache-Control"], "private, no-store");
  assert.equal(run({}, "POST").set["Cache-Control"], undefined);
  assert.ok(run({}).called);
});
