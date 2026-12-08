import test from "node:test";
import assert from "node:assert/strict";
// @ts-ignore plain ES module script
import { runSmoke } from "../scripts/smoke.mjs";

const reply = (status: number, body: any = {}) => ({ status, json: async () => body, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
const healthySite = (url: string) => {
  const p = new URL(url).pathname;
  if (p === "/health") return reply(200, { ok: true });
  if (p === "/api/meta") return reply(200, { data: {} });
  if (p === "/api/products") return reply(200, { data: [{}] });
  if (p === "/api/categories" || p === "/api/locations") return reply(200, { data: [] });
  if (p === "/api/push/key") return reply(200, { data: { enabled: false, key: "" } });
  if (p === "/api/orders" || p === "/api/admin/stats") return reply(401);
  if (p === "/seo/sitemap.xml") return reply(200, "<urlset></urlset>");
  if (p === "/") return reply(200, '<div id="root"></div>');
  return reply(200, "x");
};

test("a healthy site passes every check", async () => {
  const res = await runSmoke("https://api.x", "https://site.x", (async (u: string) => healthySite(u)) as any);
  assert.ok(res.length >= 12);
  assert.deepEqual(res.filter((r: any) => !r.ok), []);
});
test("a down database, an open admin route and a missing app root are each reported", async () => {
  const broken = (async (u: string) => {
    const p = new URL(u).pathname;
    if (p === "/health") return reply(503);
    if (p === "/api/admin/stats") return reply(200, {});
    if (p === "/") return reply(200, "<html>nginx default</html>");
    return healthySite(u);
  }) as any;
  const failed = (await runSmoke("https://api.x", "https://site.x", broken)).filter((r: any) => !r.ok).map((r: any) => r.name);
  assert.deepEqual(failed, ["API health (API and database)", "Admin needs sign-in", "Website home page"]);
});
test("a network error is a failed check, not a crash", async () => {
  const res = await runSmoke("https://api.x", undefined, (async () => { throw new Error("connection refused"); }) as any);
  assert.ok(res.every((r: any) => !r.ok && /refused/.test(r.note)));
});
