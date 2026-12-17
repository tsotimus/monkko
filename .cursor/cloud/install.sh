#!/usr/bin/env bash
# Idempotent repo bootstrap. Runs on every Build, after the clone.
set -euo pipefail

export PATH="/usr/local/go/bin:/usr/local/bin:${PATH}"
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0

pnpm install --frozen-lockfile
pnpm c:build
pnpm p:build

# Cache the Mongo image on the Build disk. A pull failure must not discard the toolchain install.
if sudo service docker start; then
  sudo docker compose pull || echo "docker compose pull failed; Mongo will be pulled on agent start"
fi
