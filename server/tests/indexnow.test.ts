import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ENDPOINT, KEY_RE, MAX_BATCH, createIndexNow, explain, type FetchLike } from "../utils/indexnow.js";

const SITE = "https://nbyme.com";
const KEY = "abcdef0123456789abcdef0123456789";
const MIN = 60_000;
const page = (n: number | string) => `${SITE}/product/p-${n}`;

/** A queue wired to a fake clock, fake timer and fake search engine. No network. */
function rig(opts: { key?: string; answers?: Array<number | Error> } = {}) {
  const calls: { url: string; body: any; headers: Record<string, string> }[] = [];
  const answers = [...(opts.answers ?? [])];
  const timers: { fn: () => void; ms: number }[] = [];
  const clock = { t: 1_000_000 };
  const fetchFn: FetchLike = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), headers: init.headers });
    const a = answers.length ? answers.shift()! : 200;
    if (a instanceof Error) throw a;
    return { status: a };
  };
  const logs: string[] = [];
  const q = createIndexNow({ key: () => opts.key ?? KEY, site: () => SITE, fetchFn, now: () => clock.t, schedule: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, log: (m) => logs.push(m) });
  return { q, calls, timers, clock, logs };
}

test("a key must be 8 to 128 letters, digits or dashes (the protocol)", () => {
  for (const ok of ["abcdefgh", "a".repeat(128), "AbC-123-xyz", KEY]) assert.ok(KEY_RE.test(ok), ok);
  for (const bad of ["abcdefg", "a".repeat(129), "has space1", "under_score", "dot.dot.dot", "ключ-ключ-ключ", ""]) assert.ok(!KEY_RE.test(bad), bad);
});

test("with no key it is off: nothing is queued and nothing is ever sent", async () => {
  const { q, calls, timers } = rig({ key: "" });
  assert.equal(q.notify(page(1)), 0);
  await q.flush();
  assert.equal(calls.length, 0); assert.equal(timers.length, 0);
  assert.equal(q.status().enabled, false);
  assert.match((await q.submitAll([page(1)])).message, /INDEXNOW_KEY/);
});

test("only addresses on your own website are accepted, and each once", () => {
  const { q } = rig();
  assert.equal(q.notify([page(1), page(1), page(2), "https://evil.example/x", "not a url", "ftp://nbyme.com/x", `${SITE}.evil.example/x`, "" as any, 5 as any]), 2);
  assert.deepEqual(q._pending().sort(), [page(1), page(2)]);
  assert.equal(q.status().dropped, 6);
  assert.equal(q.notify(`${SITE}/${"x".repeat(2100)}`), 0); // too long to be a real address
});

test("changes are batched: one timer, one request, the exact body the protocol asks for", async () => {
  const { q, calls, timers } = rig();
  q.notify(page(1)); q.notify(page(2)); q.notify(page(3));
  assert.equal(timers.length, 1, "one timer however many changes");
  assert.equal(timers[0].ms, 30_000);
  assert.equal(calls.length, 0, "nothing is sent before the timer fires");
  await q.flush();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, ENDPOINT);
  assert.equal(calls[0].headers["Content-Type"], "application/json; charset=utf-8");
  assert.deepEqual(calls[0].body, { host: "nbyme.com", key: KEY, keyLocation: `${SITE}/${KEY}.txt`, urlList: [page(1), page(2), page(3)] });
  assert.deepEqual(q._pending(), []);
  assert.equal(q.status().sentTotal, 3);
});

test("the same page is sent at most once per 10 minutes, but its last change is never lost", async () => {
  const { q, calls, clock, timers } = rig();
  q.notify(page(1)); await q.flush(); assert.equal(calls.length, 1);
  clock.t += 2 * MIN; q.notify(page(1));                 // changed again, too soon
  await q.flush(); assert.equal(calls.length, 1, "held back during the cool-down");
  assert.deepEqual(q._pending(), [page(1)], "and still waiting");
  assert.ok(timers.length >= 1, "a timer is armed so the held page is retried");
  clock.t += 9 * MIN; await q.flush();
  assert.equal(calls.length, 2, "sent once the cool-down is over");
  assert.deepEqual(q._pending(), []);
});

