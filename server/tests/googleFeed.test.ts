import test from "node:test";
import assert from "node:assert/strict";
import { feedFor, feedXml } from "../utils/googleFeed.js";

const ID = "64f1a2b3c4d5e6f708192a3b";
const abs = (u: string) => (u.startsWith("http") ? u : `https://s.test${u}`);
const base = { _id: ID, name: "Tea 250g", description: "<p>Fresh <b>tea</b></p>", price: 120, stock: 4, images: ["/m/a.jpg", "/m/b.jpg"], category: "Grocery", brand: "Acme", shop: { name: "Anand & Sons" } };

test("a normal product becomes a complete item with the website's price and address", () => {
  const { item, issues } = feedFor(base, "https://s.test", abs);
  assert.ok(item);
  assert.ok(item!.includes("<g:id>64f1a2b3c4d5e6f708192a3b</g:id>"));
  assert.ok(item!.includes(`<g:link>https://s.test/product/tea-250g-${ID}</g:link>`));
  assert.ok(item!.includes("<g:price>120.00 INR</g:price>"));
  assert.ok(item!.includes("<g:availability>in_stock</g:availability>"));
  assert.ok(item!.includes("<g:description>Fresh tea</g:description>")); // markup removed
  assert.ok(item!.includes("<g:additional_image_link>https://s.test/m/b.jpg</g:additional_image_link>"));
  assert.ok(item!.includes("<g:custom_label_0>Anand &amp; Sons</g:custom_label_0>"));
  assert.ok(item!.includes("<g:condition>new</g:condition>"));
  assert.ok(item!.includes("<g:identifier_exists>no</g:identifier_exists>")); // brand but no GTIN/MPN
  assert.equal(issues.length, 0);
});

test("MRP above the store price is sent as price + sale price, like the website shows it", () => {
  const { item } = feedFor({ ...base, comparePrice: 150 }, "https://s.test", abs);
  assert.ok(item!.includes("<g:price>150.00 INR</g:price>")); assert.ok(item!.includes("<g:sale_price>120.00 INR</g:sale_price>"));
  const same = feedFor({ ...base, comparePrice: 120 }, "https://s.test", abs).item!;
  assert.equal(same.includes("sale_price"), false);
});

test("identifiers are real or absent", () => {
  const ok = feedFor({ ...base, barcode: "4006381333931", mpn: "T-250" }, "https://s.test", abs).item!;
  assert.ok(ok.includes("<g:gtin>4006381333931</g:gtin>")); assert.ok(ok.includes("<g:mpn>T-250</g:mpn>")); assert.equal(ok.includes("identifier_exists"), false);
  const bad = feedFor({ ...base, barcode: "1234567" }, "https://s.test", abs);
  assert.equal(bad.item!.includes("g:gtin"), false); assert.ok(bad.issues.some((i) => /not a valid GTIN/.test(i.message)));
  const mpnOnly = feedFor({ ...base, mpn: "T-250" }, "https://s.test", abs).item!; // brand + MPN is an identifier
  assert.equal(mpnOnly.includes("identifier_exists"), false);
});

test("products Google would reject are left out with a reason", () => {
  assert.equal(feedFor({ ...base, images: [] }, "https://s.test", abs).item, null);
  assert.match(feedFor({ ...base, images: [] }, "https://s.test", abs).issues[0].message, /image/);
  assert.equal(feedFor({ ...base, price: 0 }, "https://s.test", abs).item, null);
  const nb = feedFor({ ...base, brand: undefined }, "https://s.test", abs);
  assert.ok(nb.item); assert.ok(nb.issues.some((i) => i.level === "warning" && /brand/.test(i.message)));
});

test("stock, condition and shipping", () => {
  assert.ok(feedFor({ ...base, stock: 0 }, "https://s.test", abs).item!.includes("out_of_stock"));
  assert.ok(feedFor({ ...base, condition: "used" }, "https://s.test", abs).item!.includes("<g:condition>used</g:condition>"));
  assert.ok(feedFor({ ...base, condition: "mint" }, "https://s.test", abs).item!.includes("<g:condition>new</g:condition>"));
  assert.ok(feedFor(base, "https://s.test", abs, { shipping: 40 }).item!.includes("<g:price>40.00 INR</g:price></g:shipping>"));
  assert.equal(feedFor(base, "https://s.test", abs).item!.includes("g:shipping"), false); // not sent unless asked for
});

test("XML stays valid with odd text", () => {
  const { item } = feedFor({ ...base, name: "A <b> & \u0001 \"q\"" }, "https://s.test", abs);
  assert.ok(item!.includes("A &lt;b&gt; &amp;  &quot;q&quot;"));
  const x = feedXml([item!], "https://s.test", "S & Co", "d");
  assert.ok(x.startsWith("<?xml") && x.includes('xmlns:g="http://base.google.com/ns/1.0"') && x.includes("<title>S &amp; Co</title>"));
});
