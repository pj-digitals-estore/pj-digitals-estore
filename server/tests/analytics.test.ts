import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EVENT_NAMES, MAX_BATCH, cleanBatch, normPath, refHost, safeCell, scrubQuery } from "../utils/analytics.js";
import { shapeSummary, summaryPipeline } from "../utils/analyticsReport.js";

const NOW = Date.parse("2026-12-06T10:00:00Z");
const ids = { vid: "a1b2c3d4-e5f6-7890-abcd-ef1234567890", sid: "s1b2c3d4-e5f6-7890-abcd-ef1234567890" };
const batch = (events: any[], extra: any = {}) => cleanBatch({ ...ids, device: "mobile", events, ...extra }, NOW)!;

test("search text loses emails, phone numbers, long digits and links", () => {
  assert.equal(scrubQuery("Redmi Note 13"), "redmi note 13");
  assert.equal(scrubQuery("ring me 98765 43210 now"), "ring me now");
  assert.equal(scrubQuery("anil@example.com charger"), "charger");
  assert.equal(scrubQuery("1234567890123456"), "");
  assert.equal(scrubQuery("see https://x.com/a?b=1 phone"), "see phone");
  assert.equal(scrubQuery("  A   B  "), "a b");
  assert.equal(scrubQuery("x".repeat(500)).length, 60);
  assert.equal(scrubQuery(undefined), "");
});
test("paths: no query, ids replaced, private pages refused", () => {
  assert.equal(normPath("/shop?search=phone#x"), "/shop");
  assert.equal(normPath("/product/65f0a1b2c3d4e5f6a7b8c9d0"), "/product/:id");
  assert.equal(normPath("/"), "/");
  assert.equal(normPath("/shop/"), "/shop");
  for (const p of ["/admin", "/admin/orders", "/account", "/orders/123", "/checkout", "/cart", "/support", "/order-success"]) assert.equal(normPath(p), "", p);
  assert.equal(normPath("shop"), "");
  assert.equal(normPath("/administrator"), "/administrator"); // only whole prefixes are private
});
test("referrer keeps the host only and ignores the site itself", () => {
  assert.equal(refHost("https://www.google.com/search?q=secret"), "google.com");
  assert.equal(refHost("https://nbyme.com/shop", "nbyme.com"), "");
  assert.equal(refHost("https://www.nbyme.com/", "nbyme.com"), "");
  assert.equal(refHost("not a url"), "");
});
test("bad ids or bodies are refused", () => {
  assert.equal(cleanBatch(null), null);
  assert.equal(cleanBatch({ vid: "short", sid: ids.sid, events: [] }), null);
  assert.equal(cleanBatch({ vid: ids.vid, sid: "has spaces and symbols !!", events: [] }), null);
  assert.equal(cleanBatch("string"), null);
});
test("unknown events and props are dropped; values are clamped", () => {
  const b = batch([
    { n: "page_view", t: NOW, p: { path: "/shop?x=1", category: "Mobile", email: "a@b.c", evil: "<script>" } },
    { n: "hack", p: {} },
    { n: "add_to_cart", t: NOW, p: { id: "65f0a1b2c3d4e5f6a7b8c9d0", name: "x".repeat(300), price: "1999.456", qty: -4, extra: 1 } },
  ]);
  assert.equal(b.events.length, 2);
  assert.deepEqual(b.events[0].props, { path: "/shop", category: "Mobile" });
  assert.equal((b.events[1].props.name as string).length, 80);
  assert.equal(b.events[1].props.price, 1999.46);
  assert.equal(b.events[1].props.qty, 0);
  assert.ok(!("extra" in b.events[1].props));
});
test("events with nothing useful left are dropped", () => {
  const b = batch([
    { n: "page_view", p: { path: "/account" } },
    { n: "page_view", p: {} },
    { n: "search", p: { q: "9876543210", results: 3 } },
    { n: "product_view", p: { name: "no id" } },
    { n: "search", p: { q: "charger", results: 0 } },
  ]);
  assert.deepEqual(b.events.map((e) => e.name), ["search"]);
  assert.equal(b.events[0].props.results, 0);
});
test("timestamps: kept when sensible, otherwise server time", () => {
  const b = batch([{ n: "search", t: NOW - 5000, p: { q: "a1" } }, { n: "search", t: NOW - 3 * 86_400_000, p: { q: "a2" } }, { n: "search", t: NOW + 3_600_000, p: { q: "a3" } }, { n: "search", t: "x", p: { q: "a4" } }]);
  assert.deepEqual(b.events.map((e) => e.at.getTime()), [NOW - 5000, NOW, NOW, NOW]);
});
test("batch size is capped, device is one of a few values", () => {
  const many = Array.from({ length: 100 }, () => ({ n: "search", p: { q: "tv" } }));
  assert.equal(batch(many).events.length, MAX_BATCH);
  assert.equal(batch([], { device: "fridge" }).device, "unknown");
  assert.equal(batch([], { device: "desktop" }).device, "desktop");
});
test("csv cells that look like formulas are neutralised", () => {
  assert.equal(safeCell("=HYPERLINK(1)"), "'=HYPERLINK(1)");
  assert.equal(safeCell("+91"), "'+91");
  assert.equal(safeCell("@x"), "'@x");
  assert.equal(safeCell("-1+1"), "'-1+1");
  assert.equal(safeCell("tv"), "tv");
  assert.equal(safeCell(undefined), "");
  assert.equal(safeCell(0), "0");
});

