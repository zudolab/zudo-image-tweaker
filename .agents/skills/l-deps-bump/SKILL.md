---
name: l-deps-bump
description: "Plan and, after approval, apply one combined dependency update of both lockfiles: first-party, third-party and security advisories, with an audit before and after. Use for l-deps-bump, dependency maintenance or advisories."
user-invocable: true
argument-hint: "[all | package ...] [--dry-run]"
---

# l-deps-bump [all | package ...] [--dry-run]

One inventory of both lockfile roots, one plan, one install for each. `--dry-run` always wins and writes nothing in the
repository. Applying needs the owner's approval of the plan.

## 1. Plan once

```bash
node scripts/agent-workflows/resolve-bumps.mjs [names] --composite --json > <file outside the repository>
```

The file holds the plan id, the rows, open peers, the overrides and the `pnpm audit` result of each lockfile as the
baseline. An audit that is `unknown` is not clean: find out why before going on. The actions are explained in
[l-zudo-bump](../l-zudo-bump/SKILL.md). For third-party packages:

- `bump` stays inside the caret range of the current version and respects the release age.
- `keep` with "exact pin" is deliberate. Change it only with a reason of its own. `@huggingface/transformers` is pinned as a
  peer and as a devDependency: both move together or not at all.
- A new major version is a separate decision and a separate pull request.
- "consumers of the published package get this range" marks a runtime dependency. It belongs in the changelog of the next release.

GitHub Actions pins are not in this plan; Dependabot proposes them.

## 2. Review

- First-party rows: step 2 of `l-zudo-bump`, from this same plan.
- Advisories: find the version that fixes each one and who pulls it in (`pnpm why <package>`, or `pnpm -C doc why
  <package>`). Prefer an update of the parent. A scoped override (`"parent>package"`) with its reason in a comment
  is the last choice. Never use `pnpm audit --fix`, or ignore an advisory to get a clean list.
- Overrides: does the parent still need each one?
- A new install script in `allowBuilds` is a decision of its own.

Show one table with old version, new version, reason and risk. Stop here without approval.

## 3. Apply once

Run the same command again with `--apply=<plan id>` and without the output file, then make the approved edits that the
script leaves to you (catalog, overrides), and run the install that it names once for each lockfile. Follow steps 3 and 4
of `l-zudo-bump` for the rest.

## 4. Compare the audit

```bash
node scripts/agent-workflows/resolve-bumps.mjs --compare=<plan file>
```

Report fixed, added and remaining advisories for each lockfile, and explain each added one. Open one pull request. This is
never a release.
