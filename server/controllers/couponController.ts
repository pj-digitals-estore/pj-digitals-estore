import { Request, Response } from "express";
import mongoose from "mongoose";
import Coupon from "../models/Coupon.js";
import CouponRedemption from "../models/CouponRedemption.js";
import Order from "../models/Order.js";
import User from "../models/User.js";
import { HttpError, sendError } from "../utils/http.js";
import { logActivity } from "../utils/activity.js";
import { normalizeCode } from "../utils/coupons.js";

const numOrNull = (v: unknown, label: string, { min = 0, max = 1e7 } = {}) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `${label} must be a number from ${min} to ${max}`);
  return Math.round(n * 100) / 100;
};
const dateOrNull = (v: unknown, label: string) => {
  if (v === null || v === undefined || v === "") return null;
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) throw new HttpError(400, `${label} is not a valid date`);
  return d;
};

/** Reads the editable fields from a request body (all optional on update). */
const readFields = (b: any, creating: boolean) => {
  const out: Record<string, any> = {};
  if (b.description !== undefined) out.description = String(b.description ?? "").trim().slice(0, 120);
  if (creating || b.type !== undefined) {
    if (!["percent", "flat", "freeship"].includes(b.type)) throw new HttpError(400, "Type must be percent, flat or free delivery");
    out.type = b.type;
  }
  if (out.type === "freeship") out.value = 0; // a free-delivery coupon has no amount
  else if (creating || b.value !== undefined) {
    const v = numOrNull(b.value, "Value", { min: 0.01 });
    if (v === null) throw new HttpError(400, "Enter the discount value");
    out.value = v;
  }
  if (out.type === "percent" || (out.type === undefined && b.value !== undefined && b.type === undefined)) {
    // validated against the stored type on update below
  }
  if (b.maxDiscount !== undefined) out.maxDiscount = numOrNull(b.maxDiscount, "Maximum discount");
  if (b.minOrder !== undefined) out.minOrder = numOrNull(b.minOrder, "Minimum order") ?? 0;
  if (b.startsAt !== undefined) out.startsAt = dateOrNull(b.startsAt, "Start date");
  if (b.expiresAt !== undefined) out.expiresAt = dateOrNull(b.expiresAt, "Expiry date");
  if (b.usageLimit !== undefined) {
    const n = numOrNull(b.usageLimit, "Total uses", { min: 1 });
    out.usageLimit = n === null ? null : Math.floor(n);
  }
  if (b.perUserLimit !== undefined) out.perUserLimit = Math.floor(numOrNull(b.perUserLimit, "Uses per customer", { min: 1 }) ?? 1);
  if (b.firstOrderOnly !== undefined) out.firstOrderOnly = b.firstOrderOnly === true || b.firstOrderOnly === "true";
  if (b.isActive !== undefined) out.isActive = b.isActive === true || b.isActive === "true";
  return out;
};

