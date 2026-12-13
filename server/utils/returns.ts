// Return-request rules, kept pure (no database) so every case can be tested. Money is integer paise.
import { paiseOf } from "./money.js";

/** [code, label, photo needed]. "changed_mind" is only offered when the shop's policy accepts it. */
export const RETURN_REASONS: [string, string, boolean][] = [
  ["damaged", "Item arrived damaged or broken", true],
  ["wrong_item", "Wrong item delivered", true],
  ["not_as_described", "Not as described on the page", true],
  ["quality", "Faulty or poor quality", true],
  ["missing", "Item missing from the order", false],
  ["changed_mind", "I changed my mind", false],
];
export const returnReason = (code?: string) => RETURN_REASONS.find(([c]) => c === code);
export const returnReasonLabel = (code?: string) => returnReason(code)?.[1] ?? code ?? "";
/** Reasons the customer may choose under the current policy. */
export const allowedReasons = (acceptsChangeOfMind: boolean) => RETURN_REASONS.filter(([c]) => c !== "changed_mind" || acceptsChangeOfMind);

export const MAX_PHOTOS = 3;

/** Is the request still inside the window that starts when the order was delivered? */
export const windowOpen = (deliveredAt: Date | string | undefined, hours: number, now: Date = new Date()) => {
  if (!deliveredAt) return false;
  const t = new Date(deliveredAt).getTime();
  if (!Number.isFinite(t)) return false;
  return now.getTime() - t <= Math.max(0, hours) * 3600_000;
};

/** Whole hours left in the window (0 when closed), for "2 hours left" wording. */
export const hoursLeft = (deliveredAt: Date | string | undefined, hours: number, now: Date = new Date()) => {
  if (!windowOpen(deliveredAt, hours, now)) return 0;
  return Math.max(0, Math.ceil((new Date(deliveredAt as any).getTime() + hours * 3600_000 - now.getTime()) / 3600_000));
};

export type OrderLine = { product: any; name?: string; quantity: number; price: number };
export type Picked = { product: string; name: string; quantity: number; price: number };
export type PickResult = { ok: true; items: Picked[] } | { ok: false; error: string };

/**
 * Checks the items a customer wants to send back. `already` is how many of each product were
 * already approved for return on this order. Quantities are whole numbers from 1 up to what is left.
 */
export const pickItems = (lines: OrderLine[], wanted: unknown, already: Record<string, number> = {}): PickResult => {
  if (!Array.isArray(wanted) || wanted.length === 0) return { ok: false, error: "Choose the items you want to return." };
  const out: Picked[] = [];
  const seen = new Set<string>();
  for (const w of wanted) {
    const id = String((w as any)?.product ?? "");
    const qty = Number((w as any)?.quantity);
    const line = lines.find((l) => String(l.product?._id ?? l.product) === id);
    if (!line) return { ok: false, error: "One of the items is not part of this order." };
    if (seen.has(id)) return { ok: false, error: "Each item can only be listed once." };
    seen.add(id);
    const left = line.quantity - (already[id] ?? 0);
    if (!Number.isInteger(qty) || qty < 1) return { ok: false, error: "Quantities must be whole numbers, 1 or more." };
    if (qty > left) return { ok: false, error: left <= 0 ? `${line.name || "This item"} has already been returned.` : `You can return at most ${left} of ${line.name || "this item"}.` };
    out.push({ product: id, name: line.name || "", quantity: qty, price: line.price });
  }
  return { ok: true, items: out };
};

export type PricedOrder = { subtotal?: number; discount?: number; tax?: number; items?: OrderLine[] };

/**
 * What the chosen items are worth to the customer, in paise: their share of the goods after any
 * coupon or points discount, plus the same share of GST. Delivery fee is not included (the admin can
 * add it when the problem was ours). Rounded to the nearest paisa.
 */
export const proposedRefundPaise = (order: PricedOrder, picked: Picked[]) => {
  const itemsPaise = picked.reduce((s, p) => s + paiseOf(p.price) * p.quantity, 0);
  const goods = (order.items ?? []).reduce((s, l) => s + paiseOf(l.price) * l.quantity, 0);
  const subtotal = order.subtotal != null ? paiseOf(order.subtotal) : goods;
  if (subtotal <= 0 || itemsPaise <= 0) return 0;
  const net = Math.max(0, subtotal - paiseOf(order.discount)) + Math.max(0, paiseOf(order.tax));
  return Math.min(net, Math.round((itemsPaise / subtotal) * net));
};

/** A note is required for "other" style situations and when rejecting. */
export const cleanNote = (v: unknown, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "");
