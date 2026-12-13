import { Request, Response } from "express";
import Order from "../models/Order.js";
import Refund from "../models/Refund.js";
import ReturnRequest from "../models/ReturnRequest.js";
import { HttpError, sendError } from "../utils/http.js";
import { logActivity } from "../utils/activity.js";
import { notify, notifyAdmins } from "../utils/notify.js";
import { loadBrand } from "../utils/brand.js";
import { destroyImages, ImageError, uploadImage } from "../utils/imageStore.js";
import { checkRefundAmount, refundablePaise } from "../utils/refunds.js";
import { allowedReasons, cleanNote, hoursLeft, MAX_PHOTOS, pickItems, proposedRefundPaise, returnReason, returnReasonLabel, windowOpen } from "../utils/returns.js";

const rupees = (paise: number) => Math.round(paise) / 100;
const present = (r: any) => {
  const o = r.toObject ? r.toObject() : r;
  return { ...o, reasonLabel: returnReasonLabel(o.reason), proposed: rupees(o.proposedPaise ?? 0), refundAmount: o.refundPaise != null ? rupees(o.refundPaise) : undefined };
};
const policy = () => loadBrand().brand.policies;

/** Quantity per product already approved for return on this order. */
const approvedQty = async (orderId: any) => {
  const rows: any[] = await ReturnRequest.find({ order: orderId, status: "approved" }).select("items").lean();
  const out: Record<string, number> = {};
  for (const r of rows) for (const it of r.items || []) out[String(it.product)] = (out[String(it.product)] ?? 0) + it.quantity;
  return out;
};

// GET /api/orders/returns/mine   the customer's own requests (newest first), plus the rules the form needs
export const myReturns = async (req: Request, res: Response) => {
  try {
    const p = policy();
    const rows = await ReturnRequest.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(100);
    res.json({
      success: true,
      data: rows.map(present),
      rules: { windowHours: p.returnWindowHours, reasons: allowedReasons(!!p.acceptsChangeOfMind).map(([code, label, photo]) => ({ code, label, photo })), maxPhotos: MAX_PHOTOS },
    });
  } catch (error) {
    sendError(res, error, "Failed to load your returns");
  }
};

// POST /api/orders/:id/return   multipart: reason, note?, items (JSON [{product, quantity}]), up to 3 "images"
export const createReturn = async (req: Request, res: Response) => {
  const files = ((req as any).files as Express.Multer.File[] | undefined) ?? [];
  let uploaded: string[] = [];
  try {
    const order: any = await Order.findById(req.params.id);
    if (!order || String(order.user) !== String(req.user._id)) throw new HttpError(404, "Order not found");
    if (order.orderStatus !== "delivered") throw new HttpError(400, "You can ask for a return once the order has been delivered.");
    const p = policy();
    if (!windowOpen(order.deliveredAt ?? order.updatedAt, p.returnWindowHours)) {
      throw new HttpError(400, `The ${p.returnWindowHours}-hour return window for this order has closed. Contact support from the Help page.`);
    }
    const reason = returnReason(String(req.body?.reason));
    if (!reason || !allowedReasons(!!p.acceptsChangeOfMind).some(([c]) => c === reason[0])) throw new HttpError(400, "Choose a reason for the return.");
    if (files.length > MAX_PHOTOS) throw new HttpError(400, `You can add up to ${MAX_PHOTOS} photos.`);
    if (reason[2] && files.length === 0) throw new HttpError(400, "Please add a clear photo of the problem.");
    const note = cleanNote(req.body?.note);
    if (!note && !reason[2] && reason[0] === "missing") throw new HttpError(400, "Tell us which item is missing.");

    let wanted: unknown = [];
    try { wanted = JSON.parse(String(req.body?.items ?? "[]")); } catch { /* handled as "nothing chosen" */ }
    const picked = pickItems(order.items, wanted, await approvedQty(order._id));
    if (!picked.ok) throw new HttpError(400, picked.error);
    if (await ReturnRequest.exists({ order: order._id, status: "requested" })) throw new HttpError(409, "You already have a return request open for this order.");

    uploaded = (await Promise.all(files.map((f) => uploadImage(f, "returns")))).map((r) => r.secure_url);
    const doc = await ReturnRequest.create({
      order: order._id, orderNumber: order.orderNumber, user: req.user._id, shop: order.shop,
      items: picked.items, reason: reason[0], note: note || undefined, images: uploaded,
      proposedPaise: proposedRefundPaise(order, picked.items),
    });
    uploaded = []; // saved: the photos now belong to the request
    await notifyAdmins({ type: "support", title: `Return requested: ${order.orderNumber}`, body: `${reason[1]} (${picked.items.length} item${picked.items.length === 1 ? "" : "s"})`, data: { returnId: doc._id, orderId: order._id } });
    res.status(201).json({ success: true, data: present(doc) });
  } catch (error: any) {
    if (uploaded.length) await destroyImages(uploaded);
    if (error instanceof ImageError) return res.status(400).json({ success: false, message: error.message });
    if (error?.code === 11000) return res.status(409).json({ success: false, message: "You already have a return request open for this order." });
    sendError(res, error, "Failed to send your return request");
  }
};

