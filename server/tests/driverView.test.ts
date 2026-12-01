import test from "node:test";
import assert from "node:assert/strict";
import { maskFinishedJob } from "../utils/driverView.js";

const drop = { fullName: "Asha", phone: "+919876543210", street: "12 Main Rd", city: "Thodupuzha", state: "Kerala", zipCode: "685584", location: "Muttom", landmark: "Temple", latitude: 9.9, longitude: 76.7 };
const H = 3600e3, now = Date.parse("2026-11-28T12:00:00Z");

test("active jobs are never masked", () => {
  const j = { status: "on_the_way", updatedAt: new Date(now - 500 * H), drop };
  assert.equal(maskFinishedJob(j, now, 48), j);
});

test("finished jobs keep details for the window, then lose phone, street and pin", () => {
  const fresh = { status: "delivered", updatedAt: new Date(now - 2 * H), drop };
  assert.equal(maskFinishedJob(fresh, now, 48).drop.phone, "+919876543210");
  const old: any = maskFinishedJob({ status: "delivered", updatedAt: new Date(now - 49 * H), drop }, now, 48);
  assert.deepEqual(old.drop, { fullName: "Asha", city: "Thodupuzha", state: "Kerala", location: "Muttom" });
  assert.equal(old.customerDetailsRemoved, true);
  assert.equal((maskFinishedJob({ status: "failed", updatedAt: new Date(now - 1 * H), drop }, now, 0) as any).drop.phone, undefined); // window 0 = always
});
