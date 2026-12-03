import { Request, Response } from "express";
import Product from "../models/Products.js";
import Shop from "../models/Shop.js";
import Category from "../models/Category.js";
import { loadBrand, siteUrl } from "../utils/brand.js";
import { esc } from "./shareController.js";
import { breadcrumbJsonLd, clip, jsonLdScript, localBusinessJsonLd, organizationJsonLd, productIdFromParam, productJsonLd, productPath, robotsTxt, sitemapXml, websiteJsonLd } from "../utils/seo.js";

/**
 * What search engines read. The website is a JavaScript app, so its own HTML is an empty shell.
 * nginx hands search crawlers (Googlebot, Bingbot...) to these routes, which answer with real, complete HTML:
 * title, description, canonical address, structured data, the product text and links to related pages.
 * Visitors never see these pages; they get the app. Unknown products return a true 404.
 */

const rupees = (n: number) => `₹${Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const abs = (site: string) => (u: string) => (/^https?:\/\//.test(u) ? u : `${site}${u.startsWith("/") ? "" : "/"}${u}`);
const PAGE_SIZE = 48;

type Doc = { title: string; description: string; canonical: string; image?: string; robots?: string; jsonLd?: unknown[]; body: string; site: string; type?: string };

const html = (d: Doc) => {
  const { brand } = loadBrand();
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(d.title)}</title>
<meta name="description" content="${esc(d.description)}">
<link rel="canonical" href="${esc(d.canonical)}">
<meta name="robots" content="${esc(d.robots || "index, follow, max-image-preview:large")}">
<meta property="og:type" content="${d.type || "website"}">
<meta property="og:site_name" content="${esc(brand.name)}">
<meta property="og:title" content="${esc(d.title)}">
<meta property="og:description" content="${esc(d.description)}">
<meta property="og:url" content="${esc(d.canonical)}">
${d.image ? `<meta property="og:image" content="${esc(d.image)}">\n` : ""}<meta name="twitter:card" content="${d.image ? "summary_large_image" : "summary"}">
<meta name="twitter:title" content="${esc(d.title)}">
<meta name="twitter:description" content="${esc(d.description)}">
${d.image ? `<meta name="twitter:image" content="${esc(d.image)}">\n` : ""}${(d.jsonLd || []).map(jsonLdScript).join("\n")}
</head><body>
<header><a href="${esc(d.site)}/">${esc(brand.name)}</a></header>
<main>
${d.body}
</main>
</body></html>`;
};

const send = (res: Response, status: number, d: Doc) => res.status(status).type("html").set("Cache-Control", "public, max-age=300").send(html(d));

const notFound = (res: Response, site: string) => {
  const { brand } = loadBrand();
  send(res, 404, { site, title: `Page not found · ${brand.name}`, description: "This page does not exist.", canonical: site, robots: "noindex, follow", body: `<h1>Page not found</h1><p><a href="${esc(site)}/">Go to the home page</a> or <a href="${esc(site)}/shop">browse all products</a>.</p>` });
};

const activeCategories = async (): Promise<string[]> => (await Category.find({ isActive: true }).sort({ order: 1, name: 1 }).select("name").lean()).map((c: any) => c.name);
const hiddenShopIds = async () => Shop.find({ status: { $ne: "approved" } }).distinct("_id");

const productLink = (site: string, p: any) => `<li><a href="${esc(site + productPath(p))}">${esc(p.name)}</a> · ${rupees(p.price)}</li>`;
const categoryNav = (site: string, cats: string[]) => cats.length ? `<nav aria-label="Categories"><h2>Shop by category</h2><ul>${cats.map((c) => `<li><a href="${esc(site)}/shop?category=${encodeURIComponent(c)}">${esc(c)}</a></li>`).join("")}</ul></nav>` : "";

// GET /seo/site  (the home page)
export const seoSite = async (_req: Request, res: Response) => {
  try {
    const { brand } = loadBrand();
    const site = siteUrl();
    const [cats, hidden] = await Promise.all([activeCategories(), hiddenShopIds()]);
    const [featured, shops] = await Promise.all([
      Product.find({ isActive: true, shop: { $nin: hidden } }).sort({ isFeatured: -1, createdAt: -1 }).limit(12).select("name price").lean(),
      Shop.find({ status: "approved" }).sort({ createdAt: -1 }).limit(12).select("name location").lean(),
    ]);
    send(res, 200, {
      site, canonical: `${site}/`,
      title: brand.tagline ? `${brand.name} · ${brand.tagline}` : brand.name,
      description: clip(brand.description, 300),
      image: brand.images.shareImage ? `${site}/icons/og.png` : undefined,
      jsonLd: [organizationJsonLd(brand, site, brand.images.logo ? `${site}/brand/file/${brand.images.logo}` : undefined), websiteJsonLd(brand.name, site)],
      body: `<h1>${esc(brand.name)}${brand.tagline ? `: ${esc(brand.tagline)}` : ""}</h1><p>${esc(brand.description)}</p>
${categoryNav(site, cats)}
<section><h2>Popular products</h2><ul>${featured.map((p: any) => productLink(site, p)).join("")}</ul></section>
<section><h2>Local shops</h2><ul>${shops.map((s: any) => `<li><a href="${esc(site)}/shop?shop=${s._id}">${esc(s.name)}</a>${s.location ? `, ${esc(s.location)}` : ""}</li>`).join("")}</ul></section>`,
    });
  } catch (e) {
    console.error("seo site failed:", (e as Error).message);
    res.status(500).end();
  }
};

