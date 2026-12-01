import { clip, productPath, validGtin } from "./seo.js";

// Google Merchant Center product feed (pure, so the rules are tested). Product facts come straight from the
// product record the shop and checkout use, so website, checkout and feed cannot disagree.

export type FeedProduct = {
  _id: unknown; name: string; description?: string; price: number; comparePrice?: number; stock: number;
  images?: string[]; brand?: string; barcode?: string; mpn?: string; condition?: string; category?: string;
  shop?: { name?: string } | null;
};

export type FeedIssue = { level: "excluded" | "warning"; message: string };

const CONDITIONS = ["new", "refurbished", "used"];
// characters XML 1.0 cannot carry at all
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "");
const esc = (s: string) => clean(String(s)).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c] as string);
const money = (n: number) => `${Number(n).toFixed(2)} INR`;
const stripHtml = (s: string) => s.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

/** One product -> its feed fields, or why it cannot be listed, plus warnings Google may raise. */
export const feedFor = (p: FeedProduct, site: string, abs: (u: string) => string, opts: { shipping?: number } = {}) => {
  const issues: FeedIssue[] = [];
  const image = p.images?.[0];
  if (!image) issues.push({ level: "excluded", message: "No product image (Google requires one)" });
  if (!(p.price > 0)) issues.push({ level: "excluded", message: "Price must be above 0" });
  if (!p.name?.trim()) issues.push({ level: "excluded", message: "No product name" });
  if (issues.some((i) => i.level === "excluded")) return { item: null, issues };

  const gtin = validGtin(p.barcode);
  if (p.barcode && !gtin) issues.push({ level: "warning", message: "Barcode is not a valid GTIN, so it is not sent (the product is listed without an identifier)" });
  if (!p.brand) issues.push({ level: "warning", message: "No brand: Google asks for a brand on most products" });
  const identified = !!gtin || !!(p.brand && p.mpn);
  const onSale = p.comparePrice != null && p.comparePrice > p.price;
  const condition = CONDITIONS.includes(String(p.condition)) ? String(p.condition) : "new";
  const description = clip(stripHtml(p.description || "") || p.name, 5000);

  const fields: [string, string][] = [
    ["g:id", String(p._id)],
    ["g:title", clip(p.name, 150)],
    ["g:description", description],
    ["g:link", `${site}${productPath(p)}`],
    ["g:image_link", abs(image as string)],
    ...(p.images || []).slice(1, 11).map((u): [string, string] => ["g:additional_image_link", abs(u)]),
    ["g:availability", p.stock > 0 ? "in_stock" : "out_of_stock"],
    // MRP is the regular price and the store price is the sale price, exactly as the website shows them
    ["g:price", money(onSale ? (p.comparePrice as number) : p.price)],
    ...(onSale ? ([["g:sale_price", money(p.price)]] as [string, string][]) : []),
    ["g:condition", condition],
    ...(p.brand ? ([["g:brand", clip(p.brand, 70)]] as [string, string][]) : []),
    ...(gtin ? ([["g:gtin", gtin]] as [string, string][]) : []),
    ...(p.mpn ? ([["g:mpn", clip(p.mpn, 70)]] as [string, string][]) : []),
    ...(identified ? [] : ([["g:identifier_exists", "no"]] as [string, string][])),
    ...(p.category ? ([["g:product_type", clip(p.category, 750)]] as [string, string][]) : []),
    ...(p.shop?.name ? ([["g:custom_label_0", clip(p.shop.name, 100)]] as [string, string][]) : []),
  ];
  const shipping = opts.shipping != null ? `<g:shipping><g:country>IN</g:country><g:service>Standard</g:service><g:price>${money(opts.shipping)}</g:price></g:shipping>` : "";
  const xml = `<item>${fields.map(([k, v]) => `<${k}>${esc(v)}</${k}>`).join("")}${shipping}</item>`;
  return { item: xml, issues };
};

export const feedXml = (items: string[], site: string, storeName: string, description: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel><title>${esc(storeName)}</title><link>${esc(site)}</link><description>${esc(description)}</description>\n${items.join("\n")}\n</channel></rss>\n`;
