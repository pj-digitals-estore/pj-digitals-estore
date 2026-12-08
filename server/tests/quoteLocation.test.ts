import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const s = readFileSync(new URL("../controllers/ordersController.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const q = s.slice(s.indexOf("export const getQuote"), s.indexOf("export const getQuote") + 2500);

test("the delivery quote accepts the area of a new address, but a saved address always wins", () => {
  assert.match(q, /typeof req\.query\.location === "string" && !req\.query\.addressId/);
  assert.match(q, /\.slice\(0, 80\)/, "the typed area is length-limited");
  assert.match(q, /typedArea \? \{ location: typedArea \} : await Address\.findOne\(wanted\)/);
  assert.match(q, /deliveryRuleFor\(addr\?\.location, settings\)/, "it still goes through the same pricing rule");
});
