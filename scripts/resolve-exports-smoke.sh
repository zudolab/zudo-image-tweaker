#!/usr/bin/env bash
set -euo pipefail

# resolve-exports-smoke.sh — the one shared exports-resolution smoke (#98).
#
# Usage: bash scripts/resolve-exports-smoke.sh <install-dir> <package-name> <expected-version>
#
# <install-dir> is a scratch project that already has <package-name>
# installed (from a local pack, or from the registry). Asserts that the
# installed version is <expected-version>, and that the root import and every
# subpath in the INSTALLED package.json `exports` map resolve. Resolution-only
# by design: behavior is covered by the package's own test suite.
#
# Callers: scripts/check-pack.sh (local pack, PRs and release gate),
# release.yml `smoke` job (registry, post-publish) and registry-drift.yml
# (registry @latest, weekly).

if [ "$#" -ne 3 ]; then
  echo "usage: $0 <install-dir> <package-name> <expected-version>" >&2
  exit 2
fi

INSTALL_DIR=$1
PKG_NAME=$2
EXPECTED_VERSION=$3
cd "$INSTALL_DIR"

INSTALLED_VERSION=$(node -p "require('./node_modules/$PKG_NAME/package.json').version")
if [ "$INSTALLED_VERSION" != "$EXPECTED_VERSION" ]; then
  echo "::error::version mismatch: expected $EXPECTED_VERSION, installed $INSTALLED_VERSION"
  exit 1
fi
echo "OK: installed version is $INSTALLED_VERSION"

# Subpaths come from the exports map that was actually installed, so an
# added/removed subpath is covered without a hand-maintained list.
SUBPATHS=$(node -p "Object.keys(require('./node_modules/$PKG_NAME/package.json').exports).join('\n')")

echo "==> Checking: every exports subpath resolves"
while IFS= read -r SUBPATH; do
  [ -z "$SUBPATH" ] && continue

  if [ "$SUBPATH" = "." ]; then
    SPECIFIER="$PKG_NAME"
  else
    SPECIFIER="$PKG_NAME${SUBPATH#.}"
  fi

  if [ "$SUBPATH" = "./package.json" ]; then
    RESOLVED_VERSION=$(node -p "require('$SPECIFIER').version")
    if [ "$RESOLVED_VERSION" != "$EXPECTED_VERSION" ]; then
      echo "::error::$SPECIFIER resolved but version ($RESOLVED_VERSION) != $EXPECTED_VERSION"
      exit 1
    fi
    echo "OK: $SPECIFIER resolves (version $EXPECTED_VERSION)"
    continue
  fi

  node -e "
    const specifier = process.argv[1];
    import(specifier).catch((err) => {
      console.error('::error::failed to resolve', specifier);
      console.error(err);
      process.exit(1);
    });
  " "$SPECIFIER"
  echo "OK: $SPECIFIER resolves"
done <<< "$SUBPATHS"
