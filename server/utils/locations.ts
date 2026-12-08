import Location from "../models/Location.js";
import Shop from "../models/Shop.js";
import Address from "../models/Address.js";
import DeliveryPartner from "../models/DeliveryPartner.js";
import { SERVICE_LOCATIONS } from "../types/index.js";
import { getSettings } from "./settings.js";
import { RankedRow, normaliseSort, rankList } from "./listRank.js";
import { ruleFor } from "./deliveryPricing.js";
import { cleanLocationName, locationKey, matchLocations } from "./locationNames.js";

export { cleanLocationName, locationKey, locationNameProblem, matchLocations } from "./locationNames.js";

let cache: { at: number; names: string[]; ranked: RankedRow[] } | null = null;
const TTL_MS = 30_000;
export const invalidateLocations = () => { cache = null; };

// shops + saved addresses per location: the "popular" measure. Counted at most every 10 minutes.
let pop: { at: number; counts: Map<string, number> } | null = null;
const popularity = async () => {
  if (pop && Date.now() - pop.at < 600_000) return pop.counts;
  const [shops, addresses]: any[][] = await Promise.all([
    Shop.aggregate([{ $group: { _id: "$location", n: { $sum: 1 } } }]),
    Address.aggregate([{ $group: { _id: "$location", n: { $sum: 1 } } }]),
  ]);
  const counts = new Map<string, number>();
  for (const r of [...shops.map((x) => ({ ...x, n: x.n * 5 })), ...addresses]) counts.set(String(r._id), (counts.get(String(r._id)) ?? 0) + r.n); // a shop counts for more than a customer
  pop = { at: Date.now(), counts };
  return counts;
};

const load = async () => {
  if (cache && Date.now() - cache.at < TTL_MS) return cache;
  const [rows, counts, settings]: [any[], Map<string, number>, any] = await Promise.all([
    Location.find({ isActive: true }).sort({ order: 1, name: 1 }).lean(),
    popularity().catch(() => new Map<string, number>()),
    getSettings().catch(() => null),
  ]);
  const ranked = rankList(rows.map((r) => ({ name: r.name, order: r.order, pinned: r.pinned, createdAt: r.createdAt, popular: counts.get(r.name) ?? 0 })), normaliseSort(settings?.listSort));
  cache = { at: Date.now(), names: ranked.map((r) => r.name), ranked };
  return cache;
};

/** Offered locations with their flags (pinned / new / how popular), in the order customers see them. */
export const rankedLocations = async (): Promise<RankedRow[]> => {
  try {
    const c = await load();
    return c.ranked.length ? c.ranked : [...SERVICE_LOCATIONS].map((name) => ({ name, pinned: false, isNew: false, popular: 0 }));
  } catch {
    return [...SERVICE_LOCATIONS].map((name) => ({ name, pinned: false, isNew: false, popular: 0 }));
  }
};

/** Locations offered right now, in the admin's order. Falls back to the original two if the database hiccups. */
export const activeLocationNames = async (): Promise<string[]> => {
  try {
    const c = await load();
    return c.names.length ? c.names : [...SERVICE_LOCATIONS];
  } catch {
    return [...SERVICE_LOCATIONS];
  }
};

/** The real name for something a client sent, or null if it isn't an active location. `current` (a value the record already has) is always accepted. */
export const resolveLocation = async (raw: unknown, current?: string): Promise<string | null> => {
  const key = locationKey(String(raw ?? ""));
  if (!key) return null;
  if (current && locationKey(current) === key) return current;
  return (await activeLocationNames()).find((n) => locationKey(n) === key) ?? null;
};

/** A list a client sent -> only the real, active names (duplicates and unknowns dropped). */
export const onlyKnownLocations = async (sent: unknown[]): Promise<string[]> => matchLocations(sent, await activeLocationNames());

/** The delivery rule that applies to a delivery location name (the platform default when it is empty or unknown). */
export const deliveryRuleFor = async (name: string | undefined | null, settings: { shippingCost: number; freeShippingThreshold: number }) => {
  let loc: any = null;
  if (name) {
    try { loc = await Location.findOne({ nameKey: locationKey(name) }).lean(); } catch { loc = null; }
  }
  return ruleFor(loc, settings);
};

/** Delivery rules of the offered locations, for the storefront ("minimum order ₹100", "not delivering to X"). */
export const activeDeliveryRules = async (settings: { shippingCost: number; freeShippingThreshold: number }) => {
  try {
    const rows: any[] = await Location.find({ isActive: true }).sort({ order: 1, name: 1 }).limit(300).lean();
    return rows.map((l) => { const r = ruleFor(l, settings); return { name: l.name, enabled: r.enabled, fee: r.fee, freeAbove: r.freeAbove, minOrder: r.minOrder }; });
  } catch {
    return [];
  }
};

/** For error messages. A long list is shortened ("A, B, C, D, E and 40 more"). */
export const locationListText = async () => {
  const names = await activeLocationNames();
  return names.length <= 8 ? names.join(", ") : `${names.slice(0, 6).join(", ")} and ${names.length - 6} more`;
};

/** Start-up: first run fills in the original two; any location a shop, address or driver already uses is kept. */
export const ensureLocations = async () => {
  try {
    const have: any[] = await Location.find().select("name").lean();
    const keys = new Set(have.map((l) => locationKey(l.name)));
    let order = have.length;
    const want = have.length === 0 ? [...SERVICE_LOCATIONS] : [];
    const used = new Set<string>();
    for (const list of await Promise.all([Shop.distinct("location"), Address.distinct("location"), DeliveryPartner.distinct("serviceLocations")])) {
      for (const v of list as any[]) if (v) used.add(String(v));
    }
    const add: any[] = [];
    for (const raw of [...want, ...used]) {
      const n = cleanLocationName(raw);
      if (!n || keys.has(locationKey(n))) continue;
      keys.add(locationKey(n));
      add.push({ name: n, nameKey: locationKey(n), order: order++, isActive: true });
    }
    if (add.length) await Location.insertMany(add, { ordered: false });
    invalidateLocations();
  } catch (error: any) {
    console.error("ensureLocations failed:", error.message);
  }
};
