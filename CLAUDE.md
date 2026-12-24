# zudo-image-tweaker

A pnpm 11 monorepo: a private workspace root plus `packages/zit/`, the
published `@takazudo/zudo-image-tweaker` package.

## Commands

```sh
pnpm install          # install all workspace dependencies
pnpm build             # build all packages (pnpm -r --if-present build)
pnpm test              # run all tests (pnpm -r --if-present test)
pnpm typecheck          # type-check all packages
pnpm b4push             # run build + test + typecheck + check-pack, mirrors ci.yml
```

Scope any command to the package with `pnpm -F @takazudo/zudo-image-tweaker <script>`.

## Docs site

`doc/` is a standalone `create-zudo-doc` project, deliberately kept OUT of
this pnpm workspace. Install and run it separately:

```sh
pnpm -C doc install
pnpm -C doc dev
```

## Release

Releases are cut with the `/l-make-release` Claude Code skill. The version
source-of-truth is `packages/zit/package.json`; publish is tag-driven via
`.github/workflows/release.yml` (`npm publish` on Node 24 with npm trusted
publishing / OIDC; no npm token secret exists or is read).

## Dependencies and exports are a reviewed decision

Do not add a runtime dependency or optional peer, or change the `exports`
map in `packages/zit/package.json`, without flagging it to the owner first.
Version updates of existing dependencies (security, maintenance) are fine.
