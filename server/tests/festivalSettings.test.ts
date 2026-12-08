import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FX_KINDS, cleanEnabled, cleanGreetings } from "../utils/festival.js";
import { THEME_SEASONS } from "../types/index.js";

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
test("the effect names are the eleven the storefront can draw", () => {
  assert.deepEqual([...FX_KINDS], ["snow", "petals", "sparks", "confetti", "stars", "lanterns", "hearts", "leaves", "blossoms", "powder", "bats"]); // keep in step with KINDS in the frontend's fx.core.js
});
test("the festival ids include the ones the storefront's catalogue needs", () => {
  assert.equal(new Set(THEME_SEASONS).size, THEME_SEASONS.length);
  assert.ok(THEME_SEASONS.length >= 40);
  for (const id of ["thrissur_pooram", "onam", "diwali", "holi", "easter", "ramadan", "navratri", "pongal", "chinese_new_year", "carnival", "thanksgiving", "new_years_eve", "independence_day", "football", "summer_games"]) assert.ok((THEME_SEASONS as readonly string[]).includes(id), id);
  for (const id of THEME_SEASONS) assert.match(id, /^[a-z][a-z_]*$/);
});
test("festival switches: known festivals, true or false only, empty when nothing is set", () => {
  assert.equal(cleanEnabled(""), ""); assert.equal(cleanEnabled(undefined), ""); assert.equal(cleanEnabled({}), "");
  assert.deepEqual(JSON.parse(cleanEnabled({ summer: true, christmas: false, nope: true })), { summer: true, christmas: false });
  assert.deepEqual(JSON.parse(cleanEnabled(JSON.stringify({ holi: true }))), { holi: true });
  assert.throws(() => cleanEnabled({ summer: "yes" }), /must be on or off/);
  for (const bad of ["{x", "[]", "5"]) assert.throws(() => cleanEnabled(bad), /not valid/);
});
test("settings: the switches are validated, saved and sent to the storefront", () => {
  const s = src("utils/settings.ts");
  assert.match(s, /festivalsEnabled: ""/);
  assert.match(s, /k === "festivalsEnabled"\) clean\[k\] = cleanEnabled/);
  assert.match(src("controllers/meController.ts"), /dates, enabled, fx:/);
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
