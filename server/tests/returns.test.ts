import test from "node:test";
import assert from "node:assert/strict";
import { allowedReasons, hoursLeft, pickItems, proposedRefundPaise, windowOpen, returnReason } from "../utils/returns.ts";

const NOW = new Date("2026-12-13T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000);
const lines = [
  { product: "p1", name: "Rice 5kg", quantity: 2, price: 100 },
  { product: "p2", name: "Oil 1L", quantity: 1, price: 50 },
];

test("the window opens at delivery and closes after the policy hours", () => {
  assert.equal(windowOpen(hoursAgo(47), 48, NOW), true);
  assert.equal(windowOpen(hoursAgo(49), 48, NOW), false);
  assert.equal(windowOpen(undefined, 48, NOW), false);
  assert.equal(windowOpen("nonsense", 48, NOW), false);
  assert.equal(hoursLeft(hoursAgo(46.5), 48, NOW), 2);
  assert.equal(hoursLeft(hoursAgo(60), 48, NOW), 0);
});

test("change of mind is only offered when the policy accepts it", () => {
  assert.ok(!allowedReasons(false).some(([c]) => c === "changed_mind"));
  assert.ok(allowedReasons(true).some(([c]) => c === "changed_mind"));
  assert.equal(returnReason("damaged")?.[2], true); // a photo is needed
  assert.equal(returnReason("missing")?.[2], false);
});

test("items: only this order's, whole numbers, never more than are left", () => {
  assert.deepEqual(pickItems(lines, [{ product: "p1", quantity: 1 }]), { ok: true, items: [{ product: "p1", name: "Rice 5kg", quantity: 1, price: 100 }] });
  for (const bad of [undefined, [], [{ product: "zz", quantity: 1 }], [{ product: "p1", quantity: 0 }], [{ product: "p1", quantity: 1.5 }], [{ product: "p1", quantity: 3 }],
    [{ product: "p1", quantity: 1 }, { product: "p1", quantity: 1 }]]) {
    assert.equal(pickItems(lines, bad as any).ok, false);
  }
  const r = pickItems(lines, [{ product: "p1", quantity: 2 }], { p1: 1 });
  assert.equal(r.ok, false);
  assert.match((r as any).error, /at most 1/);
  assert.match((pickItems(lines, [{ product: "p2", quantity: 1 }], { p2: 1 }) as any).error, /already been returned/);
});

test("refund proposal: the items' share of goods after discount, plus GST, never delivery", () => {
  const order = { items: lines, subtotal: 250, discount: 25, tax: 11.25 }; // goods 250, net 225 + tax 11.25 = 236.25
  assert.equal(proposedRefundPaise(order, [{ product: "p2", name: "", quantity: 1, price: 50 }]), 4725); // 50/250 of 236.25
  assert.equal(proposedRefundPaise(order, [{ product: "p1", name: "", quantity: 2, price: 100 }, { product: "p2", name: "", quantity: 1, price: 50 }]), 23625); // everything = whole goods + tax
  assert.equal(proposedRefundPaise({ items: lines, subtotal: 0 }, [{ product: "p1", name: "", quantity: 1, price: 100 }]), 0);
  assert.equal(proposedRefundPaise({ items: lines }, [{ product: "p1", name: "", quantity: 1, price: 100 }]), 10000); // no totals stored: items' own price
});

test("a discount larger than the goods never gives a negative refund", () => {
  assert.equal(proposedRefundPaise({ items: lines, subtotal: 250, discount: 999, tax: 0 }, [{ product: "p1", name: "", quantity: 1, price: 100 }]), 0);
});
