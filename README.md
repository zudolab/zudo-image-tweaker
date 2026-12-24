# zudo-image-tweaker

A monorepo containing the `@takazudo/zudo-image-tweaker` npm package — a
sharp-based image-tweaking toolkit with eleven focused subpath modules:
`/variants`, `/heif`, `/ogp`, `/budget`, `/square`, `/product-photo`,
`/calibrate`, `/composite`, `/blurhash`, `/exif`, and `/browser`.

## Packages

| Package | Description |
|---|---|
| [`@takazudo/zudo-image-tweaker`](./packages/zit/) | The published npm package. See its [README](./packages/zit/README.md) for full usage docs. |

## Development

```sh
pnpm install          # install all workspace dependencies

pnpm build            # build all packages (outputs to packages/zit/dist/)
pnpm typecheck        # type-check all packages
pnpm test             # run all tests

# Scoped commands (faster during development)
pnpm -F @takazudo/zudo-image-tweaker build
pnpm -F @takazudo/zudo-image-tweaker typecheck
pnpm -F @takazudo/zudo-image-tweaker test
pnpm -F @takazudo/zudo-image-tweaker test:watch
```

## Documentation site

The docs site lives in `doc/` and is a standalone project (not part of this
pnpm workspace):

```sh
pnpm -C doc install
pnpm -C doc dev
```

## Release

**Runbook**: run `/l-make-release` (optionally with `patch` / `minor` / `next` /
`stable` / `major`). The skill drives version bumping, changelog prepending, CI
gating and package validation (`publint` + `scripts/check-pack.sh`), then
dispatches `release.yml`, which creates the `v*` tag, publishes and creates the
GitHub Release — nobody pushes a tag by hand — see
[`.claude/skills/l-make-release/SKILL.md`](.claude/skills/l-make-release/SKILL.md).

There is no manual `npm publish`. `release.yml` publishes when dispatched on
`main` with a `version` input (it refuses unless that commit is main's tip with
green CI and a matching `packages/zit/package.json`), or when a person pushes a
`v*` tag. A `dry_run: true` dispatch runs only the build and pack checks. The
version source-of-truth is `packages/zit/package.json`.

**Publish auth is npm trusted publishing (OIDC)** — no npm token is stored
anywhere. The package's trusted publisher on npmjs.com must be: GitHub Actions,
organization `zudolab`, repository `zudo-image-tweaker`, workflow
`release.yml`, environment empty. `release.yml` refuses to publish if any
stored npm credential is visible to the job.

See `packages/zit/CHANGELOG.md` for release history.

## License

MIT — see [LICENSE](./LICENSE).