test("a page held back does not hold up other pages in the same batch", async () => {
  const { q, calls, clock } = rig();
  q.notify(page(1)); await q.flush();
  clock.t += MIN; q.notify([page(1), page(2)]); await q.flush();
  assert.deepEqual(calls[1].body.urlList, [page(2)]);
  assert.deepEqual(q._pending(), [page(1)]);
});

test("no request carries more than 10,000 addresses", async () => {
  const { q, calls } = rig();
  q.notify(Array.from({ length: 25_000 }, (_, i) => page(i)));
  await q.flush();
  assert.equal(calls[0].body.urlList.length, MAX_BATCH);
  assert.equal(q._pending().length, 15_000);
});

test("the queue has a ceiling so a runaway import cannot eat memory", () => {
  const { q } = rig();
  q.notify(Array.from({ length: 50_000 }, (_, i) => page(i)));
  assert.equal(q.notify([page("extra1"), page("extra2")]), 0);
  assert.equal(q._pending().length, 50_000);
  assert.ok(q.status().dropped >= 2);
});

test("202 (key still being checked) counts as sent and says so", async () => {
  const { q } = rig({ answers: [202] });
  q.notify(page(1)); await q.flush();
  assert.deepEqual(q._pending(), []);
  assert.match(q.status().last!.note, /still checking the key/);
});

test("429: keeps the pages, waits 15 minutes, then tries again by itself", async () => {
  const { q, calls, clock } = rig({ answers: [429, 200] });
  q.notify(page(1)); await q.flush();
  assert.deepEqual(q._pending(), [page(1)]);
  assert.match(q.status().lastError, /429/);
  assert.ok(q.status().retryAt);
  clock.t += 5 * MIN; await q.flush(); assert.equal(calls.length, 1, "still waiting");
  clock.t += 11 * MIN; await q.flush(); assert.equal(calls.length, 2);
  assert.deepEqual(q._pending(), []);
  assert.equal(q.status().lastError, "");
  assert.equal(q.status().retryAt, null);
});

test("403: keeps the pages and tells you which file to check", async () => {
  const { q, clock, calls } = rig({ answers: [403, 200] });
  q.notify(page(1)); await q.flush();
  assert.match(q.status().lastError, new RegExp(`${SITE}/${KEY}\\.txt`));
  assert.deepEqual(q._pending(), [page(1)]);
  clock.t += 20 * MIN; await q.flush(); assert.equal(calls.length, 1, "403 waits 30 minutes");
  clock.t += 11 * MIN; await q.flush(); assert.equal(calls.length, 2);
});

test("400 and 422: the pages are dropped because trying again cannot help", async () => {
  for (const code of [400, 422]) {
    const { q, calls, clock } = rig({ answers: [code] });
    q.notify(page(1)); await q.flush();
    assert.deepEqual(q._pending(), [], String(code));
    clock.t += 5 * MIN; await q.flush(); assert.equal(calls.length, 1);
  }
});

test("a network failure never throws; the pages wait and retry with growing delays", async () => {
  const { q, clock, calls } = rig({ answers: [new Error("ECONNRESET"), new Error("ECONNRESET"), 200] });
  q.notify(page(1));
  await assert.doesNotReject(q.flush());
  assert.match(q.status().lastError, /ECONNRESET/);
  clock.t += 5 * MIN + 1; await q.flush();        // second failure: delay doubles to 10 minutes
  clock.t += 6 * MIN; await q.flush(); assert.equal(calls.length, 2, "still inside the longer wait");
  clock.t += 5 * MIN; await q.flush(); assert.equal(calls.length, 3);
  assert.deepEqual(q._pending(), []);
});

test("two flushes at once send once", async () => {
  const { q, calls } = rig();
  q.notify(page(1));
  await Promise.all([q.flush(), q.flush(), q.flush()]);
  assert.equal(calls.length, 1);
});

test("submit all: splits into 10,000s, then refuses a second go for an hour", async () => {
  const { q, calls, clock } = rig();
  const all = Array.from({ length: 10_001 }, (_, i) => page(i));
  const r = await q.submitAll(all);
  assert.equal(r.ok, true); assert.equal(r.sent, 10_001); assert.equal(r.batches, 2);
  assert.deepEqual(calls.map((c) => c.body.urlList.length), [10_000, 1]);
  const again = await q.submitAll(all);
  assert.equal(again.ok, false); assert.match(again.message, /wait about \d+ more minute/);
  assert.equal(calls.length, 2);
  assert.ok(q.status().allAgainAt);
  clock.t += 61 * MIN;
  assert.equal((await q.submitAll([page(1)])).ok, true);
});

