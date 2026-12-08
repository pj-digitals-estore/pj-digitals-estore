import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const s = readFileSync(new URL("../server.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the shop's settings answer is kept for 30 seconds at most (it carries the festival theme)", () => {
  assert.match(s, /app\.use\("\/api\/meta", publicCache\(30, 30\), MetaRouter\)/);
  assert.ok(!/publicCache\(60\), MetaRouter/.test(s));
});
