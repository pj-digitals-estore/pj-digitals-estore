// Turns map-service (Nominatim format) answers into the fields of an address. Pure; the network part is in geoController.

export type Place = { lat: number; lng: number; display: string; street: string; area: string; city: string; state: string; zipCode: string; country: string; candidates: string[] };

const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export const shapePlace = (row: any): Place | null => {
  if (!row || typeof row !== "object") return null;
  const lat = Number(row.lat), lng = Number(row.lon ?? row.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const a = row.address || {};
  const road = [s(a.house_number), s(a.road) || s(a.pedestrian) || s(a.footway)].filter(Boolean).join(" ");
  const area = s(a.neighbourhood) || s(a.suburb) || s(a.hamlet) || s(a.village);
  const street = [road, road ? s(a.neighbourhood) || s(a.suburb) : area].filter(Boolean).join(", ");
  const city = s(a.city) || s(a.town) || s(a.village) || s(a.municipality) || s(a.county) || s(a.state_district);
  const candidates = [a.suburb, a.neighbourhood, a.village, a.town, a.city, a.municipality, a.county, a.state_district].map(s).filter(Boolean);
  return {
    lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6,
    display: s(row.display_name), street, area, city, state: s(a.state), zipCode: s(a.postcode).replace(/\s/g, ""), country: s(a.country), candidates: [...new Set(candidates)],
  };
};

/** Rounded key so nearby taps share one cached answer (4 decimals is about 11 m). */
export const coordKey = (lat: number, lng: number) => `${lat.toFixed(4)},${lng.toFixed(4)}`;

export const validLatLng = (lat: unknown, lng: unknown): { lat: number; lng: number } | null => {
  if (lat === "" || lng === "" || lat == null || lng == null) return null;
  const a = Number(lat), b = Number(lng);
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a) > 90 || Math.abs(b) > 180 || (a === 0 && b === 0)) return null;
  return { lat: a, lng: b };
};

/** Small time-limited cache so repeated pin drops cost no outside calls. */
export class TtlCache<V> {
  private m = new Map<string, { v: V; at: number }>();
  constructor(private ttlMs: number, private max: number) {}
  get(k: string): V | undefined {
    const e = this.m.get(k);
    if (!e) return undefined;
    if (Date.now() - e.at > this.ttlMs) { this.m.delete(k); return undefined; }
    return e.v;
  }
  set(k: string, v: V) {
    if (this.m.size >= this.max) this.m.delete(this.m.keys().next().value as string); // oldest first
    this.m.set(k, { v, at: Date.now() });
  }
}
