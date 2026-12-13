#!/usr/bin/env node
// One-command release from your own machine: tests -> changelog -> version bump -> merge development
// into main -> tag -> push. No website needed. Same file in the server and frontend repos.
//
//   node scripts/release.mjs patch            (1.2.3 -> 1.2.4)  small fixes
//   node scripts/release.mjs minor            (1.2.3 -> 1.3.0)  new features
//   node scripts/release.mjs major            (1.2.3 -> 2.0.0)  big or breaking changes
//   node scripts/release.mjs 44.0.0           an exact version
// Flags: --dry-run (show only), --pr (go through a GitHub pull request, needs `gh`), --skip-tests
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { pathToFileURL } from "node:url";

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

export function nextVersion(current, bump) {
  if (SEMVER.test(bump)) return bump;
  const m = SEMVER.exec(current);
  if (!m) throw new Error(`Current version "${current}" is not X.Y.Z`);
  let [maj, min, pat] = m.slice(1).map(Number);
  if (bump === "major") { maj++; min = 0; pat = 0; }
  else if (bump === "minor") { min++; pat = 0; }
  else if (bump === "patch") { pat++; }
  else throw new Error(`Use patch, minor, major or an exact version like 1.2.3 (got "${bump}")`);
  return `${maj}.${min}.${pat}`;
}

const GROUPS = [["feat", "New"], ["fix", "Fixed"], ["other", "Changed"]];

export function groupCommits(subjects) {
  const out = { feat: [], fix: [], other: [] };
  for (const raw of subjects) {
    const s = raw.trim();
    if (!s || /^Release v\d/.test(s) || /^Merge /.test(s)) continue;
    const m = /^(feat|fix)(\([^)]*\))?!?:\s*(.+)$/i.exec(s);
    if (m) out[m[1].toLowerCase()].push(m[3]);
    else out.other.push(s);
  }
  return out;
}

export function renderSection(version, date, groups) {
  const lines = [`## v${version} - ${date}`, ""];
  let any = false;
  for (const [key, title] of GROUPS) {
    if (!groups[key].length) continue;
    any = true;
    lines.push(`### ${title}`, ...groups[key].map((s) => `- ${s}`), "");
  }
  if (!any) lines.push("- First tagged release.", "");
  return lines.join("\n");
}

export function prependChangelog(existing, section) {
  const header = "# Changelog\n\nNewest first. Written by scripts/release.mjs.\n\n";
  const body = existing && existing.startsWith("# Changelog") ? existing.replace(/^# Changelog\n+(Newest first[^\n]*\n+)?/, "") : existing || "";
  return header + section + "\n" + body;
}

function git(...args) { return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(); }
// pnpm is a .cmd file on Windows, which needs a shell to start; git and gh are real programs.
function run(cmd, args) { execFileSync(cmd, args, { stdio: "inherit", shell: process.platform === "win32" && cmd === "pnpm" }); }
function fail(msg) { console.error(`\nStopped: ${msg}\nNothing was pushed.`); process.exit(1); }

function main() {
  const argv = process.argv.slice(2);
  const flags = new Set(argv.filter((a) => a.startsWith("--")));
  const bump = argv.find((a) => !a.startsWith("--"));
  if (!bump) fail("say which release: patch, minor, major, or an exact version like 44.0.0");
  const dryRun = flags.has("--dry-run");
  const DEV = "development", MAIN = "main";

  git("fetch", "--tags", "origin");
  const branch = git("rev-parse", "--abbrev-ref", "HEAD");
  if (branch !== DEV) fail(`you are on "${branch}". Switch with: git checkout ${DEV}`);
  if (git("status", "--porcelain")) fail("you have uncommitted changes. Commit or stash them first.");
  if (Number(git("rev-list", "--count", `HEAD..origin/${DEV}`)) > 0) fail(`origin/${DEV} has commits you don't have. Run: git pull`);

  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  const version = nextVersion(pkg.version, bump);
  const tag = `v${version}`;
  if (git("tag", "--list", tag)) fail(`tag ${tag} already exists.`);

  let last = "";
  try { last = git("describe", "--tags", "--abbrev=0", "--match", "v*"); } catch { /* no tag yet */ }
  const subjects = last ? git("log", `${last}..HEAD`, "--no-merges", "--pretty=%s").split("\n") : [];
  const date = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD
  const section = renderSection(version, date, groupCommits(subjects));

  console.log(`Release ${tag} (previous: ${last || "none"})\n\n${section}`);
  if (dryRun) { console.log("Dry run: nothing changed."); return; }

  if (!flags.has("--skip-tests")) { console.log("Running tests..."); run("pnpm", ["test"]); }

  const raw = readFileSync("package.json", "utf8");
  writeFileSync("package.json", raw.replace(/("version"\s*:\s*")[^"]+(")/, `$1${version}$2`));
  writeFileSync("CHANGELOG.md", prependChangelog(existsSync("CHANGELOG.md") ? readFileSync("CHANGELOG.md", "utf8") : "", section));
  git("add", "package.json", "CHANGELOG.md");
  git("commit", "-m", `Release ${tag}`);
  run("git", ["push", "origin", DEV]);

  if (flags.has("--pr")) {
    run("gh", ["pr", "create", "--base", MAIN, "--head", DEV, "--title", `Release ${tag}`, "--body", section]);
    run("gh", ["pr", "merge", DEV, "--merge"]);
    run("git", ["fetch", "origin", MAIN]);
    run("git", ["checkout", MAIN]);
    run("git", ["pull", "--ff-only", "origin", MAIN]);
  } else {
    run("git", ["checkout", MAIN]);
    run("git", ["pull", "--ff-only", "origin", MAIN]);
    try { run("git", ["merge", "--no-ff", DEV, "-m", `Release ${tag}`]); }
    catch { git("merge", "--abort"); run("git", ["checkout", DEV]); fail(`merging ${DEV} into ${MAIN} has conflicts. Nothing was pushed to ${MAIN}. Try: node scripts/release.mjs ${bump} --pr`); }
    try { run("git", ["push", "origin", MAIN]); }
    catch { run("git", ["reset", "--hard", `origin/${MAIN}`]); run("git", ["checkout", DEV]); fail(`${MAIN} refused the push (branch protection?). Use: node scripts/release.mjs ${bump} --pr`); }
  }
  run("git", ["tag", "-a", tag, "-m", `Release ${tag}`]);
  run("git", ["push", "origin", tag]);
  run("git", ["checkout", DEV]);
  console.log(`\nDone: ${tag} is on ${MAIN}. GitHub creates the release page from the tag.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); } catch (e) { fail(String(e.stderr || e.message || e).trim()); }
}
