import test from "node:test";
import assert from "node:assert/strict";
import { breadcrumbJsonLd, jsonLdScript, localBusinessJsonLd, organizationJsonLd, productIdFromParam, productJsonLd, productPath, robotsTxt, sitemapXml, slugify, validGtin } from "../utils/seo.js";

const ID = "64f1a2b3c4d5e6f708192a3b";

test("slugs are lower-case words joined by dashes", () => {
  assert.equal(slugify("Cold-pressed Coconut Oil 1L!"), "cold-pressed-coconut-oil-1l");
  assert.equal(slugify("Café & Tea"), "cafe-and-tea");
  assert.equal(slugify("മലയാളം"), ""); // no Latin letters: the id alone carries the address
  assert.equal(slugify("a".repeat(100)).length, 60);
});

test("product addresses carry the id at the end and read back", () => {
  assert.equal(productPath({ _id: ID, name: "Steel Tiffin Box" }), `/product/steel-tiffin-box-${ID}`);
  assert.equal(productPath({ _id: ID, name: "മലയാളം" }), `/product/${ID}`);
  assert.equal(productIdFromParam(`steel-tiffin-box-${ID}`), ID);
  assert.equal(productIdFromParam(ID), ID);
  assert.equal(productIdFromParam(`x${ID}`), null); // the id must stand alone after a dash
  assert.equal(productIdFromParam("nothing"), null);
});

test("GTIN needs a correct check digit", () => {
  assert.equal(validGtin("4006381333931"), "4006381333931"); // real EAN-13
  assert.equal(validGtin("4006381333932"), null);
  assert.equal(validGtin("12345"), null);
  assert.equal(validGtin("036000291452"), "036000291452"); // real UPC-A
  assert.equal(validGtin(undefined), null);
});

test("product structured data uses only real facts", () => {
  const base = { _id: ID, name: "Tea 250g", price: 120, stock: 3, ratings: { average: 0, count: 0 } };
  const a: any = productJsonLd(base, "https://s.test");
  assert.equal(a.offers.availability, "https://schema.org/InStock");
  assert.equal(a.offers.priceCurrency, "INR");
  assert.equal(a.aggregateRating, undefined); // no reviews, no rating
  assert.equal(a.gtin, undefined);
  assert.equal(a.offers.url, `https://s.test/product/tea-250g-${ID}`);
  const b: any = productJsonLd({ ...base, stock: 0, barcode: "4006381333931", brand: "Acme", ratings: { average: 4.26, count: 8 } }, "https://s.test");
  assert.equal(b.offers.availability, "https://schema.org/OutOfStock");
  assert.equal(b.gtin, "4006381333931");
  assert.deepEqual(b.aggregateRating, { "@type": "AggregateRating", ratingValue: 4.3, reviewCount: 8 });
  assert.equal(b.brand.name, "Acme");
});

test("JSON-LD cannot close its own script tag", () => {
  const s = jsonLdScript({ name: "</script><script>alert(1)</script>" });
  assert.equal(s.includes("</script><script>"), false);
  assert.equal((s.match(/<\/script>/g) || []).length, 1);
});

test("breadcrumbs, organization and shop business", () => {
  const b: any = breadcrumbJsonLd([{ name: "Home", url: "https://s.test" }, { name: "Tea", url: "https://s.test/p" }]);
  assert.equal(b.itemListElement[1].position, 2);
  const o: any = organizationJsonLd({ name: "S", contact: { email: "a@b.c" }, social: { instagram: "https://i.test/s", facebook: "" } }, "https://s.test");
  assert.equal(o.contactPoint.email, "a@b.c"); assert.deepEqual(o.sameAs, ["https://i.test/s"]);
  assert.equal(localBusinessJsonLd({ name: "Shop" }, "https://s.test"), null); // no address, no business listing
  assert.equal((localBusinessJsonLd({ name: "Shop", location: "Muttom" }, "https://s.test") as any).address.addressLocality, "Muttom");
});

test("sitemap and robots", () => {
  const x = sitemapXml([{ loc: "https://s.test/a?b=1&c=2", lastmod: "2026-11-01T10:00:00Z" }]);
  assert.ok(x.includes("<loc>https://s.test/a?b=1&amp;c=2</loc>")); assert.ok(x.includes("<lastmod>2026-11-01</lastmod>"));
  const r = robotsTxt("https://s.test");
  assert.ok(r.includes("Disallow: /checkout")); assert.ok(r.includes("Sitemap: https://s.test/sitemap.xml"));
  assert.equal(r.includes("Disallow: /product"), false);
});
