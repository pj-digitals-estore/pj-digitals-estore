import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FX_KINDS, cleanGreetings } from "../utils/festival.js";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("greetings: kept per known festival, trimmed, empty ones dropped", () => {
  assert.equal(cleanGreetings(""), ""); assert.equal(cleanGreetings(undefined), ""); assert.equal(cleanGreetings({}), "");
  assert.deepEqual(JSON.parse(cleanGreetings({ onam: "  Happy   Onam from us!  ", diwali: "", nope: "x" })), { onam: "Happy Onam from us!" });
  assert.deepEqual(JSON.parse(cleanGreetings(JSON.stringify({ vishu: "Vishu ashamsakal" }))), { vishu: "Vishu ashamsakal" });
});
test("greetings: markup and long text are refused, junk is refused", () => {
  assert.throws(() => cleanGreetings({ onam: "<script>alert(1)</script>" }), /cannot contain/);
  assert.throws(() => cleanGreetings({ onam: "a".repeat(81) }), /too long/);
  assert.equal(cleanGreetings({ onam: "a".repeat(80) }) !== "", true);
  for (const bad of ["{not json", "[]", "5"]) assert.throws(() => cleanGreetings(bad), /not valid/);
});
test("the effect names are the five the storefront can draw", () => {
  assert.deepEqual([...FX_KINDS], ["snow", "petals", "sparks", "confetti", "stars"]); // keep in step with KINDS in the frontend's fx.core.js
});
test("settings: effect, strength, decorations and greetings are validated, saved, and sent to the storefront", () => {
  const s = src("utils/settings.ts");
  assert.match(s, /Unknown festival effect/);
  assert.match(s, /Effect strength must be between 0\.1 and 1/);
  assert.match(s, /k === "festivalDecor"/);
  assert.match(s, /festivalFx: "auto",\s*festivalFxIntensity: 0\.8,\s*festivalDecor: true/);
  const me = src("controllers/meController.ts");
  assert.match(me, /fx: settings\?\.festivalFx \?\? "auto"/);
  assert.match(me, /decor: settings\?\.festivalDecor !== false/);
  assert.match(me, /greetings/);
});
