import { Request, Response } from "express";
import crypto from "crypto";
import Product from "../models/Products.js";
import Shop from "../models/Shop.js";
import { loadBrand, siteUrl } from "../utils/brand.js";
import { feedFor, feedXml, FeedIssue } from "../utils/googleFeed.js";
import { getSettings } from "../utils/settings.js";

/**
 * Google Merchant Center product feed. Merchant Center fetches this address on a schedule.
 *  FEED_KEY       optional: when set, the feed needs ?key=<value> (keeps the catalogue from being scraped)
 *  FEED_SHIPPING  optional: "true" adds a flat shipping line from the store's shipping charge setting.
 *                 Off by default because Google compares it with the shipping set up in Merchant Center.
 */
const abs = (site: string) => (u: string) => (/^https?:\/\//.test(u) ? u : `${site}${u.startsWith("/") ? "" : "/"}${u}`);
const LIMIT = 40000;

const build = async () => {
  const site = siteUrl();
  const { brand } = loadBrand();
  const hidden = await Shop.find({ status: { $ne: "approved" } }).distinct("_id");
  const products = await Product.find({ isActive: true, shop: { $nin: hidden } }).sort({ updatedAt: -1 }).limit(LIMIT)
    .select("name description price comparePrice stock images brand barcode mpn condition category shop").populate("shop", "name").lean();
  const shipping = process.env.FEED_SHIPPING === "true" ? Number((await getSettings()).shippingCost) : undefined;
  const items: string[] = [];
  const problems: { id: string; name: string; issues: FeedIssue[] }[] = [];
  let excluded = 0;
  for (const p of products as any[]) {
    const r = feedFor(p, site, abs(site), { shipping });
    if (r.item) items.push(r.item); else excluded++;
    if (r.issues.length) problems.push({ id: String(p._id), name: p.name, issues: r.issues });
  }
  return { xml: feedXml(items, site, brand.name, brand.description || brand.name), listed: items.length, excluded, problems, total: products.length };
};

let cache: { at: number; data: Awaited<ReturnType<typeof build>> } | null = null;
const get = async () => {
  if (!cache || Date.now() - cache.at > 5 * 60 * 1000) cache = { at: Date.now(), data: await build() };
  return cache.data;
};

const keyOk = (given: unknown) => {
  const want = process.env.FEED_KEY?.trim();
  if (!want) return true;
  const a = Buffer.from(String(given || "")), b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// GET /feed/google.xml
export const feedGoogle = async (req: Request, res: Response) => {
  if (!keyOk(req.query.key)) return res.status(403).type("text/plain").send("Forbidden");
  try {
    res.type("application/xml").set("Cache-Control", "public, max-age=300").send((await get()).xml);
  } catch (e) {
    console.error("feed failed:", (e as Error).message);
    res.status(500).end();
  }
};

// GET /api/admin/feed/health
export const feedHealth = async (_req: Request, res: Response) => {
  try {
    const d = await get();
    res.json({
      listed: d.listed, excluded: d.excluded, total: d.total, truncated: d.total >= LIMIT,
      keyRequired: !!process.env.FEED_KEY?.trim(), shippingIncluded: process.env.FEED_SHIPPING === "true",
      key: process.env.FEED_KEY?.trim() || undefined,
      problems: d.problems.slice(0, 200), problemCount: d.problems.length, builtAt: cache?.at,
    });
  } catch (e) {
    res.status(500).json({ message: "Could not build the feed", error: (e as Error).message });
  }
};
