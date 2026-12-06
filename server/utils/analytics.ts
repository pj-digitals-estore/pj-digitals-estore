// Consent-based visitor analytics: what the browser may send, and how it is cleaned before it is stored.
// Pure (no database), so it is easy to test. The storefront only sends events after the visitor says yes.
//
// What is NOT collected: IP address, user agent, account or email, phone, address, cart contents beyond a product id,
// payment details, fingerprints. The visitor id is a random value the browser makes up; it is not linked to a login.

export type Kind = "str" | "q" | "int" | "num" | "id" | "path";
export const EVENT_SPECS: Record<string, Record<string, [Kind, number?]>> = {
  page_view: { path: ["path", 120], category: ["str", 40], location: ["str", 40], ref: ["str", 60] },
  search: { q: ["q", 60], results: ["int"], category: ["str", 40] },
  product_view: { id: ["id"], name: ["str", 80], category: ["str", 40], price: ["num"] },
  add_to_cart: { id: ["id"], name: ["str", 80], category: ["str", 40], price: ["num"], qty: ["int"] },
  begin_checkout: { items: ["int"], value: ["num"] },
  purchase: { value: ["num"], items: ["int"], method: ["str", 20] },
};
export const EVENT_NAMES = Object.keys(EVENT_SPECS);
export const DEVICES = ["mobile", "tablet", "desktop"] as const;
export const MAX_BATCH = 25;
export const ID_RE = /^[A-Za-z0-9-]{16,40}$/;

const CONTROL = new RegExp("[\\u0000-\\u001f\\u007f\\u2028\\u2029]", "g");
const clean = (v: unknown, max: number) => String(v ?? "").replace(CONTROL, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** A search phrase with anything personal removed: emails, long digit runs (phones, cards, PINs), URLs. Empty when nothing is left. */
export const scrubQuery = (raw: unknown, max = 60): string => {
  let s = clean(raw, 200).toLowerCase();
  s = s.replace(/https?:\/\/\S+/g, " ").replace(/\S+@\S+/g, " ").replace(/\+?\d[\d\s\-().]{5,}\d/g, " ").replace(/\d{6,}/g, " ");
  return s.replace(/\s+/g, " ").trim().slice(0, max);
};

/** A page path with no query or hash, and ids replaced, so "/product/65f…" counts as one page. Private pages are refused (""). */
export const PRIVATE_PREFIXES = ["/admin", "/workspace", "/account", "/orders", "/notifications", "/support", "/partner", "/cart", "/checkout", "/order-success"];
export const normPath = (raw: unknown): string => {
  let p = clean(raw, 200).split(/[?#]/)[0];
  if (!p.startsWith("/")) return "";
  p = p.replace(/\/[0-9a-f]{24}(?=\/|$)/gi, "/:id").replace(/\/+$/, "") || "/";
  if (PRIVATE_PREFIXES.some((x) => p === x || p.startsWith(`${x}/`))) return "";
  return p.slice(0, 120);
};

/** "https://www.google.com/search?q=x" -> "google.com". Same-site and unparsable values give "". */
export const refHost = (raw: unknown, ownHost = ""): string => {
  try {
    const h = new URL(String(raw)).hostname.replace(/^www\./, "").toLowerCase();
    return h && h !== ownHost.replace(/^www\./, "").toLowerCase() ? h.slice(0, 60) : "";
  } catch { return ""; }
};

const num = (v: unknown, lo: number, hi: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null; };

const cleanProps = (name: string, raw: any) => {
  const spec = EVENT_SPECS[name];
  const out: Record<string, string | number> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [key, [kind, max]] of Object.entries(spec)) {
    const v = raw[key];
    if (v === undefined || v === null || v === "") continue;
    if (kind === "str") { const s = clean(v, max ?? 40); if (s) out[key] = s; }
    else if (kind === "q") { const s = scrubQuery(v, max ?? 60); if (s) out[key] = s; }
    else if (kind === "path") { const s = normPath(v); if (s) out[key] = s; }
    else if (kind === "id") { const s = clean(v, 24); if (/^[A-Za-z0-9_-]{1,24}$/.test(s)) out[key] = s; }
    else if (kind === "int") { const n = num(v, 0, 1_000_000); if (n !== null) out[key] = Math.floor(n); }
    else if (kind === "num") { const n = num(v, 0, 100_000_000); if (n !== null) out[key] = Math.round(n * 100) / 100; }
  }
  return out;
};

export type CleanEvent = { name: string; at: Date; props: Record<string, string | number> };
export type CleanBatch = { vid: string; sid: string; device: string; events: CleanEvent[] };

/**
 * Turns what a browser posted into rows that are safe to store. Returns null when the ids are missing or malformed.
 * Unknown events and props are dropped, text is clamped, timestamps outside "the last day to 5 minutes ahead" become server time,
 * and a page_view of a private page is dropped altogether.
 */
export function cleanBatch(body: any, now: number = Date.now()): CleanBatch | null {
  if (!body || typeof body !== "object") return null;
  const vid = String(body.vid ?? ""), sid = String(body.sid ?? "");
  if (!ID_RE.test(vid) || !ID_RE.test(sid)) return null;
  const device = (DEVICES as readonly string[]).includes(body.device) ? String(body.device) : "unknown";
  const list: any[] = Array.isArray(body.events) ? body.events.slice(0, MAX_BATCH) : [];
  const events: CleanEvent[] = [];
  for (const e of list) {
    const name = String(e?.n ?? "");
    if (!EVENT_SPECS[name]) continue;
    const props = cleanProps(name, e?.p);
    if (name === "page_view" && !props.path) continue; // private or malformed page
    if (name === "search" && !props.q) continue; // nothing left after removing personal text
    if ((name === "product_view" || name === "add_to_cart") && !props.id) continue;
    const t = Number(e?.t);
    const at = Number.isFinite(t) && t >= now - 86_400_000 && t <= now + 300_000 ? t : now;
    events.push({ name, at: new Date(at), props });
  }
  return { vid, sid, device, events };
}

/** One CSV cell that a spreadsheet will not run as a formula (search text is typed by strangers). */
export const safeCell = (v: unknown): string => {
  const s = v instanceof Date ? v.toISOString() : v === undefined || v === null ? "" : String(v);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
};
