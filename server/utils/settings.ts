import Setting from "../models/Setting.js";
import { THEME_SEASONS } from "../types/index.js";
import { normaliseSort } from "./listRank.js";
import { FX_KINDS, cleanEnabled, cleanGreetings } from "./festival.js";

const DATE_RE = /^(\d{4}-)?\d{2}-\d{2}$/; // YYYY-MM-DD (one year only) or MM-DD (every year)

/** Validates the festival-date overrides and returns them as a compact JSON string ("" = none). */
export const cleanSeasonDates = (raw: unknown): string => {
  if (raw === undefined || raw === null || raw === "") return "";
  let obj: any;
  try { obj = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { throw new Error("Festival dates are not valid"); }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error("Festival dates are not valid");
  const out: Record<string, [string, string]> = {};
  for (const [id, range] of Object.entries(obj)) {
    if (!(THEME_SEASONS as readonly string[]).includes(id)) continue;
    if (!Array.isArray(range) || range.length !== 2) continue; // an empty row just means "use the built-in dates"
    const [from, to] = range.map((d) => String(d ?? "").trim());
    if (!from && !to) continue;
    if (!DATE_RE.test(from) || !DATE_RE.test(to)) throw new Error(`Dates for ${id} must look like 2027-09-01`);
    if (from.length === 10 && to.length === 10 && from > to) throw new Error(`The ${id} start date must be before its end date`);
    out[id] = [from, to];
  }
  return Object.keys(out).length ? JSON.stringify(out) : "";
};

/**
 * Platform settings an admin can change without redeploying.
 * Stored in MongoDB; any key not set there falls back to the env variable.
 */
export type PlatformSettings = {
  commissionRate: number; // platform cut of shop sales, 0.05 = 5%
  driverFee: number; // paid to the driver per completed delivery
  shippingCost: number;
  freeShippingThreshold: number; // 0 = off
  taxRate: number; // 0.18 = 18%
  gstRegistered: boolean; // tax is only ever charged when this is true (legally: only once you have a GSTIN)
  gstin: string;
  codMaxAmount: number; // largest cash-on-delivery checkout total; 0 = no limit
  themeOverride: string; // "auto" (by date), "off" (always the normal colours) or a season id
  seasonDates: string; // JSON {season: [from, to]} that replaces the built-in festival dates ("" = built-in)
  festivalFx: string; // the moving effect: "auto" (the festival's own), "off", or snow / petals / sparks / confetti / stars
  festivalFxIntensity: number; // 0.1 (a little) to 1 (a lot)
  festivalDecor: boolean; // draw the festival decorations (lights, diyas, flowers) and not only change colour
  festivalsEnabled: string; // JSON {festival: true|false}: the admin's on/off for festivals that switch on by date ("" = each festival's built-in default)
  festivalGreetings: string; // JSON {season: text} that replaces the built-in greeting banner text ("" = built-in)
  listSort: string; // how categories and locations are ordered after the pinned ones: "manual", "popular" or "new"
  analyticsEnabled: boolean; // master switch for visitor analytics (visitors must still say yes)
  allowCod: boolean;
  deliveryOtp: string; // "off", "cod" (cash orders only) or "all": the customer's code the delivery partner must enter
  shopsCanAssignDrivers: boolean; // can shop owners assign delivery partners to their own orders?
  lowStockLevel: number;
  announcement: string; // site-wide message shown on the storefront
  supportPhone: string;
  supportEmail: string;
  loyaltyEnabled: boolean; // customers earn points on delivered orders and can spend them (1 point = Rs 1)
  loyaltyEarnPercent: number; // points earned per Rs 100 of goods paid (2 = 2%)
  loyaltyMaxRedeemPercent: number; // most of an order's goods that points can pay for
  loyaltyMinRedeem: number; // fewest points that can be spent at once
};

const num = (v: any, fallback: number) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : fallback);

const defaults = (): PlatformSettings => ({
  commissionRate: num(process.env.COMMISSION_RATE, 0),
  driverFee: num(process.env.DRIVER_FEE, 0),
  shippingCost: num(process.env.SHIPPING_COST, 2),
  freeShippingThreshold: num(process.env.FREE_SHIPPING_THRESHOLD, 0),
  taxRate: num(process.env.TAX_RATE, 0),
  gstRegistered: process.env.GST_REGISTERED === "true",
  gstin: process.env.GSTIN || "",
  codMaxAmount: num(process.env.COD_MAX_AMOUNT, 0),
  themeOverride: "auto",
  seasonDates: "",
  festivalFx: "auto",
  festivalFxIntensity: 0.8,
  festivalDecor: true,
  festivalGreetings: "",
  festivalsEnabled: "",
  listSort: "manual",
  analyticsEnabled: true,
  allowCod: process.env.ALLOW_COD !== "false",
  deliveryOtp: process.env.DELIVERY_OTP || "cod",
  shopsCanAssignDrivers: process.env.SHOPS_CAN_ASSIGN_DRIVERS !== "false",
  lowStockLevel: num(process.env.LOW_STOCK_LEVEL, 5),
  announcement: "",
  supportPhone: "",
  supportEmail: "",
  loyaltyEnabled: process.env.LOYALTY_ENABLED === "true",
  loyaltyEarnPercent: num(process.env.LOYALTY_EARN_PERCENT, 2),
  loyaltyMaxRedeemPercent: num(process.env.LOYALTY_MAX_REDEEM_PERCENT, 20),
  loyaltyMinRedeem: num(process.env.LOYALTY_MIN_REDEEM, 50),
});

