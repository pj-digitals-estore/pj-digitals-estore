import { Request, Response } from "express";
import { resolveLocation } from "../utils/locations.js";
import { Place, TtlCache, coordKey, shapePlace, validLatLng } from "../utils/geocode.js";

/**
 * Address lookups for the map picker. The browser never talks to the map service directly: the server does,
 * identifies itself, keeps one request per second (the public Nominatim rule) and caches answers for a day.
 *  GEOCODER_URL    default https://nominatim.openstreetmap.org  (any Nominatim-compatible service)
 *  GEOCODER_EMAIL  contact address sent in the User-Agent; the public service asks for one
 *  GEOCODER_COUNTRIES  comma list of country codes to prefer in search, default "in"
 */
const base = () => (process.env.GEOCODER_URL || "https://nominatim.openstreetmap.org").replace(/\/+$/, "");
const agent = () => `estore-address-lookup/1.0 (${process.env.GEOCODER_EMAIL || "no-contact-set"})`;
const reverseCache = new TtlCache<Place | null>(24 * 3600e3, 3000);
const searchCache = new TtlCache<Place[]>(6 * 3600e3, 1000);

let chain: Promise<unknown> = Promise.resolve();
const turn = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = chain.then(fn, fn);
  chain = run.then(() => new Promise((r) => setTimeout(r, 1100)), () => new Promise((r) => setTimeout(r, 1100)));
  return run;
};

const fetchJson = async (path: string) => {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 7000);
  try {
    const r = await fetch(`${base()}${path}`, { headers: { "User-Agent": agent(), Accept: "application/json", "Accept-Language": "en" }, signal: ctl.signal });
    if (!r.ok) throw new Error(`geocoder answered ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
};

const withArea = async (p: Place) => {
  let area: string | null = null;
  for (const c of p.candidates) { area = await resolveLocation(c); if (area) break; }
  return { ...p, area: undefined, locality: p.area, serviceArea: area };
};

const unavailable = (res: Response, e: unknown) => {
  console.error("geocoder failed:", (e as Error).message);
  res.status(502).json({ success: false, message: "Address lookup is not available right now. Please type the address.", fallback: true });
};

// GET /api/geo/reverse?lat=&lng=
export const reverse = async (req: Request, res: Response) => {
  const pt = validLatLng(req.query.lat, req.query.lng);
  if (!pt) return res.status(400).json({ success: false, message: "Send a valid lat and lng" });
  try {
    const key = coordKey(pt.lat, pt.lng);
    let place = reverseCache.get(key);
    if (place === undefined) {
      const row = await turn(() => fetchJson(`/reverse?format=jsonv2&addressdetails=1&zoom=18&lat=${pt.lat}&lon=${pt.lng}`));
      place = row?.error ? null : shapePlace(row);
      reverseCache.set(key, place);
    }
    if (!place) return res.json({ success: true, data: null });
    res.json({ success: true, data: await withArea(place) });
  } catch (e) { unavailable(res, e); }
};

// GET /api/geo/search?q=
export const search = async (req: Request, res: Response) => {
  const q = String(req.query.q || "").trim().slice(0, 120);
  if (q.length < 3) return res.status(400).json({ success: false, message: "Type at least 3 letters" });
  try {
    const key = q.toLowerCase();
    let places = searchCache.get(key);
    if (!places) {
      const cc = (process.env.GEOCODER_COUNTRIES || "in").replace(/\s/g, "");
      const rows = await turn(() => fetchJson(`/search?format=jsonv2&addressdetails=1&limit=5${cc ? `&countrycodes=${encodeURIComponent(cc)}` : ""}&q=${encodeURIComponent(q)}`));
      places = (Array.isArray(rows) ? rows : []).map(shapePlace).filter(Boolean) as Place[];
      searchCache.set(key, places);
    }
    res.json({ success: true, data: await Promise.all(places.map(withArea)) });
  } catch (e) { unavailable(res, e); }
};
