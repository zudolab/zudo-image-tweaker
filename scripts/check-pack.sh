#!/usr/bin/env bash
set -euo pipefail

# check-pack.sh — verify the actual npm ARTIFACT, not just the source tree.
#
# `pnpm test`/`pnpm build` prove the source compiles and behaves correctly,
# but they never exercise `package.json`'s `files`/`exports` map — a wrong
# entry there (e.g. dist/ omitted from `files`, a stale `exports` path) only
# breaks for a real `npm install` of the published tarball. This script packs
# the current tree, installs the tarball into a scratch project exactly like
# a consumer would, and asserts:
#
#   1. The root import (`@takazudo/zudo-image-tweaker`) resolves.
#   2. EVERY subpath export declared in package.json `exports` resolves.
#   3. The installed package.json version matches the source package.json.
#
# The assertions live in scripts/resolve-exports-smoke.sh, shared with the
# release.yml post-publish smoke and registry-drift.yml.
#
# This package has no `bin` — it is a library, not a CLI — so there is no
# `--version`/CLI smoke test here (contrast with CLI-shaped sibling projects).
#
# Resolution-only, by design: this script only proves each subpath
# *resolves* through the packed tarball's exports map from a real consumer
# install; it intentionally does not assert on any specific named export or
# runtime behavior — that's what each module's own test suite (`pnpm test`)
# covers. Keeping this gate resolution-only (rather than duplicating
# behavioral assertions here) keeps it cheap enough to run on every PR.
#
# Run locally from anywhere: `bash scripts/check-pack.sh` (paths below are
# resolved relative to this script's own location, not the caller's cwd).
# Wired into: ci.yml (PRs — cheap, catches files[]/exports regressions early)
# and release.yml (before the real `npm publish` — the real release gate).

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
PKG_DIR="$REPO_ROOT/packages/zit"
cd "$PKG_DIR"

PKG_NAME=$(node -p "require('./package.json').name")
PKG_VERSION=$(node -p "require('./package.json').version")

WORK_DIR=$(mktemp -d)
cleanup() {
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

echo "==> Building package"
pnpm run build

echo "==> Packing tarball ($PKG_NAME@$PKG_VERSION)"
PACK_JSON=$(pnpm pack --pack-destination "$WORK_DIR" --json 2>/dev/null)
TARBALL=$(node -e "console.log(JSON.parse(process.argv[1]).filename)" "$PACK_JSON")

if [ ! -f "$TARBALL" ]; then
  echo "::error::pnpm pack did not produce a tarball at $TARBALL"
  exit 1
fi
echo "Tarball: $TARBALL"

INSTALL_DIR="$WORK_DIR/install-test"
mkdir -p "$INSTALL_DIR"

echo "==> Installing tarball into a scratch project"
(
  cd "$INSTALL_DIR"
  npm init -y >/dev/null
  npm i "$TARBALL" >/dev/null
)

bash "$SCRIPT_DIR/resolve-exports-smoke.sh" "$INSTALL_DIR" "$PKG_NAME" "$PKG_VERSION"

echo ""
echo "check-pack: all checks passed for $PKG_NAME@$PKG_VERSION"