// GET /seo/product/:param
export const seoProduct = async (req: Request, res: Response) => {
  const site = siteUrl();
  try {
    const id = productIdFromParam(String(req.params.param));
    const p: any = id ? await Product.findOne({ _id: id, isActive: true }).populate("shop", "name status location") : null;
    if (!p || (p.shop && p.shop.status !== "approved")) return notFound(res, site);

    const path = productPath(p);
    if (decodeURIComponent(req.originalUrl.split("?")[0]).replace(/\/+$/, "") !== `/seo/product/${path.slice("/product/".length)}`) {
      return res.redirect(301, `${site}${path}`); // an old or misspelled address goes to the one true address
    }
    const related: any[] = await Product.find({ _id: { $ne: p._id }, isActive: true, category: p.category, stock: { $gt: 0 } }).sort({ "ratings.average": -1, createdAt: -1 }).limit(8).select("name price").lean();
    const url = `${site}${path}`;
    const inStock = p.stock > 0;
    const crumbs = [{ name: "Home", url: `${site}/` }, { name: p.category, url: `${site}/shop?category=${encodeURIComponent(p.category)}` }, { name: p.name, url }];
    const img = p.images?.[0] ? abs(site)(p.images[0]) : undefined;
    send(res, 200, {
      site, canonical: url, image: img, type: "product",
      title: clip(`${p.name}${p.brand ? ` by ${p.brand}` : ""} · ${rupees(p.price)}`, 70),
      description: clip(`${p.name} for ${rupees(p.price)}${p.comparePrice > p.price ? ` (MRP ${rupees(p.comparePrice)})` : ""}. ${inStock ? "In stock" : "Out of stock"}${p.shop?.name ? `, sold by ${p.shop.name}` : ""}. ${p.description || ""}`, 160),
      jsonLd: [productJsonLd({ ...p.toObject(), shop: p.shop }, site, abs(site)), breadcrumbJsonLd(crumbs)],
      body: `<nav aria-label="Breadcrumb">${crumbs.map((c, i) => (i < crumbs.length - 1 ? `<a href="${esc(c.url)}">${esc(c.name)}</a>` : `<span>${esc(c.name)}</span>`)).join(" / ")}</nav>
<h1>${esc(p.name)}</h1>
${img ? `<img src="${esc(img)}" alt="${esc(p.name)}" width="600">` : ""}
<p><strong>${rupees(p.price)}</strong>${p.comparePrice > p.price ? ` <s>${rupees(p.comparePrice)}</s>` : ""} · ${inStock ? "In stock" : "Out of stock"}</p>
${p.brand ? `<p>Brand: ${esc(p.brand)}</p>` : ""}${p.shop?.name ? `<p>Sold by <a href="${esc(site)}/shop?shop=${p.shop._id}">${esc(p.shop.name)}</a>${p.shop.location ? `, ${esc(p.shop.location)}` : ""}</p>` : ""}
<h2>About this product</h2><p>${esc(p.description || "")}</p>
${related.length ? `<h2>More in ${esc(p.category)}</h2><ul>${related.map((r) => productLink(site, r)).join("")}</ul>` : ""}`,
    });
  } catch (e) {
    console.error("seo product failed:", (e as Error).message);
    res.status(500).end();
  }
};