test("submit all: duplicates and foreign addresses are removed first; an empty list is refused", async () => {
  const { q, calls } = rig();
  assert.equal((await q.submitAll([])).ok, false);
  assert.equal((await q.submitAll(["https://other.example/x"])).ok, false);
  const r = await q.submitAll([page(1), page(1), "https://other.example/x", page(2)]);
  assert.equal(r.sent, 2); assert.deepEqual(calls[0].body.urlList, [page(1), page(2)]);
});

test("submit all: a failure is reported, the hour lock is NOT set, and the pages already queued are not forgotten", async () => {
  const { q, calls } = rig({ answers: [403, 200] });
  q.notify(page(9));
  const r = await q.submitAll([page(1), page(2)]);
  assert.equal(r.ok, false); assert.equal(r.status, 403); assert.match(r.message, /403/);
  assert.equal(q.status().allAgainAt, null, "so the person can fix the key and press the button again");
  assert.ok(q._pending().includes(page(9)));
  assert.equal(calls.length, 1);
});

test("submit all marks pages as sent so the queue does not send them again straight away", async () => {
  const { q, calls, clock } = rig();
  await q.submitAll([page(1), page(2)]);
  clock.t += MIN; q.notify(page(1)); await q.flush();
  assert.equal(calls.length, 1, "page 1 was just sent by the bulk submit");
});

test("the explanations say what to do", () => {
  assert.match(explain(403, SITE, KEY), /Open https:\/\/nbyme\.com\/abcdef.*\.txt/);
  assert.match(explain(429, SITE, KEY), /try again later by itself/);
  assert.match(explain(503, SITE, KEY), /503/);
  assert.match(explain(422, SITE, KEY), /start with your own website/);
});

// ------------------------------------------------------------------ wiring (read as text: the sandbox has no database driver)
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("every place a page appears, changes or disappears tells the queue", () => {
  const prod = src("controllers/productController.ts");
  assert.equal((prod.match(/notifyProduct\(product\)/g) || []).length, 3, "create, update, delete");
  const del = prod.slice(prod.indexOf("export const deleteProduct"));
  assert.match(del, /findByIdAndDelete[\s\S]*notifyProduct\(product\)/, "delete tells it after the product is gone");
  const inv = src("controllers/inventoryController.ts");
  assert.equal((inv.match(/notifyProduct\(p\)/g) || []).length, 2, "CSV import: create and update");
  const shop = src("controllers/shopController.ts");
  assert.match(shop, /status === "approved"\) notifyShop/, "an unapproved shop sends nothing");
  const adm = src("controllers/adminManageController.ts");
  assert.equal((adm.match(/notifyShop\(shop\._id\)/g) || []).length, 2, "admin create and edit");
});

test("the key file and the admin pages are routed, and the sitemap and 'send all' share one page list", () => {
  assert.match(src("server.ts"), /app\.get\("\/seo\/indexnow-key\/:file", shareLimiter, indexNowKeyFile\)/);
  const adm = src("routes/adminRoutes.ts");
  assert.match(adm, /AdminRouter\.get\("\/indexnow", adminIndexNowStatus\)/);
  assert.match(adm, /AdminRouter\.post\("\/indexnow\/submit-all", adminIndexNowSubmitAll\)/);
  const seo = src("controllers/seoController.ts");
  assert.match(seo, /export const siteEntries/);
  assert.match(seo, /sitemapXml\(await siteEntries\(\)\)/);
  assert.match(src("controllers/indexnowController.ts"), /siteEntries\(\)/);
});

test("the admin routes sit behind the admin login (they are in the admin router)", () => {
  const adm = src("routes/adminRoutes.ts");
  assert.match(adm, /AdminRouter\.use\(\s*protect/);
});

test("a search-engine ping can never break a shop action", () => {
  const svc = src("utils/indexnowService.ts");
  assert.equal((svc.match(/try \{/g) || []).length >= 2, true);
  assert.match(svc, /catch \{ \/\* a search-engine ping must never break a shop action \*\/ \}/);
});
