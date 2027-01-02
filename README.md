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

**Runbook**: the `l-release` skill (optionally with `patch` / `minor` / `next` /
`stable` / `major`; `l-make-release` is its older name) —
[`.agents/skills/l-release/SKILL.md`](.agents/skills/l-release/SKILL.md). It
audits the candidate, makes the version and changelog pull request, validates the
merged commit, then dispatches `release.yml`, which creates the `v*` tag, publishes
and creates the GitHub Release. `l-release-recover` finishes a release that stopped
halfway.

There is no manual `npm publish`. `release.yml` publishes when dispatched with a
`version` and the full `sha` of the verified commit, or when a person pushes a `v*`
tag. Either way [`scripts/release/release-guard.mjs`](scripts/release/release-guard.mjs)
refuses unless the run is for exactly that commit, the commit is on `main` with green
CI, `packages/zit/package.json` and the changelog have the version, and neither the
tag nor the npm version belongs to another commit. A `dry_run: true` dispatch runs
only the build and pack checks. Pushes to branches never publish. The version
source-of-truth is `packages/zit/package.json`.

**Publish auth is npm trusted publishing (OIDC)** — no npm token is stored
anywhere. The package's trusted publisher on npmjs.com must be: GitHub Actions,
organization `zudolab`, repository `zudo-image-tweaker`, workflow
`release.yml`, environment empty. `release.yml` refuses to publish if any
stored npm credential is visible to the job.

See `packages/zit/CHANGELOG.md` for release history.

## License

MIT — see [LICENSE](./LICENSE).