test("summary: fills missing days, computes the funnel and rates", () => {
  const s = shapeSummary({
    visitors: [{ n: 40 }], sessions: [{ n: 50 }], views: [{ n: 300 }],
    daily: [{ _id: "2026-12-06", visitors: 10, views: 80 }, { _id: "2026-12-04", visitors: 5, views: 20 }],
    hours: [{ _id: 14, n: 70 }],
    devices: [{ _id: "mobile", n: 40 }, { _id: "desktop", n: 10 }],
    referrers: [{ _id: "google.com", n: 9 }], categories: [{ _id: "Mobile", n: 12 }], locations: [],
    searches: [{ _id: "charger", n: 7, empty: 2 }, { _id: null, n: 1 }], noResults: [{ _id: "iphone", n: 3 }],
    products: [{ _id: "p1", name: "Redmi", views: 20, carts: 5 }, { _id: null, views: 9, carts: 0 }],
    funnel: [{ sessions: 50, product: 30, cart: 10, checkout: 5, purchase: 2 }],
    revenue: [{ orders: 2, value: 4000.456 }],
  }, 4, NOW);
  assert.deepEqual(s.daily.map((d) => d.date), ["2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
  assert.deepEqual(s.daily.map((d) => d.views), [0, 20, 0, 80]);
  assert.equal(s.hours.length, 24); assert.equal(s.hours[14].views, 70); assert.equal(s.hours[3].views, 0);
  assert.deepEqual(s.funnel.map((x) => x.sessions), [50, 30, 10, 5, 2]);
  assert.equal(s.funnel[2].ofPrev, 33.3); assert.equal(s.funnel[4].ofAll, 4);
  assert.equal(s.conversion, 4); assert.equal(s.revenue, 4000.46);
  assert.equal(s.devices[0].pct, 80);
  assert.deepEqual(s.searches, [{ name: "charger", n: 7, empty: 2 }]);
  assert.equal(s.products.length, 1); assert.equal(s.products[0].cartRate, 25);
});
test("summary survives an empty database", () => {
  const s = shapeSummary(undefined, 7, NOW);
  assert.equal(s.visitors, 0); assert.equal(s.conversion, 0); assert.equal(s.daily.length, 7);
  assert.ok(s.funnel.every((x) => x.sessions === 0 && x.ofAll === 0));
  assert.doesNotThrow(() => shapeSummary({ funnel: [], revenue: [] }, 1, NOW));
});
test("the query is one $match then one $facet with every part the page needs", () => {
  const p = summaryPipeline(new Date(NOW));
  assert.equal(p.length, 2); assert.ok(p[0].$match.at.$gte); 
  for (const k of ["visitors", "sessions", "views", "daily", "hours", "devices", "referrers", "categories", "locations", "searches", "noResults", "products", "funnel", "revenue"]) assert.ok(k in p[1].$facet, k);
});

const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
test("wiring: routes, limiter, switch, retention, no personal fields", () => {
  const s = src("server.ts");
  assert.match(s, /\/api\/analytics", analyticsLimiter/);
  assert.match(src("routes/adminRoutes.ts"), /analytics\/summary/);
  assert.match(src("utils/settings.ts"), /analyticsEnabled: true/);
  assert.match(src("controllers/meController.ts"), /analytics: \{ enabled/);
  const m = src("models/AnalyticsEvent.ts");
  assert.match(m, /expireAfterSeconds/);
  assert.doesNotMatch(m, /\b(ip|userAgent|user|email|phone)\b\s*:/i);
  assert.match(src("controllers/analyticsController.ts"), /analyticsEnabled === false/);
  assert.ok(EVENT_NAMES.length >= 6);
});
