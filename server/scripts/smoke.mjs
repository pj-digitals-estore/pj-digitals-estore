// A quick check that a running site answers the way it should, with no login and no side effects.
//   node scripts/smoke.mjs https://api.nbyme.com https://nbyme.com
// Exit code 0 = all good, 1 = something failed (each line says what).
export async function runSmoke(api, site, fetchImpl = fetch) {
  const results = [];
  const check = async (name, fn) => {
    try { const note = await fn(); results.push({ name, ok: true, note: note || "" }); }
    catch (e) { results.push({ name, ok: false, note: e.message }); }
  };
  const get = async (base, path, init) => { const r = await fetchImpl(base + path, { signal: AbortSignal.timeout(10000), ...init }); return r; };
  const need = (cond, msg) => { if (!cond) throw new Error(msg); };

  await check("API health (API and database)", async () => { const r = await get(api, "/health"); need(r.status === 200, `status ${r.status}`); });
  await check("Store settings (/api/meta)", async () => {
    const r = await get(api, "/api/meta"); need(r.status === 200, `status ${r.status}`);
    const j = await r.json(); need(j && typeof j === "object" && (j.data || j.categories), "unexpected shape");
  });
  await check("Products list", async () => { const r = await get(api, "/api/products?limit=1"); need(r.status === 200, `status ${r.status}`); const j = await r.json(); need(Array.isArray(j.data), "no data array"); return `${j.data.length} returned`; });
  await check("Categories search", async () => { const r = await get(api, "/api/categories?limit=1"); need(r.status === 200, `status ${r.status}`); });
  await check("Locations search", async () => { const r = await get(api, "/api/locations?limit=1"); need(r.status === 200, `status ${r.status}`); });
  await check("Device alert key", async () => { const r = await get(api, "/api/push/key"); need(r.status === 200, `status ${r.status}`); const j = await r.json(); return j.data?.enabled ? "alerts on" : "alerts not set up (no VAPID keys)"; });
  await check("Private data needs sign-in", async () => { const r = await get(api, "/api/orders"); need(r.status === 401 || r.status === 403, `expected 401/403, got ${r.status}`); });
  await check("Admin needs sign-in", async () => { const r = await get(api, "/api/admin/stats"); need(r.status === 401 || r.status === 403, `expected 401/403, got ${r.status}`); });
  await check("Sitemap", async () => { const r = await get(api, "/seo/sitemap.xml"); need(r.status === 200, `status ${r.status}`); need((await r.text()).includes("<urlset"), "not a sitemap"); });
  if (site) {
    await check("Website home page", async () => { const r = await get(site, "/"); need(r.status === 200, `status ${r.status}`); need((await r.text()).includes('id="root"'), "no app root in the page"); });
    await check("Website app route falls back to the app", async () => { const r = await get(site, "/orders"); need(r.status === 200, `status ${r.status}`); });
    await check("Service worker file", async () => { const r = await get(site, "/sw.js"); need(r.status === 200, `status ${r.status}`); });
    await check("Web app manifest", async () => { const r = await get(site, "/manifest.webmanifest"); need(r.status === 200, `status ${r.status}`); });
  }
  return results;
}

import { pathToFileURL } from "node:url";
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [api, site] = process.argv.slice(2);
  if (!api) { console.error("usage: node scripts/smoke.mjs <api url> [site url]"); process.exit(2); }
  const res = await runSmoke(api.replace(/\/$/, ""), site && site.replace(/\/$/, ""));
  for (const r of res) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.note ? `  (${r.note})` : ""}`);
  const failed = res.filter((r) => !r.ok).length;
  console.log(failed ? `\n${failed} of ${res.length} checks failed` : `\nAll ${res.length} checks passed`);
  process.exit(failed ? 1 : 0);
}