// PUT /api/orders/returns/:rid/cancel   the customer withdraws a request nobody has decided yet
export const cancelReturn = async (req: Request, res: Response) => {
  try {
    const doc: any = await ReturnRequest.findOneAndUpdate({ _id: req.params.rid, user: req.user._id, status: "requested" }, { status: "cancelled" }, { new: true });
    if (!doc) throw new HttpError(409, "This request can no longer be withdrawn.");
    res.json({ success: true, data: present(doc) });
  } catch (error) {
    sendError(res, error, "Failed to withdraw the request");
  }
};

// GET /api/admin/returns?status=requested|approved|rejected|cancelled   (default: waiting for a decision)
export const adminListReturns = async (req: Request, res: Response) => {
  try {
    const status = typeof req.query.status === "string" && ["requested", "approved", "rejected", "cancelled"].includes(req.query.status) ? req.query.status : "requested";
    const rows: any[] = await ReturnRequest.find({ status }).sort({ createdAt: -1 }).limit(100).populate("user", "name email phone").populate("shop", "name").populate("order", "totalAmount paymentStatus refundedPaise paymentMethod");
    const waiting = await ReturnRequest.countDocuments({ status: "requested" });
    res.json({
      success: true,
      data: rows.map((r) => ({ ...present(r), refundable: r.order ? rupees(refundablePaise(r.order)) : 0 })),
      waiting,
    });
  } catch (error) {
    sendError(res, error, "Failed to load return requests");
  }
};

// PUT /api/admin/returns/:id/approve   body: { amount?, chargeShop?, note? }   creates a pending Refund
export const adminApproveReturn = async (req: Request, res: Response) => {
  try {
    const doc: any = await ReturnRequest.findById(req.params.id);
    if (!doc || doc.status !== "requested") throw new HttpError(409, "This request is not waiting for a decision.");
    const order: any = await Order.findById(doc.order);
    if (!order) throw new HttpError(404, "Order not found");
    const pending = (await Refund.aggregate([{ $match: { order: order._id, status: "pending" } }, { $group: { _id: null, p: { $sum: "$amountPaise" } } }]))[0]?.p ?? 0;
    const input = req.body?.amount === undefined || req.body?.amount === "" ? rupees(doc.proposedPaise) : req.body.amount;
    const check = checkRefundAmount(input, order, pending);
    if (!check.ok) throw new HttpError(400, check.error);

    // the status change is the lock: only one admin can approve a request, and only once
    const locked: any = await ReturnRequest.findOneAndUpdate(
      { _id: doc._id, status: "requested" },
      { status: "approved", decidedBy: req.user._id, decidedAt: new Date(), refundPaise: check.paise, decisionNote: cleanNote(req.body?.note) || undefined },
      { new: true },
    );
    if (!locked) throw new HttpError(409, "Someone else just decided this request.");
    let refund: any;
    try {
      refund = await Refund.create({
        order: order._id, orderNumber: order.orderNumber, user: order.user, amountPaise: check.paise, reason: "item_issue",
        note: `Return: ${returnReasonLabel(doc.reason)}`.slice(0, 300), chargeShop: req.body?.chargeShop === true && !!order.shop, requestedBy: req.user._id,
      });
    } catch (e) {
      await ReturnRequest.updateOne({ _id: doc._id }, { status: "requested", $unset: { decidedBy: 1, decidedAt: 1, refundPaise: 1, decisionNote: 1 } }); // put it back so it can be tried again
      throw e;
    }
    await ReturnRequest.updateOne({ _id: doc._id }, { refund: refund._id });
    await logActivity(req, "return.approved", "Order", order._id, { returnId: doc._id, refund: refund._id, amount: rupees(check.paise) });
    await notify(doc.user, { type: "payment", title: `Return approved: ${order.orderNumber}`, body: `We are refunding ₹${rupees(check.paise)}. It can take a few days to show in your account.`, data: { orderId: order._id } });
    res.json({ success: true, data: present({ ...locked.toObject(), refund: refund._id }) });
  } catch (error) {
    sendError(res, error, "Failed to approve the return");
  }
};

// PUT /api/admin/returns/:id/reject   body: { note }   (the customer is told why)
export const adminRejectReturn = async (req: Request, res: Response) => {
  try {
    const note = cleanNote(req.body?.note);
    if (note.length < 3) throw new HttpError(400, "Tell the customer why the request is rejected.");
    const doc: any = await ReturnRequest.findOneAndUpdate({ _id: req.params.id, status: "requested" }, { status: "rejected", decisionNote: note, decidedBy: req.user._id, decidedAt: new Date() }, { new: true });
    if (!doc) throw new HttpError(409, "This request is not waiting for a decision.");
    await logActivity(req, "return.rejected", "Order", doc.order, { returnId: doc._id });
    await notify(doc.user, { type: "support", title: `Return not approved: ${doc.orderNumber}`, body: note, data: { orderId: doc.order } });
    res.json({ success: true, data: present(doc) });
  } catch (error) {
    sendError(res, error, "Failed to reject the return");
  }
};
