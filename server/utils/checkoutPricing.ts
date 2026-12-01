import { splitFee } from "./deliveryPricing.js";
import { computeTotals } from "./pricing.js";
import { round2 } from "./http.js";

// ONE place that prices a checkout (cart quote AND order placement call it), so what the customer saw is what is charged.
// Money is shared between shop orders in whole paise, so the parts always add up to the whole.

export type PricedOrder = {
  subtotal: number;
  discount: number; // coupon + points, off the goods
  couponDiscount: number;
  pointsDiscount: number;
  shippingCost: number; // what the customer pays for delivery
  shippingDiscount: number; // delivery fee waived by a free-delivery coupon
  tax: number;
  totalAmount: number;
};

/**
 * @param groups   one per shop order: its goods total, and how much of it the coupon applies to (all of it unless the coupon is limited to some products)
 * @param fee      the checkout's delivery fee
 * @param couponDiscount  goods discount from the coupon, worked out on the eligible goods
 * @param freeShipping    the coupon waives the delivery fee
 * @param pointsUsed      whole loyalty points (1 point = ₹1), taken off what is left after the coupon
 */
export const priceCheckout = (input: {
  groups: { subtotal: number; eligible?: number }[];
  fee: number;
  settings: Parameters<typeof computeTotals>[1];
  couponDiscount?: number;
  freeShipping?: boolean;
  pointsUsed?: number;
}): { orders: PricedOrder[]; pointsApplied: number } => {
  const subtotals = input.groups.map((g) => g.subtotal);
  const eligible = input.groups.map((g) => Math.min(g.subtotal, g.eligible ?? g.subtotal));
  const coupon = splitFee(Math.max(0, input.couponDiscount ?? 0), eligible); // only eligible goods carry the coupon
  const remaining = subtotals.map((s, i) => Math.max(0, round2(s - coupon[i])));
  const room = round2(remaining.reduce((a, b) => a + b, 0));
  const pointsApplied = Math.max(0, Math.min(Math.floor(input.pointsUsed ?? 0), Math.floor(room)));
  const points = splitFee(pointsApplied, remaining); // points follow what is still to pay, so none is wasted on a fully discounted order
  const fees = splitFee(Math.max(0, input.fee), subtotals);
  const orders = subtotals.map((s, i) => {
    const waived = input.freeShipping ? fees[i] : 0;
    const t = computeTotals(s, input.settings, round2(fees[i] - waived), round2(coupon[i] + points[i]));
    return { subtotal: t.subtotal, discount: t.discount, couponDiscount: coupon[i], pointsDiscount: points[i], shippingCost: t.shippingCost, shippingDiscount: waived, tax: t.tax, totalAmount: t.totalAmount };
  });
  return { orders, pointsApplied };
};
