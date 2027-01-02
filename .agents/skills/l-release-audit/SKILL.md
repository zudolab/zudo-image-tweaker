---
name: l-release-audit
description: "Compare the published @takazudo/zudo-image-tweaker with what a release would ship: package contents, documentation, changelog, version level and CI. Read-only. Use before a release or for l-release-audit."
user-invocable: true
argument-hint: "[base version or SHA] [candidate SHA]"
---

# l-release-audit [base] [candidate]

Read only. Do not edit, commit, push, dispatch, comment or open anything, and do not write into the checkout. `git fetch` and
files in a temporary directory are the exceptions.

## What to compare

- Base: the version that `npm view @takazudo/zudo-image-tweaker dist-tags` shows for the channel, at the commit that
  `node scripts/release/release-guard.mjs status <version>` reads from its provenance. For a stable release after
  prereleases take the last stable version. An unreadable base makes the audit unknown: stop.
- Candidate: the given SHA, else the head of `origin/develop`, or of `origin/main` without a `develop` branch.

Name both full SHAs in the report.

## Steps

1. `git log --oneline <base>..<candidate>` and `git diff --stat <base> <candidate>`. In a shallow clone fetch the history
   first.
2. What consumers get. Clone the repository into a temporary directory, check the candidate out there, install and build
   it, and compare the packed files. An export without `.git` does not install, because `prepare` sets up git hooks.

   ```bash
   npm diff --diff=@takazudo/zudo-image-tweaker@<base version> --diff=<temporary directory>/packages/zit
   ```

   Look at `exports`, `files`, `engines`, runtime and peer dependencies, the files in `model/`, types, defaults and
   thrown errors. A new dependency, peer or export needs a recorded decision of the owner.
3. For each change that a consumer can see, check that `README.md`, `packages/zit/README.md`, `doc/src/content/docs/` and
   `doc/examples-check/` say the same. Give path and line of each gap. `packages/zit/CHANGELOG.md` gets its section only in the
   release commit; for a release commit check that the section covers the range.
4. Recommend the level by the rule in [l-release](../l-release/SKILL.md) step 2, with the commits that decide it. Judge
   the diff too: a breaking change can be missing its `!`.
5. CI of exactly the candidate SHA: the newest push run, its result and URL. Anything but success is open. Name what
   this CI does not prove, for example a cancelled `macos-sips` job.

## Report

Base, candidate, what ships, unexpected changes, gaps with the correction for each, the level, CI, and what could not be
read. Repeat the audit when the candidate changes.