let cache: { at: number; value: PlatformSettings } | null = null;
const TTL_MS = 30_000;

export const getSettings = async (): Promise<PlatformSettings> => {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  const doc: any = await Setting.findOne({ key: "platform" }).lean();
  const stored = doc?.values || {};
  const base = defaults();
  const value = { ...base, ...Object.fromEntries(Object.entries(stored).filter(([k, v]) => k in base && v !== null && v !== undefined)) } as PlatformSettings;
  cache = { at: Date.now(), value };
  return value;
};

/** Validates and saves a partial update. Throws an Error with a user-facing message. */
export const saveSettings = async (patch: Record<string, any>, userId?: any) => {
  const base = defaults();
  const clean: Record<string, any> = {};
  const rate = (k: string) => {
    const n = Number(patch[k]);
    if (!Number.isFinite(n) || n < 0 || n > 1) throw new Error(`${k} must be between 0 and 1 (e.g. 0.05 for 5%)`);
    clean[k] = n;
  };
  const money = (k: string) => {
    const n = Number(patch[k]);
    if (!Number.isFinite(n) || n < 0) throw new Error(`${k} must be 0 or more`);
    clean[k] = n;
  };
  for (const k of Object.keys(patch)) {
    if (!(k in base)) continue;
    if (k === "commissionRate" || k === "taxRate") rate(k);
    else if (k === "loyaltyEarnPercent" || k === "loyaltyMaxRedeemPercent") {
      const n = Number(patch[k]);
      if (!Number.isFinite(n) || n < 0 || n > (k === "loyaltyEarnPercent" ? 20 : 50)) throw new Error(`${k} must be between 0 and ${k === "loyaltyEarnPercent" ? 20 : 50}`);
      clean[k] = n;
    } else if (["driverFee", "shippingCost", "freeShippingThreshold", "lowStockLevel", "codMaxAmount", "loyaltyMinRedeem"].includes(k)) money(k);
    else if (k === "themeOverride") {
      const v = String(patch[k] ?? "auto");
      if (v !== "auto" && v !== "off" && !(THEME_SEASONS as readonly string[]).includes(v)) throw new Error("Unknown theme");
      clean[k] = v;
    } else if (k === "deliveryOtp") {
      const v = String(patch[k] ?? "cod");
      if (!["off", "cod", "all"].includes(v)) throw new Error("deliveryOtp must be off, cod or all");
      clean[k] = v;
    } else if (k === "seasonDates") clean[k] = cleanSeasonDates(patch[k]);
    else if (k === "festivalGreetings") clean[k] = cleanGreetings(patch[k]);
    else if (k === "listSort") clean[k] = normaliseSort(patch[k]);
    else if (k === "festivalsEnabled") clean[k] = cleanEnabled(patch[k]);
    else if (k === "festivalFx") {
      const v = String(patch[k] ?? "auto");
      if (v !== "auto" && v !== "off" && !(FX_KINDS as readonly string[]).includes(v)) throw new Error("Unknown festival effect");
      clean[k] = v;
    } else if (k === "festivalFxIntensity") {
      const n = Number(patch[k]);
      if (!Number.isFinite(n) || n < 0.1 || n > 1) throw new Error("Effect strength must be between 0.1 and 1");
      clean[k] = Math.round(n * 100) / 100;
    }
    else if (k === "gstin") {
      const g = String(patch[k] ?? "").trim().toUpperCase();
      if (g && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) throw new Error("That GSTIN does not look right (15 characters, e.g. 32ABCDE1234F1Z5)");
      clean[k] = g;
    } else if (k === "allowCod" || k === "shopsCanAssignDrivers" || k === "gstRegistered" || k === "loyaltyEnabled" || k === "festivalDecor" || k === "analyticsEnabled") clean[k] = patch[k] === true || patch[k] === "true";
    else clean[k] = String(patch[k] ?? "").slice(0, 300);
  }
  const doc: any = await Setting.findOne({ key: "platform" });
  const values = { ...(doc?.values || {}), ...clean };
  if (values.gstRegistered === true && !(values.gstin || base.gstin)) throw new Error("Enter your GSTIN before switching GST on.");
  await Setting.findOneAndUpdate({ key: "platform" }, { values, updatedBy: userId }, { upsert: true });
  cache = null;
  return getSettings();
};
