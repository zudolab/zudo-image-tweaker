# zudo-image-tweaker

A pnpm 11 monorepo: a private workspace root plus `packages/zit/`, the
published `@takazudo/zudo-image-tweaker` package.

## Instructions and skills for agents

`AGENTS.md` is the shared source for every agent, here and in `doc/AGENTS.md` (the docs site; read it before you work in
`doc/`). `CLAUDE.md` beside it imports it and holds only what concerns Claude Code. Change `AGENTS.md`.

These skills are written once in `.agents/skills/`, for every client. If your client does not list them, read the file:

| Skill | Use |
| --- | --- |
| [`l-release`](.agents/skills/l-release/SKILL.md) | Release the npm package. `l-make-release` is the older name and takes the same arguments. |
| [`l-release-audit`](.agents/skills/l-release-audit/SKILL.md) | Compare what is published with what would be released. Read-only. |
| [`l-release-recover`](.agents/skills/l-release-recover/SKILL.md) | Finish an interrupted release of one version. |
| [`l-zudo-bump`](.agents/skills/l-zudo-bump/SKILL.md) | Update `@takazudo/*` packages. |
| [`l-deps-bump`](.agents/skills/l-deps-bump/SKILL.md) | One combined dependency and advisory update of both lockfiles. |

The entries in `.claude/skills` and `.grok/skills` are generated. After a change run
`node scripts/agent-workflows/check.mjs --write`.

## Commands

```sh
pnpm install          # install all workspace dependencies
pnpm build            # build all packages (pnpm -r --if-present build)
pnpm test             # run all tests (pnpm -r --if-present test)
pnpm typecheck        # type-check all packages
pnpm lint             # agent instructions and generated skill entries
pnpm test:agents      # contracts of the skills, release guard and pnpm settings (no network)
pnpm b4push           # all of the above plus check-pack and the doc gate, mirrors ci.yml
```

Scope any command to the package with `pnpm -F @takazudo/zudo-image-tweaker <script>`.

Tests of the real `sips` binary (HEIF, calibrate) run only on macOS; the `macos-sips` job of `ci.yml` covers them. On
Linux they take the fallback path, so a green Linux run says nothing about `sips`.

## Docs site

`doc/` is a standalone `create-zudo-doc` project, deliberately kept OUT of
this pnpm workspace, with its own lockfile. Install and run it separately:

```sh
pnpm -C doc install
pnpm -C doc dev
```

A push to `main` that changes `doc/`, `.agents/`, `.claude/` or the root `AGENTS.md` or `CLAUDE.md` deploys the site to
production (`main-deploy.yml`). The site publishes these instructions and skills under `/docs/agents/` and
`/docs/claude/`: write nothing in them that should not be public.

## Branches

Open pull requests to `develop` when that branch exists on the remote, otherwise to `main`. With `develop`, `main` gets
only release rounds. Merge with a merge commit, never squash or force-push. CI runs on both branches; a push to
`develop` never deploys or publishes.

## Release

Only an explicit request of the owner starts a release; use `l-release`. The version
source-of-truth is `packages/zit/package.json`; publish is tag-driven via
`.github/workflows/release.yml` (`npm publish` on Node 24 with npm trusted
publishing / OIDC; no npm token secret exists or is read). Never publish from a computer, never move a `v*` tag, and do
not rename `release.yml`: npm's trusted publisher is bound to that name.

## Dependencies and exports are a reviewed decision

Do not add a runtime dependency or optional peer, or change the `exports`
map in `packages/zit/package.json`, without flagging it to the owner first.
Version updates of existing dependencies (security, maintenance) are fine.

pnpm is pinned to one version in `packageManager` of the root and of `doc/`. Both `pnpm-workspace.yaml` files hold back
versions younger than 24 hours, except `@takazudo/*`. Do not loosen `minimumReleaseAge`, `allowBuilds` or the exclusions
to get an install through. For an urgent fix add exactly `name@version`.
