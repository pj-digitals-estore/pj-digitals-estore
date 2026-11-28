import test from "node:test";
import assert from "node:assert/strict";
import { stageOf, positionInfo, customerDelivery, metresBetween, TRACK_STEPS } from "../utils/tracking.js";

test("each order state maps to the customer's stage", () => {
  assert.equal(stageOf({ orderStatus: "placed", paymentMethod: "cod" }).label, "Order confirmed");
  assert.equal(stageOf({ orderStatus: "placed", paymentMethod: "razorpay", paymentStatus: "pending" }).key, "awaiting_payment");
  assert.equal(stageOf({ orderStatus: "placed", paymentMethod: "razorpay", paymentStatus: "paid" }).key, "confirmed");
  assert.equal(stageOf({ orderStatus: "processing" }).label, "Preparing");
  assert.equal(stageOf({ orderStatus: "processing", readyAt: new Date() }).label, "Ready for dispatch");
  assert.equal(stageOf({ orderStatus: "processing", readyAt: new Date(), delivery: { status: "accepted" } }).key, "ready");
  assert.equal(stageOf({ orderStatus: "shipping", delivery: { status: "picked_up" } }).label, "Picked up");
  assert.equal(stageOf({ orderStatus: "shipping", delivery: { status: "on_the_way" } }).label, "Out for delivery");
  assert.equal(stageOf({ orderStatus: "shipping", delivery: { status: "on_the_way" }, near: true }).label, "Near destination");
  assert.equal(stageOf({ orderStatus: "shipping" }).key, "out_for_delivery"); // no delivery record, shop-handled
  const done = stageOf({ orderStatus: "delivered", delivery: { status: "delivered" }, near: true });
  assert.equal(done.label, "Delivered"); assert.equal(done.terminal, true); assert.equal(done.step, TRACK_STEPS.length - 1);
  const failed = stageOf({ orderStatus: "shipping", delivery: { status: "failed" } });
  assert.equal(failed.label, "Delivery failed"); assert.equal(failed.terminal, true);
  assert.equal(stageOf({ orderStatus: "cancelled", delivery: { status: "on_the_way" } }).key, "cancelled");
  assert.equal(stageOf({ orderStatus: "shipping", delivery: { status: "on_the_way" } }).live, true);
  assert.equal(stageOf({ orderStatus: "processing" }).live, false);
});

test("distance, ETA, freshness and nearness", () => {
  const now = Date.parse("2026-11-28T12:00:00Z");
  const drop = { lat: 9.9, lng: 76.7 };
  const fresh = positionInfo({ lat: 9.91, lng: 76.7, updatedAt: new Date(now - 20_000) }, drop, now)!;
  assert.equal(fresh.fresh, true); assert.ok(fresh.distanceMetres! > 1000 && fresh.distanceMetres! < 1200); assert.equal(fresh.near, false); assert.ok(fresh.etaMinutes! >= 3);
  const close = positionInfo({ lat: 9.9015, lng: 76.7, updatedAt: new Date(now - 5_000) }, drop, now, 400)!;
  assert.equal(close.near, true);
  const stale = positionInfo({ lat: 9.9015, lng: 76.7, updatedAt: new Date(now - 10 * 60_000) }, drop, now, 400)!;
  assert.equal(stale.fresh, false); assert.equal(stale.near, false); // an old fix never says "near"
  assert.equal(positionInfo(null, drop, now), null);
  assert.equal(positionInfo({ lat: 9.9, lng: 76.7, updatedAt: new Date(now) }, null, now)!.distanceMetres, undefined);
  assert.ok(metresBetween(drop, { lat: 9.91, lng: 76.7 }) > 1100);
});

test("customers only see the driver's position while the order is in transit", () => {
  const driver = { fullName: "Ravi", phone: "+919876543210", vehicleType: "bike", vehicleNumber: "KL 38", licenseNumber: "SECRET", currentLocation: { lat: 9.9, lng: 76.7, updatedAt: new Date() } };
  const base = { timeline: [], drop: { latitude: 9.9, longitude: 76.7 }, driver };
  const moving: any = customerDelivery({ ...base, status: "on_the_way" });
  assert.ok(moving.driverLocation); assert.equal(moving.driver.licenseNumber, undefined);
  assert.equal((customerDelivery({ ...base, status: "accepted" }) as any).driverLocation, undefined);
  assert.equal((customerDelivery({ ...base, status: "delivered" }) as any).driverLocation, undefined);
  assert.equal(customerDelivery(null), null);
});
