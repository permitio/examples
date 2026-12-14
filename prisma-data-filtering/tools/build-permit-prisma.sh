#!/usr/bin/env bash
# Builds @permitio/permit-prisma 0.1.0 from permitio/permit-prisma at commit 1bfef959 (PR #6, field
# masking) and writes vendor/permitio-permit-prisma-0.1.0-1bfef95.tgz. npm has only 0.0.2, which
# predates field masking; once a release with it is on npm, depend on that instead.
set -euo pipefail
SHA=1bfef959209ce7eb44a5fb63f7088fe5f738ca09
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# Left in the system temp folder, which the OS clears.
WORK="$(mktemp -d)"
git clone --quiet --filter=blob:none https://github.com/permitio/permit-prisma.git "$WORK/permit-prisma"
git -C "$WORK/permit-prisma" checkout --quiet --detach "$SHA"
docker run --rm --name permit-prisma-build-tarball -v "$WORK/permit-prisma:/src" -w /src node:24-slim \
  bash -c "npm ci --ignore-scripts && npm run build && mkdir -p out && npm pack --ignore-scripts --pack-destination out"
mkdir -p "$ROOT/vendor"
/bin/cp -f "$WORK/permit-prisma/out/permitio-permit-prisma-0.1.0.tgz" \
  "$ROOT/vendor/permitio-permit-prisma-0.1.0-1bfef95.tgz"
shasum -a 256 "$ROOT/vendor/permitio-permit-prisma-0.1.0-1bfef95.tgz"
