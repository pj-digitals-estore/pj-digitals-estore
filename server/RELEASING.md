# Releasing (same in the server and frontend repos)

Work and commit on `development` as usual. When you want a new version live:

    git checkout development && git pull
    node scripts/release.mjs patch        # small fixes   1.2.3 -> 1.2.4
    node scripts/release.mjs minor        # new features  1.2.3 -> 1.3.0
    node scripts/release.mjs major        # big changes   1.2.3 -> 2.0.0
    node scripts/release.mjs 44.0.0       # an exact version (use this once, for the first release)

Add `--dry-run` to preview the changelog without changing anything.

What it does: checks you are on `development` with nothing uncommitted, runs `pnpm test`, bumps `version` in
package.json, writes the new section at the top of CHANGELOG.md, commits "Release vX.Y.Z", merges
`development` into `main` (no website, no pull request), tags `vX.Y.Z`, pushes, and returns you to `development`.
Pushing the tag makes `.github/workflows/release.yml` create the GitHub Release page.

If GitHub refuses the push to `main` (branch protection), run the same command with `--pr`; it opens and
merges the pull request from your terminal (needs the GitHub CLI, `gh auth login` once).

Commit messages: no version number needed any more, the tag carries it. Starting a message with `feat:` or
`fix:` puts it under New or Fixed in the changelog; anything else goes under Changed.

Roll back: `git revert -m 1 <merge commit>` on main, or redeploy an older tag. Server deploys still follow `main`.
