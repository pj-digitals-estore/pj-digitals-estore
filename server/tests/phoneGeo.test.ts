import test from "node:test";
import assert from "node:assert/strict";
import { parsePhone, phoneProblem } from "../utils/phone.js";
import { shapePlace, coordKey, validLatLng, TtlCache } from "../utils/geocode.js";

test("Indian numbers in every common form become +91 E.164", () => {
  for (const v of ["9876543210", "+91 98765 43210", "09876543210", "919876543210", "0091 98765-43210", " 98765 43210 "]) assert.equal(parsePhone(v).e164, "+919876543210", v);
  assert.equal(parsePhone("5876543210").valid, false); // Indian mobiles start 6-9
  assert.equal(parsePhone("98765").valid, false);
  assert.equal(parsePhone("").valid, false);
});

test("other countries need their code and their own rules", () => {
  assert.equal(parsePhone("+971 50 123 4567").e164, "+971501234567");
  assert.equal(parsePhone("+44 7911 123456").e164, "+447911123456");
  assert.equal(parsePhone("+1 (415) 555-2671").e164, "+14155552671");
  assert.equal(parsePhone("+971 12 123 4567").valid, false);
  const x = parsePhone("+999 123456789"); assert.equal(x.valid, false); assert.match(phoneProblem(x)!, /country code/);
  assert.equal(phoneProblem(parsePhone("+919876543210")), null);
  assert.equal(parsePhone("501234567", "971").e164, "+971501234567"); // default dial
});

test("a reverse answer becomes address fields", () => {
  const p = shapePlace({ lat: "9.8933215", lon: "76.7199", display_name: "x, y", address: { house_number: "12", road: "Main Road", suburb: "Muttom", town: "Thodupuzha", state_district: "Idukki", state: "Kerala", postcode: "685 587", country: "India" } })!;
  assert.equal(p.street, "12 Main Road, Muttom"); assert.equal(p.city, "Thodupuzha"); assert.equal(p.state, "Kerala");
  assert.equal(p.zipCode, "685587"); assert.equal(p.lat, 9.893322); assert.deepEqual(p.candidates.slice(0, 2), ["Muttom", "Thodupuzha"]);
  const bare = shapePlace({ lat: 1, lon: 2, address: { village: "Kudayathoor", state: "Kerala" } })!;
  assert.equal(bare.city, "Kudayathoor"); assert.equal(bare.street, "Kudayathoor");
  assert.equal(shapePlace({ lat: "x", lon: 1 }), null); assert.equal(shapePlace(null), null);
});

test("coordinates are checked and cached by rounded key", () => {
  assert.equal(coordKey(9.89332, 76.71991), "9.8933,76.7199");
  assert.equal(validLatLng("91", "10"), null); assert.equal(validLatLng("0", "0"), null); assert.equal(validLatLng("", "1"), null);
  assert.deepEqual(validLatLng("9.9", "76.7"), { lat: 9.9, lng: 76.7 });
  const c = new TtlCache<number>(1000, 2); c.set("a", 1); c.set("b", 2); c.set("c", 3);
  assert.equal(c.get("a"), undefined); assert.equal(c.get("c"), 3);
});
