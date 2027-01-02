---
name: l-release
description: "Release @takazudo/zudo-image-tweaker end-to-end: bump the version, write the changelog section, bring it to main, wait for CI, validate the package, then dispatch release.yml, which tags, publishes to npm via OIDC and creates the GitHub Release. Use for \"bump version\", \"cut a release\", \"release zit\", \"make a release\", \"make npm release\"."
user-invocable: true
argument-hint: "[major | minor | patch | next | stable]"
---

# l-release [major | minor | patch | next | stable]

One package is published: `packages/zit/package.json` holds its version. Never change the version of the private
root `package.json`. The writes to npm and the tag are done only by `.github/workflows/release.yml`; never run
`npm publish`, push a `v*` tag or move one. To finish a release that stopped halfway, use
[l-release-recover](../l-release-recover/SKILL.md) instead.

## Who decides

An explicit request of the owner for a release authorizes that one release up to the GitHub Release. Print the
proposal of step 2 and go on. Do not ask again about the version, the commit or the dispatch.

Wait for an answer only when

- the request was vague ("let's ship it") and named neither this skill nor a bump;
- the range contains a breaking change, but the version is only a patch bump;
- the current version is a prerelease and the request says neither `next` nor `stable`;
- the audit finds something that should not ship, or a gap that the owner has to judge.

A maintenance task, a merged pull request or a green `develop` is never a release request.

## 1. Read the state

```bash
git fetch origin --tags
git ls-remote --heads origin main develop
node scripts/release/release-guard.mjs status "$(node -p "require('./packages/zit/package.json').version")"
```

Start from a clean checkout of `origin/main`. When the current version has no tag and is not on npm, its bump is
already made: go to step 4 with that version, as long as nothing was merged after the bump. Otherwise ask whether to
include the newer commits in a new version. A tag without an npm version, or the reverse, is a case for
`l-release-recover`.

Freeze the candidate now and write its full SHA down:

- `develop` exists: the head of `origin/develop`. Its newest CI push run must be green. Commits that arrive later wait
  for the next round.
- No `develop`: the head of `origin/main`.

## 2. Audit and version

Follow [l-release-audit](../l-release-audit/SKILL.md) for the frozen SHA. Then:

```bash
node scripts/release/release-guard.mjs next-version [argument]
```

| Argument | From `0.2.0` | From `0.3.0-next.1` | dist-tag |
| --- | --- | --- | --- |
| none | `0.2.1` | `0.3.0` | `latest` |
| `patch` | `0.2.1` | `0.3.1` | `latest` |
| `minor` | `0.3.0` | `0.4.0` | `latest` |
| `stable` | error | `0.3.0` | `latest` |
| `next` | `0.3.0-next.1` | `0.3.0-next.2` | `next` |
| `major` | `1.0.0-next.1` | `1.0.0-next.1` | `next` |

While the package is `0.x`, a breaking change is a `minor` bump and everything else a `patch` bump, always clean and on
`latest`, because a plain `pnpm add` follows `latest`. `next` only previews one specific version ahead of `latest`. Never
run the mainline on `next`, and never copy `next` onto `latest`.

Print current and new version, the frozen SHA, and the changes as Breaking Changes, Features, Fixed and Other
Changes with their short hashes.

## 3. Prepare the release pull request

```bash
git switch -c release/v<version> origin/main
git merge --no-ff <frozen develop SHA>   # only when develop exists; keeps its history
```

Resolve conflicts by what both sides meant, never by taking one side for all files. On that branch make one commit
`chore(release): bump to v<version>` with

- the version in `packages/zit/package.json`;
- a `## <version>` section directly below `# Changelog` in `packages/zit/CHANGELOG.md`, with only the subsections that
  have entries, each entry with its short hash and the pull request or issue it belongs to. The workflow copies this section
  into the GitHub Release and refuses a version without one.

`pnpm install --frozen-lockfile` must still pass. A version bump does not change `pnpm-lock.yaml`; when it does,
find out why. Open the pull request to `main` with the line `Frozen develop: <SHA>` (or `Frozen main: <SHA>`). Merge it
with a merge commit, never squash or rebase, once its CI is green. If merging belongs to someone else, hand it over and stop here.

## 4. Verify exactly one commit

The merge commit on `main` is the release commit. From here on use its full SHA, not a branch name:

```bash
RELEASE_SHA=$(git ls-remote origin refs/heads/main | cut -f1)
gh api "repos/zudolab/zudo-image-tweaker/actions/workflows/ci.yml/runs?head_sha=$RELEASE_SHA&event=push&branch=main" \
  --jq '.workflow_runs[] | [.id, .status, .conclusion, .head_sha, .html_url] | @tsv'
```

Make sure that it is the merge you expect and wait for its CI push run. In a clean checkout of that SHA, after
`pnpm install --frozen-lockfile`:

```bash
bash scripts/check-pack.sh                                   # builds, packs, installs and resolves every export
pnpm -F @takazudo/zudo-image-tweaker exec publint
pnpm -F @takazudo/zudo-image-tweaker exec attw --pack . --profile esm-only
```

A failure stops the release before anything is public. Repair it with a new pull request and begin step 4 again with the
new SHA. Do not reuse results of another SHA.

## 5. Dispatch and watch

```bash
gh api -X POST repos/zudolab/zudo-image-tweaker/actions/workflows/release.yml/dispatches \
  -f ref=main -f "inputs[version]=<version>" -f "inputs[sha]=$RELEASE_SHA"
```

`ref` only says where the run starts; `sha` is the commit that you verified. When `main` has moved, the two differ and
the workflow refuses. Then verify the newer commit (step 4), or leave it out by agreement with the owner. Never
fill in the new SHA without verifying it.

Find the run by `head_sha == RELEASE_SHA` and its creation time, keep its run ID, and watch that ID, not "the latest
run". When it fails, read the log and go on with `l-release-recover`.

## 6. Confirm what was published

```bash
node scripts/release/release-guard.mjs verify-published <version> "$RELEASE_SHA"
node scripts/release/release-guard.mjs status <version>
```

The first command compares the provenance on npm with the commit and checks the dist-tag. Both jobs of the run
(publish and smoke test) must be green. A prerelease under `latest` is reported, not repaired: moving a dist-tag is
the owner's decision.

## 7. Bring main back to develop

Only when `develop` exists, and only after step 6: open a pull request from `main` to `develop` and have it merged
with a merge commit, so that `develop` contains the release commit. Never reset or force-push `develop`.

Report the version and dist-tag, the release commit, the CI and release runs, the npm and GitHub Release links, and what
is still open.