/** Product / category / customer limits. Customers are given as emails. */
const readRules = async (b: any, out: Record<string, any>) => {
  if (b.productIds !== undefined) {
    const ids = (Array.isArray(b.productIds) ? b.productIds : []).map(String);
    if (ids.length > 100) throw new HttpError(400, "At most 100 products per coupon");
    if (ids.some((i: string) => !mongoose.isValidObjectId(i))) throw new HttpError(400, "A product in the list is not valid");
    out.productIds = [...new Set(ids)];
  }
  if (b.categories !== undefined) {
    const cats = (Array.isArray(b.categories) ? b.categories : []).map((c: unknown) => String(c).trim()).filter(Boolean);
    if (cats.length > 30) throw new HttpError(400, "At most 30 categories per coupon");
    out.categories = [...new Set(cats)];
  }
  if (b.allowedEmails !== undefined) {
    const emails = [...new Set(String(Array.isArray(b.allowedEmails) ? b.allowedEmails.join(",") : b.allowedEmails ?? "").split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
    if (emails.length > 200) throw new HttpError(400, "At most 200 customers per coupon");
    const users: any[] = emails.length ? await User.find({ email: { $in: emails } }).select("_id email").lean() : [];
    const found = new Set(users.map((u) => String(u.email).toLowerCase()));
    const missing = emails.filter((e) => !found.has(e));
    if (missing.length) throw new HttpError(400, `No customer account for: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? "…" : ""}`);
    out.allowedUsers = users.map((u) => u._id);
  }
};

const checkSane = (c: { type?: string; value?: number; startsAt?: Date | null; expiresAt?: Date | null }) => {
  if (c.type === "percent" && (c.value ?? 0) > 100) throw new HttpError(400, "A percent coupon can't be more than 100");
  if (c.startsAt && c.expiresAt && c.expiresAt <= c.startsAt) throw new HttpError(400, "The expiry date must be after the start date");
};

// GET /api/admin/coupons
export const adminListCoupons = async (_req: Request, res: Response) => {
  try {
    const rows: any[] = await Coupon.find().sort({ createdAt: -1 }).limit(200).populate("allowedUsers", "email").populate("productIds", "name").lean();
    // the editor works with emails and product names; ids stay on the server side of the form
    res.json({ success: true, data: rows.map((c) => ({ ...c, allowedEmails: (c.allowedUsers || []).map((u: any) => u.email), allowedUsers: undefined, products: (c.productIds || []).map((p: any) => ({ _id: p._id, name: p.name })), productIds: (c.productIds || []).map((p: any) => p._id) })) });
  } catch (error) {
    sendError(res, error, "Failed to load coupons");
  }
};

// POST /api/admin/coupons
export const adminCreateCoupon = async (req: Request, res: Response) => {
  try {
    const code = normalizeCode(req.body?.code);
    if (!code) throw new HttpError(400, "The code must be 3 to 20 letters, digits, - or _");
    const data = readFields(req.body ?? {}, true);
    await readRules(req.body ?? {}, data);
    checkSane(data);
    if (await Coupon.exists({ code })) throw new HttpError(409, `The code ${code} already exists`);
    const coupon: any = await Coupon.create({ ...data, code });
    await logActivity(req, "coupon.created", "Coupon", coupon._id, { code, type: coupon.type, value: coupon.value });
    res.status(201).json({ success: true, data: coupon });
  } catch (error) {
    sendError(res, error, "Failed to create coupon");
  }
};

// PUT /api/admin/coupons/:id   (the code itself can't change: customers may already hold it)
export const adminUpdateCoupon = async (req: Request, res: Response) => {
  try {
    const coupon: any = await Coupon.findById(req.params.id);
    if (!coupon) throw new HttpError(404, "Coupon not found");
    const data = readFields(req.body ?? {}, false);
    await readRules(req.body ?? {}, data);
    checkSane({ type: data.type ?? coupon.type, value: data.value ?? coupon.value, startsAt: data.startsAt !== undefined ? data.startsAt : coupon.startsAt, expiresAt: data.expiresAt !== undefined ? data.expiresAt : coupon.expiresAt });
    coupon.set(data);
    await coupon.save();
    await logActivity(req, "coupon.updated", "Coupon", coupon._id, { code: coupon.code, ...data });
    res.json({ success: true, data: coupon });
  } catch (error) {
    sendError(res, error, "Failed to update coupon");
  }
};

// DELETE /api/admin/coupons/:id   (a coupon that has been used is kept for the records: switch it off instead)
export const adminDeleteCoupon = async (req: Request, res: Response) => {
  try {
    const coupon: any = await Coupon.findById(req.params.id);
    if (!coupon) throw new HttpError(404, "Coupon not found");
    if (coupon.usedCount > 0) throw new HttpError(400, "This coupon has been used. Switch it off instead of deleting it.");
    await coupon.deleteOne();
    await logActivity(req, "coupon.deleted", "Coupon", coupon._id, { code: coupon.code });
    res.json({ success: true });
  } catch (error) {
    sendError(res, error, "Failed to delete coupon");
  }
};

// GET /api/admin/coupons/:id/redemptions   who used the coupon, when, on which orders, and what it cost
export const adminCouponRedemptions = async (req: Request, res: Response) => {
  try {
    const coupon: any = await Coupon.findById(req.params.id).select("code usedCount").lean();
    if (!coupon) throw new HttpError(404, "Coupon not found");
    const rows: any[] = await CouponRedemption.find({ coupon: coupon._id }).sort({ createdAt: -1 }).limit(200).populate("user", "name email").lean();
    const orders: any[] = await Order.find({ checkoutId: { $in: rows.map((r) => r.checkoutId) } }).select("checkoutId orderNumber orderStatus").lean();
    const byCheckout = new Map<string, any[]>();
    for (const o of orders) byCheckout.set(o.checkoutId, [...(byCheckout.get(o.checkoutId) ?? []), { orderNumber: o.orderNumber, orderStatus: o.orderStatus }]);
    const all = await CouponRedemption.aggregate([{ $match: { coupon: coupon._id } }, { $group: { _id: null, goods: { $sum: { $ifNull: ["$goodsDiscountPaise", "$discountPaise"] } }, shipping: { $sum: { $ifNull: ["$shippingDiscountPaise", 0] } }, uses: { $sum: 1 } } }]);
    res.json({
      success: true,
      data: {
        code: coupon.code,
        totals: { uses: all[0]?.uses ?? 0, goodsDiscount: (all[0]?.goods ?? 0) / 100, shippingDiscount: (all[0]?.shipping ?? 0) / 100 },
        rows: rows.map((r) => ({
          at: r.createdAt,
          customer: r.user ? { name: r.user.name, email: r.user.email } : null,
          goodsDiscount: (r.goodsDiscountPaise ?? r.discountPaise ?? 0) / 100,
          shippingDiscount: (r.shippingDiscountPaise ?? 0) / 100,
          orders: byCheckout.get(r.checkoutId) ?? [],
        })),
        truncated: rows.length >= 200,
      },
    });
  } catch (error) {
    sendError(res, error, "Failed to load redemptions");
  }
};
