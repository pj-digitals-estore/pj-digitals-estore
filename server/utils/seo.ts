// Search-engine helpers (pure, so they are tested): slugs, structured data, sitemap and robots.txt.

const ID_RE = /^[a-f0-9]{24}$/;

/** "Cold-pressed Coconut Oil 1L!" -> "cold-pressed-coconut-oil-1l". Letters and digits only; capped so URLs stay short. */
export const slugify = (text: string, max = 60): string =>
  String(text ?? "")
    .normalize("NFKD").replace(/[̀-ͯ]/g, "") // é -> e
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/g, "");

/** The product's address: /product/<slug>-<id>. The id at the end is what finds the product; the slug is for people and Google. */
export const productPath = (p: { _id: unknown; name?: string }): string => {
  const slug = slugify(p.name || "");
  return `/product/${slug ? `${slug}-` : ""}${String(p._id)}`;
};

/** Takes what is after /product/ (an old bare id, or slug-id) and returns the id, or null. */
export const productIdFromParam = (param: string): string | null => {
  const m = /([a-f0-9]{24})$/.exec(String(param || ""));
  return m && ID_RE.test(m[1]) && (m.index === 0 || String(param)[m.index - 1] === "-") ? m[1] : null;
};

export const clip = (s: string, n: number): string => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};

/** A GTIN (EAN-8, UPC-A, EAN-13, GTIN-14) with a correct check digit; anything else is not a barcode Google will accept. */
export const validGtin = (raw: unknown): string | null => {
  const d = String(raw ?? "").replace(/[\s-]/g, "");
  if (!/^\d+$/.test(d) || ![8, 12, 13, 14].includes(d.length)) return null;
  const digits = d.split("").map(Number);
  const check = digits.pop() as number;
  const sum = digits.reverse().reduce((s, n, i) => s + n * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check ? d : null;
};

/** JSON-LD goes inside a <script>, so "<" must never appear raw (it could close the tag). */
export const jsonLdScript = (data: unknown): string => {
  const safe = JSON.stringify(data).split("<").join("\\u003c").split("\u2028").join("").split("\u2029").join("");
  return `<script type="application/ld+json">${safe}</script>`;
};

type Prod = {
  _id: unknown; name: string; description?: string; price: number; comparePrice?: number; stock: number;
  images?: string[]; brand?: string; sku?: string; barcode?: string; category?: string;
  ratings?: { average?: number; count?: number }; shop?: { name?: string } | null;
};

export const availability = (stock: number) => (stock > 0 ? "https://schema.org/InStock" : "https://schema.org/OutOfStock");

/** Product + Offer. Rating only when real reviews exist; GTIN only when the barcode is a valid one. Nothing is invented. */
export const productJsonLd = (p: Prod, site: string, abs: (u: string) => string = (u) => u) => {
  const gtin = validGtin(p.barcode);
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: p.name,
    description: clip(p.description || p.name, 5000),
    ...(p.images?.length ? { image: p.images.slice(0, 6).map(abs) } : {}),
    ...(p.sku ? { sku: p.sku } : {}),
    ...(gtin ? { gtin } : {}),
    ...(p.brand ? { brand: { "@type": "Brand", name: p.brand } } : {}),
    ...(p.category ? { category: p.category } : {}),
    ...(p.ratings && (p.ratings.count || 0) > 0 ? { aggregateRating: { "@type": "AggregateRating", ratingValue: Number((p.ratings.average || 0).toFixed(1)), reviewCount: p.ratings.count } } : {}),
    offers: {
      "@type": "Offer",
      url: `${site}${productPath(p)}`,
      priceCurrency: "INR",
      price: Number(p.price.toFixed(2)),
      availability: availability(p.stock),
      ...(p.shop?.name ? { seller: { "@type": "Organization", name: p.shop.name } } : {}),
    },
  };
};

export const breadcrumbJsonLd = (crumbs: { name: string; url: string }[]) => ({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: crumbs.map((c, i) => ({ "@type": "ListItem", position: i + 1, name: c.name, item: c.url })),
});

type BrandLite = { name: string; description?: string; contact?: { phone?: string; email?: string; address?: string }; social?: Record<string, string> };

export const organizationJsonLd = (b: BrandLite, site: string, logo?: string) => ({
  "@context": "https://schema.org",
  "@type": "Organization",
  name: b.name,
  url: site,
  ...(logo ? { logo } : {}),
  ...(b.contact?.email || b.contact?.phone ? { contactPoint: { "@type": "ContactPoint", contactType: "customer support", ...(b.contact.email ? { email: b.contact.email } : {}), ...(b.contact.phone ? { telephone: b.contact.phone } : {}) } } : {}),
  ...(Object.values(b.social || {}).filter(Boolean).length ? { sameAs: Object.values(b.social || {}).filter(Boolean) } : {}),
});

/** Search box in Google results, pointing at the real search page. */
export const websiteJsonLd = (name: string, site: string) => ({
  "@context": "https://schema.org",
  "@type": "WebSite",
  name,
  url: site,
  potentialAction: { "@type": "SearchAction", target: { "@type": "EntryPoint", urlTemplate: `${site}/shop?search={search_term_string}` }, "query-input": "required name=search_term_string" },
});

/** A real shop with a real address. Returns null when there is nothing genuine to say, so no empty business is published. */
export const localBusinessJsonLd = (s: { name: string; description?: string; phone?: string; addressLine?: string; location?: string; logo?: string }, url: string) =>
  s.addressLine || s.location
    ? {
        "@context": "https://schema.org",
        "@type": "Store",
        name: s.name,
        url,
        ...(s.description ? { description: clip(s.description, 300) } : {}),
        ...(s.logo ? { image: s.logo } : {}),
        ...(s.phone ? { telephone: s.phone } : {}),
        address: { "@type": "PostalAddress", ...(s.addressLine ? { streetAddress: s.addressLine } : {}), ...(s.location ? { addressLocality: s.location } : {}), addressCountry: "IN" },
      }
    : null;

const xmlEsc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c] as string);

export const sitemapXml = (urls: { loc: string; lastmod?: Date | string }[]): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
  urls.map((u) => `<url><loc>${xmlEsc(u.loc)}</loc>${u.lastmod ? `<lastmod>${new Date(u.lastmod).toISOString().slice(0, 10)}</lastmod>` : ""}</url>`).join("\n") +
  `\n</urlset>\n`;

/** Pages that are private or personal are kept out of search. The API is not a website. */
export const PRIVATE_PATHS = ["/cart", "/checkout", "/orders", "/order-success", "/account", "/notifications", "/wishlist", "/support", "/partner", "/workspace", "/api/", "/share/", "/seo/"];

export const robotsTxt = (site: string): string =>
  ["User-agent: *", "Allow: /", ...PRIVATE_PATHS.map((p) => `Disallow: ${p}`), "", `Sitemap: ${site}/sitemap.xml`, ""].join("\n");
