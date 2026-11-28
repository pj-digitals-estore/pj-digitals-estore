// Coupon rules, pure (no database) so each case is testable. Money in rupees, rounded to paise.

export type CouponRule = {
  isActive?: boolean;
  type: "percent" | "flat" | "freeship"; // freeship = the delivery fee is waived
  value: number;
  maxDiscount?: number | null;
  minOrder?: number | null;
  startsAt?: Date | string | null;
  expiresAt?: Date | string | null;
  usageLimit?: number | null;
  usedCount?: number;
  perUserLimit?: number | null;
  firstOrderOnly?: boolean;
  productIds?: unknown[]; // only these products count (empty = every product)
  categories?: string[]; // ...or products in these categories
  allowedUsers?: unknown[]; // only these customers (empty = everyone)
};

export type CartLine = { productId: unknown; category?: string; amount: number };

export type CouponCheck = { ok: true; discount: number; shippingDiscount?: number } | { ok: false; reason: string };

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** "save10 " -> "SAVE10"; null when it isn't a usable code (3-20 letters, digits, - or _). */
export const normalizeCode = (raw: unknown): string | null => {
  const c = String(raw ?? "").trim().toUpperCase();
  return /^[A-Z0-9_-]{3,20}$/.test(c) ? c : null;
};

/** The discount a coupon gives on a goods total (never more than the total itself). */
export const discountFor = (rule: Pick<CouponRule, "type" | "value" | "maxDiscount">, subtotal: number) => {
  const raw = rule.type === "percent" ? (subtotal * Math.min(100, Math.max(0, rule.value))) / 100 : rule.value;
  const capped = rule.type === "percent" && rule.maxDiscount != null && rule.maxDiscount > 0 ? Math.min(raw, rule.maxDiscount) : raw;
  return r2(Math.max(0, Math.min(capped, subtotal)));
};

export const isRestricted = (rule: Pick<CouponRule, "productIds" | "categories">) => !!(rule.productIds?.length || rule.categories?.length);

/** The part of the cart (in rupees) a coupon applies to: everything, or only the listed products / categories. */
export const eligibleAmount = (rule: Pick<CouponRule, "productIds" | "categories">, lines: CartLine[]) => {
  if (!isRestricted(rule)) return r2(lines.reduce((s, l) => s + l.amount, 0));
  const ids = new Set((rule.productIds ?? []).map(String));
  const cats = new Set((rule.categories ?? []).map((c) => String(c).trim().toLowerCase()));
  return r2(lines.reduce((s, l) => s + (ids.has(String(l.productId)) || cats.has(String(l.category ?? "").trim().toLowerCase()) ? l.amount : 0), 0));
};

export const checkCoupon = (
  rule: CouponRule,
  // subtotal: all goods; eligibleSubtotal: the goods the coupon applies to (defaults to all); fee: the delivery fee, for free-delivery coupons
  ctx: { subtotal: number; eligibleSubtotal?: number; fee?: number; userId?: unknown; now?: Date; userUses: number; userOrders: number },
): CouponCheck => {
  const now = ctx.now ?? new Date();
  if (rule.isActive === false) return { ok: false, reason: "This coupon is not active." };
  if (rule.allowedUsers?.length && !rule.allowedUsers.map(String).includes(String(ctx.userId))) return { ok: false, reason: "This coupon is not available for your account." };
  if (rule.startsAt && new Date(rule.startsAt) > now) return { ok: false, reason: "This coupon is not valid yet." };
  if (rule.expiresAt && new Date(rule.expiresAt) < now) return { ok: false, reason: "This coupon has expired." };
  if (rule.usageLimit != null && (rule.usedCount ?? 0) >= rule.usageLimit) return { ok: false, reason: "This coupon has been fully used." };
  if (ctx.userUses >= (rule.perUserLimit ?? 1)) return { ok: false, reason: "You have already used this coupon." };
  if (rule.firstOrderOnly && ctx.userOrders > 0) return { ok: false, reason: "This coupon is only for your first order." };
  const eligible = ctx.eligibleSubtotal ?? ctx.subtotal;
  if (isRestricted(rule) && eligible <= 0) return { ok: false, reason: "This coupon applies only to selected products, and none are in your cart." };
  const min = Number(rule.minOrder) || 0;
  if (eligible < min) return { ok: false, reason: `Add ₹${r2(min - eligible)} more${isRestricted(rule) ? " of the eligible items" : ""} to use this coupon (minimum ₹${min}).` };
  if (rule.type === "freeship") {
    const fee = r2(Math.max(0, Number(ctx.fee) || 0));
    if (fee <= 0) return { ok: false, reason: "Delivery is already free on this order." };
    return { ok: true, discount: 0, shippingDiscount: fee };
  }
  const discount = discountFor(rule, eligible);
  if (discount <= 0) return { ok: false, reason: "This coupon gives no discount on your cart." };
  return { ok: true, discount };
};
