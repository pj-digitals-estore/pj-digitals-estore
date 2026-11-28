import test from "node:test";
import assert from "node:assert/strict";
import { priceCheckout } from "../utils/checkoutPricing.js";
import { checkCoupon, eligibleAmount } from "../utils/coupons.js";
import { buildMoney, paiseOf } from "../utils/money.js";

const S = { shippingCost: 0, freeShippingThreshold: 0, taxRate: 0.18, gstRegistered: true } as any;
const NOGST = { ...S, gstRegistered: false };
const p = (n: number) => Math.round(n * 100);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

test("coupon limited to some products only discounts those shop orders", () => {
  const { orders } = priceCheckout({ groups: [{ subtotal: 400, eligible: 400 }, { subtotal: 600, eligible: 0 }], fee: 40, settings: NOGST, couponDiscount: 100 });
  assert.deepEqual(orders.map((o) => o.couponDiscount), [100, 0]);
  assert.deepEqual(orders.map((o) => o.totalAmount), [400 - 100 + 16, 600 + 24]);
});

test("free delivery waives the fee but keeps it visible", () => {
  const { orders } = priceCheckout({ groups: [{ subtotal: 300 }, { subtotal: 100 }], fee: 40, settings: NOGST, freeShipping: true });
  assert.deepEqual(orders.map((o) => o.shippingCost), [0, 0]);
  assert.equal(sum(orders.map((o) => o.shippingDiscount)), 40);
  assert.deepEqual(orders.map((o) => o.totalAmount), [300, 100]);
});

test("points follow what is left after the coupon (none wasted on a fully discounted order)", () => {
  // order A is wiped out by a 100% coupon; B pays. 50 points must all land on B.
  const { orders, pointsApplied } = priceCheckout({ groups: [{ subtotal: 100, eligible: 100 }, { subtotal: 100, eligible: 0 }], fee: 0, settings: NOGST, couponDiscount: 100, pointsUsed: 50 });
  assert.equal(pointsApplied, 50);
  assert.deepEqual(orders.map((o) => o.pointsDiscount), [0, 50]);
  assert.deepEqual(orders.map((o) => o.totalAmount), [0, 50]);
});

test("points can never exceed what is left to pay", () => {
  const r = priceCheckout({ groups: [{ subtotal: 100 }], fee: 0, settings: NOGST, couponDiscount: 60, pointsUsed: 500 });
  assert.equal(r.pointsApplied, 40); assert.equal(r.orders[0].totalAmount, 0);
});

test("tax is on what the customer pays for the goods", () => {
  const { orders } = priceCheckout({ groups: [{ subtotal: 1000 }], fee: 0, settings: S, couponDiscount: 200 });
  assert.equal(orders[0].tax, 144); assert.equal(orders[0].totalAmount, 944);
});

// ---- audit: many random checkouts, every invariant checked ----
const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);

test("audit: random checkouts always add up, to the paisa", () => {
  const rand = rng(20261129);
  for (let n = 0; n < 3000; n++) {
    const shops = 1 + Math.floor(rand() * 4);
    const groups = Array.from({ length: shops }, () => {
      const subtotal = Math.round(rand() * 250000) / 100 + 0.01; // up to ₹2500.01, odd paise
      const restricted = rand() < 0.4;
      return { subtotal, eligible: restricted ? Math.round(subtotal * rand() * 100) / 100 : subtotal };
    });
    const fee = Math.round(rand() * 8000) / 100;
    const E = groups.reduce((a, g) => a + g.eligible, 0);
    const kind = rand();
    const couponDiscount = kind < 0.5 ? Math.min(E, Math.round(E * rand() * 100) / 100) : 0; // a coupon never gives more than the eligible goods
    const freeShipping = kind >= 0.5 && kind < 0.7;
    const goods = groups.reduce((a, g) => a + g.subtotal, 0);
    const pointsUsed = rand() < 0.5 ? Math.floor(rand() * (goods - couponDiscount)) : 0;
    const settings = rand() < 0.5 ? S : NOGST;

    const { orders, pointsApplied } = priceCheckout({ groups, fee, settings, couponDiscount, freeShipping, pointsUsed });

    const sumP = (k: keyof (typeof orders)[0]) => sum(orders.map((o) => p(o[k] as number)));
    // 1. the parts add up to the wholes
    assert.equal(sumP("couponDiscount"), p(couponDiscount), "coupon split");
    assert.equal(sumP("pointsDiscount"), pointsApplied * 100, "points split");
    assert.equal(sumP("shippingCost") + sumP("shippingDiscount"), p(fee), "fee split");
    assert.equal(sumP("shippingDiscount"), freeShipping ? p(fee) : 0);
    // 2. no order is discounted below zero or by more than its goods, and nothing is discounted twice
    orders.forEach((o, i) => {
      assert.ok(o.discount <= o.subtotal + 1e-9, "discount > subtotal");
      assert.equal(p(o.discount), p(o.couponDiscount) + p(o.pointsDiscount), "discount != coupon + points");
      assert.ok(o.couponDiscount <= groups[i].eligible + 1e-9, "coupon on ineligible goods");
      assert.ok(o.totalAmount >= 0, "negative total");
      // 3. the total is exactly goods - discount + delivery + tax, in whole paise
      assert.equal(p(o.totalAmount), p(o.subtotal) - p(o.discount) + p(o.shippingCost) + p(o.tax), "total identity");
      for (const k of ["subtotal", "discount", "shippingCost", "tax", "totalAmount"] as const) assert.ok(Math.abs(o[k] * 100 - Math.round(o[k] * 100)) < 1e-6, `${k} has sub-paise`);
      // 4. the stored snapshot (integer paise) equals the displayed rupees
      const m = buildMoney({ ...o, discount: o.discount } as any, { seller: "shop", rate: 0.07, source: "platform_default" });
      assert.equal(m.totalPaise, p(o.totalAmount)); assert.equal(m.subtotalPaise - m.commissionPaise, m.sellerPaise);
    });
    // 5. what Razorpay is asked to charge (sum of order totals in paise) is what the customer was shown
    assert.equal(sumP("totalAmount"), sumP("subtotal") - sumP("discount") + sumP("shippingCost") + sumP("tax"));
  }
});

test("restricted coupons count only eligible lines, and a coupon cannot be applied twice to the same goods", () => {
  const rule = { type: "percent" as const, value: 10, categories: ["Tea"] };
  const lines = [{ productId: "a", category: "tea", amount: 200 }, { productId: "b", category: "Coffee", amount: 800 }];
  assert.equal(eligibleAmount(rule, lines), 200);
  const c: any = checkCoupon(rule, { subtotal: 1000, eligibleSubtotal: 200, userUses: 0, userOrders: 0 });
  assert.equal(c.discount, 20); // 10% of 200, not of 1000
  assert.equal(paiseOf(c.discount), 2000);
});
