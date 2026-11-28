// Order tracking: one customer-facing stage, worked out from the order and its delivery. Pure, so it is tested.
// Nothing here changes the stored order/delivery statuses (settlements and refunds depend on them).

export const TRACK_STEPS = [
  { key: "confirmed", label: "Order confirmed" },
  { key: "preparing", label: "Preparing" },
  { key: "ready", label: "Ready for dispatch" },
  { key: "picked_up", label: "Picked up" },
  { key: "out_for_delivery", label: "Out for delivery" },
  { key: "near", label: "Near destination" },
  { key: "delivered", label: "Delivered" },
] as const;

export type Stage = { key: string; label: string; step: number; steps: readonly { key: string; label: string }[]; terminal: boolean; live: boolean };
const idx = (k: string) => TRACK_STEPS.findIndex((s) => s.key === k);

export const stageOf = (o: { orderStatus?: string; paymentMethod?: string; paymentStatus?: string; readyAt?: Date | string | null; delivery?: { status?: string } | null; near?: boolean }): Stage => {
  const make = (key: string, label: string, step: number, terminal = false): Stage => ({ key, label, step, steps: TRACK_STEPS, terminal, live: ["picked_up", "out_for_delivery", "near"].includes(key) });
  const dStatus = o.delivery?.status;
  if (o.orderStatus === "cancelled") return make("cancelled", "Cancelled", -1, true);
  if (o.orderStatus === "delivered" || dStatus === "delivered") return make("delivered", "Delivered", idx("delivered"), true);
  if (dStatus === "failed") return make("failed", "Delivery failed", idx("out_for_delivery"), true);
  if (dStatus === "on_the_way") return o.near ? make("near", "Near destination", idx("near")) : make("out_for_delivery", "Out for delivery", idx("out_for_delivery"));
  if (dStatus === "picked_up") return o.near ? make("near", "Near destination", idx("near")) : make("picked_up", "Picked up", idx("picked_up"));
  if (o.orderStatus === "shipping") return make("out_for_delivery", "Out for delivery", idx("out_for_delivery"));
  if (o.orderStatus === "placed" && o.paymentMethod === "razorpay" && o.paymentStatus !== "paid") return make("awaiting_payment", "Waiting for payment", -1);
  if (o.orderStatus === "processing") return o.readyAt ? make("ready", "Ready for dispatch", idx("ready")) : make("preparing", "Preparing", idx("preparing"));
  return make("confirmed", "Order confirmed", idx("confirmed"));
};

// ---- live position ----
const R = 6371000;
const rad = (d: number) => (d * Math.PI) / 180;
export const metresBetween = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
};

export const nearMetres = () => Math.max(50, Number(process.env.NEAR_DELIVERY_METRES) || 400);
export const STALE_MS = 3 * 60_000; // a position older than this is shown as "last seen", not as live

const okPoint = (p: any) => p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng));

/** Where the driver is relative to the drop, how far, a rough time, and whether the fix is still fresh. */
export const positionInfo = (driver: { lat?: number; lng?: number; updatedAt?: Date | string } | null | undefined, drop: { lat?: number; lng?: number } | null | undefined, nowMs = Date.now(), near = nearMetres()) => {
  if (!okPoint(driver)) return null;
  const at = driver!.updatedAt ? new Date(driver!.updatedAt).getTime() : 0;
  const fresh = at > 0 && nowMs - at <= STALE_MS;
  const out: { lat: number; lng: number; updatedAt?: string; fresh: boolean; distanceMetres?: number; etaMinutes?: number; near: boolean } = {
    lat: Number(driver!.lat), lng: Number(driver!.lng), updatedAt: at ? new Date(at).toISOString() : undefined, fresh, near: false,
  };
  if (okPoint(drop)) {
    const d = metresBetween({ lat: out.lat, lng: out.lng }, { lat: Number(drop!.lat), lng: Number(drop!.lng) });
    out.distanceMetres = Math.round(d);
    out.etaMinutes = Math.max(1, Math.round((d * 1.35) / (22_000 / 60))); // road factor 1.35, town speed 22 km/h: an estimate
    out.near = fresh && d <= near;
  }
  return out;
};

/** What a customer may see of a delivery: the driver's position only while the order is in transit. */
export const customerDelivery = (delivery: any, nowMs = Date.now()) => {
  if (!delivery) return null;
  const d = typeof delivery.toObject === "function" ? delivery.toObject() : delivery;
  const inTransit = ["picked_up", "on_the_way"].includes(d.status);
  const driver = d.driver && typeof d.driver === "object" ? { fullName: d.driver.fullName, phone: d.driver.phone, vehicleType: d.driver.vehicleType, vehicleNumber: d.driver.vehicleNumber } : undefined;
  const pos = inTransit ? positionInfo(d.driver?.currentLocation, { lat: d.drop?.latitude, lng: d.drop?.longitude }, nowMs) : null;
  return { status: d.status, timeline: d.timeline, driver, driverLocation: pos || undefined };
};
