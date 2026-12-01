import Coupon from "../models/Coupon.js";
import CouponRedemption from "../models/CouponRedemption.js";
import Order from "../models/Order.js";
import { HttpError } from "./http.js";
import { paiseOf } from "./money.js";
import { CartLine, checkCoupon, eligibleAmount, normalizeCode } from "./coupons.js";
import { releasePoints } from "./loyaltyService.js";

/**
 * Looks the code up and checks it for this customer and this whole checkout. `groups` are the shop orders'
 * goods lines. Returns the coupon, the goods discount (on eligible items only) and any delivery fee waived.
 */
export const evaluateCheckoutCoupon = async (rawCode: unknown, userId: any, groups: { lines: CartLine[] }[], fee: number) => {
  const code = normalizeCode(rawCode);
  if (!code) return { ok: false as const, reason: "That is not a valid coupon code." };
  const coupon: any = await Coupon.findOne({ code });
  if (!coupon) return { ok: false as const, reason: "That coupon code does not exist." };
  const [userUses, userOrders] = await Promise.all([
    CouponRedemption.countDocuments({ coupon: coupon._id, user: userId }),
    coupon.firstOrderOnly ? Order.countDocuments({ user: userId, orderStatus: { $ne: "cancelled" } }) : Promise.resolve(0),
  ]);
  const all = groups.flatMap((g) => g.lines);
  const subtotal = all.reduce((s, l) => s + l.amount, 0);
  const result = checkCoupon(coupon, { subtotal, eligibleSubtotal: eligibleAmount(coupon, all), fee, userId, userUses, userOrders });
  if (!result.ok) return { ok: false as const, reason: result.reason };
  return {
    ok: true as const,
    coupon,
    couponDiscount: result.discount,
    shippingDiscount: result.shippingDiscount ?? 0,
    eligible: groups.map((g) => eligibleAmount(coupon, g.lines)), // per shop order, for sharing the discount
  };
};

/**
 * Counts the use. The update is conditional, so two checkouts racing for the last use can't both win, and the
 * unique redemption row stops one checkout counting twice. Throws a customer-facing error when it loses.
 */
export const claimCoupon = async (coupon: any, userId: any, checkoutId: string, discount: number, shippingDiscount = 0) => {
  const limited = coupon.usageLimit != null;
  const updated = await Coupon.findOneAndUpdate(
    { _id: coupon._id, isActive: true, ...(limited ? { usedCount: { $lt: coupon.usageLimit } } : {}) },
    { $inc: { usedCount: 1 } },
    { new: true },
  );
  if (!updated) throw new HttpError(400, "This coupon has just been fully used.");
  try {
    await CouponRedemption.create({ coupon: coupon._id, user: userId, checkoutId, code: coupon.code, discountPaise: paiseOf(discount) + paiseOf(shippingDiscount), goodsDiscountPaise: paiseOf(discount), shippingDiscountPaise: paiseOf(shippingDiscount) });
    const mine = await CouponRedemption.countDocuments({ coupon: coupon._id, user: userId });
    if (mine > (coupon.perUserLimit ?? 1)) throw new HttpError(400, "You have already used this coupon.");
  } catch (err) {
    await releaseCoupon(checkoutId, true);
    throw err;
  }
};

/**
 * Gives the use back. Called when checkout fails (force) or when every order of the checkout was cancelled.
 * Safe to call twice: only a redemption that still exists is released.
 */
export const releaseCoupon = async (checkoutId: string, force = false) => {
  if (!checkoutId) return;
  if (!force && (await Order.exists({ checkoutId, orderStatus: { $ne: "cancelled" } }))) return;
  await releasePoints(checkoutId); // loyalty points spent on the same checkout come back at the same moments
  const row: any = await CouponRedemption.findOneAndDelete({ checkoutId });
  if (row) await Coupon.updateOne({ _id: row.coupon, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } });
};