// GET /seo/shop?category=&shop=&search=&page=
// Only a clean category page or one shop's page is indexable. Searches, sorting and paging are not.
export const seoListing = async (req: Request, res: Response) => {
  const site = siteUrl();
  try {
    const { brand } = loadBrand();
    const category = req.query.category ? String(req.query.category) : "";
    const shopId = /^[a-f0-9]{24}$/.test(String(req.query.shop || "")) ? String(req.query.shop) : "";
    const cats = await activeCategories();
    const hidden = await hiddenShopIds();
    const filter: any = { isActive: true, shop: { $nin: hidden } };
    let heading = "All products", canonical = `${site}/shop`, description = `Browse everything sold by local shops on ${brand.name}.`, shop: any = null;
    const crumbs = [{ name: "Home", url: `${site}/` }];
    if (category) {
      if (!cats.includes(category)) return notFound(res, site);
      filter.category = category; heading = category; canonical = `${site}/shop?category=${encodeURIComponent(category)}`;
      description = `Buy ${category.toLowerCase()} from local shops, delivered to your door.`;
      crumbs.push({ name: category, url: canonical });
    } else if (shopId) {
      shop = await Shop.findOne({ _id: shopId, status: "approved" }).select("name description phone addressLine location logo").lean();
      if (!shop) return notFound(res, site);
      filter.shop = shop._id; heading = shop.name; canonical = `${site}/shop?shop=${shopId}`;
      description = clip(shop.description || `${shop.name}${shop.location ? `, ${shop.location}` : ""}: shop online and get it delivered.`, 300);
      crumbs.push({ name: shop.name, url: canonical });
    }
    const indexable = !req.query.search && !req.query.page && !req.query.sort && !req.query.minPrice && !req.query.maxPrice && !req.query.inStock && !req.query.location && !req.query.assured && !(category && shopId);
    const products: any[] = await Product.find(filter).sort({ createdAt: -1 }).limit(PAGE_SIZE).select("name price").lean();
    const biz = shop ? localBusinessJsonLd({ ...shop, logo: shop.logo }, canonical) : null;
    send(res, 200, {
      site, canonical,
      robots: indexable ? undefined : "noindex, follow",
      title: clip(`${heading} · ${brand.name}`, 70), description: clip(description, 160),
      jsonLd: [breadcrumbJsonLd(crumbs), ...(biz ? [biz] : [])],
      body: `<h1>${esc(heading)}</h1><p>${esc(description)}</p>${categoryNav(site, cats)}<ul>${products.map((p) => productLink(site, p)).join("")}</ul>`,
    });
  } catch (e) {
    console.error("seo listing failed:", (e as Error).message);
    res.status(500).end();
  }
};

// GET /seo/shops
export const seoShops = async (_req: Request, res: Response) => {
  const site = siteUrl();
  try {
    const { brand } = loadBrand();
    const shops: any[] = await Shop.find({ status: "approved" }).sort({ name: 1 }).select("name location description").lean();
    send(res, 200, {
      site, canonical: `${site}/shops`, title: `Local shops · ${brand.name}`, description: `Shops that sell on ${brand.name}.`,
      jsonLd: [breadcrumbJsonLd([{ name: "Home", url: `${site}/` }, { name: "Shops", url: `${site}/shops` }])],
      body: `<h1>Local shops</h1><ul>${shops.map((s) => `<li><a href="${esc(site)}/shop?shop=${s._id}">${esc(s.name)}</a>${s.location ? `, ${esc(s.location)}` : ""}</li>`).join("")}</ul>`,
    });
  } catch (e) {
    console.error("seo shops failed:", (e as Error).message);
    res.status(500).end();
  }
};

// GET /seo/robots.txt
export const robots = (_req: Request, res: Response) => {
  res.type("text/plain").set("Cache-Control", "public, max-age=3600").send(robotsTxt(siteUrl()));
};

// GET /seo/sitemap.xml   rebuilt at most once an hour; always current within that hour
let cache: { at: number; xml: string } | null = null;

/** Every public page, as the sitemap lists it. IndexNow's "send all pages" uses the same list. */
export const siteEntries = async () => {
  const site = siteUrl();
  const hidden = await hiddenShopIds();
  const [cats, shops, products] = await Promise.all([
    activeCategories(),
    Shop.find({ status: "approved" }).select("_id updatedAt").lean(),
    Product.find({ isActive: true, shop: { $nin: hidden } }).sort({ updatedAt: -1 }).limit(45000).select("name updatedAt").lean(),
  ]);
  return [
    { loc: `${site}/` }, { loc: `${site}/shop` }, { loc: `${site}/shops` },
    ...cats.map((c) => ({ loc: `${site}/shop?category=${encodeURIComponent(c)}` })),
    ...shops.map((s: any) => ({ loc: `${site}/shop?shop=${s._id}`, lastmod: s.updatedAt })),
    ...products.map((p: any) => ({ loc: `${site}${productPath(p)}`, lastmod: p.updatedAt })),
  ] as { loc: string; lastmod?: Date | string }[];
};

export const sitemap = async (_req: Request, res: Response) => {
  try {
    if (!cache || Date.now() - cache.at > 60 * 60 * 1000) {
      cache = { at: Date.now(), xml: sitemapXml(await siteEntries()) };
    }
    res.type("application/xml").set("Cache-Control", "public, max-age=3600").send(cache.xml);
  } catch (e) {
    console.error("sitemap failed:", (e as Error).message);
    res.status(500).end();
  }
};
