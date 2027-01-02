---
name: l-release-recover
description: "Finish an interrupted release of one @takazudo/zudo-image-tweaker version from its real state and do only the missing steps. Use for l-release-recover, a failed Release run, or a version with a tag but no npm package or GitHub Release."
user-invocable: true
argument-hint: "<version>"
---

# l-release-recover <version>

Continue one known version. This never starts a new release, changes the version or repeats a finished step. Without a
version, ask. The request that started the release still covers its missing steps; without such a request, ask the owner.

## 1. Read what is done

```bash
git fetch origin --tags
node scripts/release/release-guard.mjs status <version>
```

It prints the commit of the tag, the commit in the npm provenance, the dist-tags, and whether the GitHub Release exists. Read the
Release runs of that version too, and wait for one that is still running. Notes, chat messages and local tags are only
hints. When something cannot be read, stop: unknown is not absent.

## 2. Do the missing step

| Tag | npm | GitHub Release | Do |
| --- | --- | --- | --- |
| none | none | none | The release never started. Go on with [l-release](../l-release/SKILL.md): at step 3 when the bump is not on `main`, else at step 4. |
| commit T | none | any | Dispatch again (below) for T. |
| commit T | built from T | none | Dispatch again for T; the workflow skips the publish and creates only the Release. |
| commit T | built from T | exists | Nothing to publish. Check the smoke job, then l-release steps 6 and 7. |
| commit T | another commit | any | Stop and report. Never publish again. |
| commit T | `commit: null` | any | npm can show a version before its provenance. Read the status again after a few minutes, then stop and report. Never publish again. |
| none | exists | any | Stop and report. Do not create a tag by hand. |

```bash
gh api -X POST repos/zudolab/zudo-image-tweaker/actions/workflows/release.yml/dispatches \
  -f ref=<main, or v<version> when main has moved past T> -f "inputs[version]=<version>" -f "inputs[sha]=<T>"
```

The ref must be at T. The workflow repeats every check, keeps the tag where it is and publishes only what is missing.
Re-running the failed jobs of the original run does the same.

- A failure of the network or of the registry: try once more, then report.
- A guard failure published nothing. Repair its cause; do not work around it.
- `E404` or `ENEEDAUTH` while publishing: compare the trusted publisher on npmjs.com with the header of
  `release.yml`. Only the owner changes it. Never add an npm token.
- The fix needs another commit, but the tag exists: leave the tag, and release a new version.
- A bad version is already on npm: a new version replaces it. Deprecating or moving a dist-tag is the owner's decision.

## 3. Confirm

Follow steps 6 and 7 of `l-release`. Report what was done already, what this run did and what is missing, with SHAs and run
URLs.
