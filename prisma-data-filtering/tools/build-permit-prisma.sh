#!/usr/bin/env bash
# Builds @permitio/permit-prisma 0.1.0 from permitio/permit-prisma at commit 1bfef959 (PR #6, field
# masking) and writes vendor/permitio-permit-prisma-0.1.0-1bfef95.tgz, after checking that the build
# matches the tarball in the repo. npm has only 0.0.2, which predates field masking; once a release
# with it is on npm, depend on that instead.
set -euo pipefail
SHA=1bfef959209ce7eb44a5fb63f7088fe5f738ca09
TARBALL_SHA256=e9d8ae210855e8a0092d308aa2f370501c85f69ef082378ad0a3d2a36ae193ba
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# Left in the system temp folder, which the OS clears.
WORK="$(mktemp -d)"
git clone --quiet --filter=blob:none https://github.com/permitio/permit-prisma.git \
  "$WORK/permit-prisma"
git -C "$WORK/permit-prisma" checkout --quiet --detach "$SHA"
docker run --rm --name permit-prisma-build-tarball \
  -v "$WORK/permit-prisma:/src" -w /src node:24-slim \
  bash -c "npm ci --ignore-scripts && npm run build && mkdir -p out \
    && npm pack --ignore-scripts --pack-destination out"
BUILT="$WORK/permit-prisma/out/permitio-permit-prisma-0.1.0.tgz"
if ! echo "$TARBALL_SHA256  $BUILT" | shasum -a 256 -c --status; then
  echo "The build's sha256 is not $TARBALL_SHA256:" >&2
  shasum -a 256 "$BUILT" >&2
  echo "Check why; if the new tarball is right, update TARBALL_SHA256 and the README." >&2
  exit 1
fi
mkdir -p "$ROOT/vendor"
/bin/cp -f "$BUILT" "$ROOT/vendor/permitio-permit-prisma-0.1.0-1bfef95.tgz"
echo "Wrote vendor/permitio-permit-prisma-0.1.0-1bfef95.tgz (sha256 $TARBALL_SHA256)"
