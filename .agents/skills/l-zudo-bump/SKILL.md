---
name: l-zudo-bump
description: "Plan and, after approval, apply updates of the @takazudo/* packages (zfb, zudo-doc) in this repository. Use for l-zudo-bump or updating first-party dependencies."
user-invocable: true
argument-hint: "[all | @takazudo/package ...] [--dry-run]"
---

# l-zudo-bump [all | @takazudo/package ...] [--dry-run]

Without names, all first-party packages. The plan is read-only, and applying it needs the owner's approval of this plan; a
request that already says to update the named packages is that approval. `--dry-run` always wins: no edit, install or
commit, also together with a request to apply.

## 1. Plan

```bash
node scripts/agent-workflows/resolve-bumps.mjs [names] [--json]
```

It reads both lockfile roots (the repository root and `doc/`). When [l-deps-bump](../l-deps-bump/SKILL.md) already made a
plan in this task, use its first-party rows and do not resolve a second time.

| Action | Meaning |
| --- | --- |
| `bump` | A newer version on the same line. Stable stays stable and `next` stays `next`; the operator stays. |
| `decide` | A spec without a plain version, a prerelease line that has a stable version now, or a broken `latest` tag. Ask. |
| `keep` | `workspace:` and `catalog:` specs, peer ranges, and exact pins of other packages. |

An alias (`"name": "npm:@takazudo/x@1.0.0"`) counts as the package behind it and can be selected by either name. The script
stops when it cannot read a manifest or the registry. Do not fill the gap from memory.

## 2. Check what the update means

- `peer` lines name peers that the plan does not meet, and zfb packages that would end up at different versions. Extend the
  plan until they close. The three `@takazudo/zfb*` pins in `doc/package.json` move together with what `@takazudo/zudo-doc` asks for.
- Read the release notes and `npm diff --diff=<package>@<old> --diff=<package>@<new>`. Note changed defaults, removed
  exports and what `doc/` has to change. The files that came from `create-zudo-doc` (`doc/pages/`,
  `doc/scripts/`) can need the template's changes too.
- Does each override in `doc/pnpm-workspace.yaml` still have its reason?

Show the plan, the reasons and the needed changes. Stop here without approval.

## 3. Apply once

```bash
node scripts/agent-workflows/resolve-bumps.mjs [same names] --apply=<plan id>
```

Then run the install that it names, once for each lockfile. A changed plan id means that the registry or a file
changed: review again. Adapt the code and read the lockfile diff for anything that is not part of the plan. Use only the pinned
pnpm.

## 4. Verify

`pnpm install --frozen-lockfile`, `pnpm -C doc install --frozen-lockfile`, then `pnpm b4push`. Report old and new versions,
checks and open decisions, and open one pull request. This is never a release.

## Release age

Both `pnpm-workspace.yaml` files let a version in 24 hours after its release. `@takazudo/*` is exempt, so the owner's own
releases work at once. For an urgent fix of another package add exactly `name@version` to `minimumReleaseAgeExclude`
with the reason in the pull request, and remove the line once it is older than a day.
