import test from "node:test";
import assert from "node:assert/strict";
import { META_CAP, NEW_DAYS, normaliseSort, rankList, searchList, sortForBrowse } from "../utils/listRank.js";
import { readFileSync } from "node:fs";

const NOW = Date.parse("2026-12-06T00:00:00Z");
const day = 86_400_000;
const rows = [
  { name: "Kochi", order: 0, popular: 5, createdAt: NOW - 400 * day },
  { name: "Thodupuzha", order: 1, popular: 90, createdAt: NOW - 300 * day },
  { name: "Muttom", order: 2, popular: 40, createdAt: NOW - 200 * day },
  { name: "Idukki", order: 3, popular: 1, createdAt: NOW - 3 * day },
  { name: "Aluva", order: 4, popular: 40, createdAt: NOW - 10 * day, pinned: true },
];
const names = (l: any[]) => l.map((r) => r.name);

test("manual keeps the admin order, pinned rows first", () => {
  assert.deepEqual(names(rankList(rows, "manual", NOW)), ["Aluva", "Kochi", "Thodupuzha", "Muttom", "Idukki"]);
});
test("popular puts the most used first (ties keep the admin order)", () => {
  assert.deepEqual(names(rankList(rows, "popular", NOW)), ["Aluva", "Thodupuzha", "Muttom", "Kochi", "Idukki"]);
});
test("new puts the newest first", () => {
  assert.deepEqual(names(rankList(rows, "new", NOW)), ["Aluva", "Idukki", "Muttom", "Thodupuzha", "Kochi"]);
});
test("pinned rows stay in the admin's order among themselves", () => {
  const r = rankList([{ name: "B", order: 2, pinned: true }, { name: "A", order: 1, pinned: true }, { name: "C", order: 0 }], "popular", NOW);
  assert.deepEqual(names(r), ["A", "B", "C"]);
});
test("isNew is true only inside the new window", () => {
  const r = rankList(rows, "manual", NOW);
  assert.equal(r.find((x) => x.name === "Idukki")!.isNew, true);
  assert.equal(r.find((x) => x.name === "Aluva")!.isNew, true);
  assert.equal(r.find((x) => x.name === "Kochi")!.isNew, false);
  assert.equal(NEW_DAYS, 30);
  assert.equal(rankList([{ name: "X" }], "manual", NOW)[0].isNew, false); // no date: not new
});
test("bad input is tolerated", () => {
  assert.deepEqual(rankList([], "popular", NOW), []);
  assert.equal(normaliseSort("nonsense"), "manual");
  assert.equal(normaliseSort("popular"), "popular");
  assert.equal(normaliseSort(undefined), "manual");
  assert.equal(rankList([{ name: "A", createdAt: "garbage" as any }], "new", NOW)[0].isNew, false);
});
test("search: starts-with first, then word starts, then anywhere; keeps ranked order inside a group", () => {
  const list = [{ name: "Mobile Accessories" }, { name: "Smart Home" }, { name: "Mobile" }, { name: "Cosmobiles" }, { name: "Tablet" }];
  assert.deepEqual(names(searchList(list, "mob")), ["Mobile Accessories", "Mobile", "Cosmobiles"]);
  assert.deepEqual(names(searchList(list, "acc")), ["Mobile Accessories"]);
  assert.deepEqual(names(searchList(list, "  MOBILE  ")), ["Mobile Accessories", "Mobile", "Cosmobiles"]);
  assert.deepEqual(names(searchList(list, "zzz")), []);
});
test("search: empty text gives the first rows, limit is clamped", () => {
  const list = Array.from({ length: 80 }, (_, i) => ({ name: `Place ${i}` }));
  assert.equal(searchList(list, "").length, 12);
  assert.equal(searchList(list, "", 500).length, 50);
  assert.equal(searchList(list, "", -3).length, 12);
  assert.equal(searchList(list, "place", 5).length, 5);
});
test("search ignores accents and very long input", () => {
  assert.deepEqual(names(searchList([{ name: "Café" }, { name: "Cab" }], "cafe")), ["Café"]);
  assert.doesNotThrow(() => searchList([{ name: "A" }], "x".repeat(10_000)));
});
test("browse: az sorts, otherwise keeps the ranked order", () => {
  const l = [{ name: "b" }, { name: "A" }, { name: "c" }];
  assert.deepEqual(names(sortForBrowse(l, "az")), ["A", "b", "c"]);
  assert.deepEqual(names(sortForBrowse(l, "ranked")), ["b", "A", "c"]);
});
test("meta cap is bigger than any screen shows", () => assert.ok(META_CAP >= 50));

// the wiring (the database parts can't run here, so they are checked as source text)
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
test("models and settings know the new fields", () => {
  assert.match(src("models/Category.ts"), /pinned: \{ type: Boolean/);
  assert.match(src("models/Location.ts"), /pinned: \{ type: Boolean/);
  assert.match(src("utils/settings.ts"), /listSort: "manual"/);
  assert.match(src("utils/settings.ts"), /k === "listSort"/);
});
test("meta sends the capped lists and totals; search routes are mounted", () => {
  const m = src("controllers/meController.ts");
  assert.match(m, /categoriesTotal/); assert.match(m, /locationsTotal/); assert.match(m, /slice\(0, META_CAP\)/);
  const s = src("server.ts");
  assert.match(s, /\/api\/categories/); assert.match(s, /\/api\/locations/);
  assert.match(src("controllers/listController.ts"), /searchList/);
});
test("admin updates accept pinned", () => {
  assert.match(src("controllers/categoryController.ts"), /req\.body\.pinned/);
  assert.match(src("controllers/locationController.ts"), /req\.body\.pinned/);
});
