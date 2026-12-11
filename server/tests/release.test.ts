import test from "node:test";
import assert from "node:assert/strict";
// @ts-ignore plain ES module script
import { nextVersion, groupCommits, renderSection, prependChangelog } from "../scripts/release.mjs";
test("nextVersion bumps and accepts exact versions", () => {
  assert.equal(nextVersion("1.2.3", "patch"), "1.2.4");
  assert.equal(nextVersion("1.2.3", "minor"), "1.3.0");
  assert.equal(nextVersion("1.2.3", "major"), "2.0.0");
  assert.equal(nextVersion("1.0.0", "44.0.0"), "44.0.0");
  assert.throws(() => nextVersion("1.2.3", "big"));
});
test("commits are grouped, merges and release commits skipped", () => {
  const g = groupCommits(["feat: wishlists", "fix(cart): stop double add", "Fix!: nope", "Pin auto-fill", "Merge pull request #3", "Release v1.0.0", ""]);
  assert.deepEqual(g.feat, ["wishlists"]);
  assert.deepEqual(g.fix, ["stop double add", "nope"]);
  assert.deepEqual(g.other, ["Pin auto-fill"]);
});
test("section and changelog render newest first", () => {
  const s = renderSection("1.1.0", "2026-12-12", groupCommits(["feat: a", "b"]));
  assert.match(s, /^## v1\.1\.0 - 2026-12-12\n\n### New\n- a\n\n### Changed\n- b\n/);
  const first = prependChangelog("", s);
  const second = prependChangelog(first, renderSection("1.2.0", "2026-12-13", groupCommits([])));
  assert.ok(second.indexOf("v1.2.0") < second.indexOf("v1.1.0"));
  assert.equal(second.match(/^# Changelog/gm).length, 1);
  assert.match(second, /First tagged release/);
});
