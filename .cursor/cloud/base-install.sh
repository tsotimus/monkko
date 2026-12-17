#!/usr/bin/env bash
# Toolchains for a Cloud Agent VM. Runs on a full Build, then its result is snapshotted.
# Node 22: apps/docs requires >= 20.9. pnpm 9.0.0 matches packageManager.
# Go: packages/cli is a Go binary (go.mod says 1.21).
# Docker: docker-compose.yml runs MongoDB. fuse-overlayfs is required for Docker inside this VM.
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0

NODE_VERSION=22.24.0
GO_VERSION=1.27.5

sudo apt-get update
sudo apt-get install -y ca-certificates curl xz-utils build-essential

arch="$(uname -m)"
case "$arch" in
  x86_64)
    node_arch=x64
    go_arch=amd64
    ;;
  aarch64 | arm64)
    node_arch=arm64
    go_arch=arm64
    ;;
  *)
    echo "unsupported architecture: $arch" >&2
    exit 1
    ;;
esac

node_major=0
if command -v node >/dev/null 2>&1; then
  node_major="$(node -p 'Number(process.versions.node.split(".")[0])')"
fi
if [ "$node_major" -lt 22 ]; then
  curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${node_arch}.tar.xz" |
    sudo tar -xJ -C /usr/local --strip-components=1
fi

sudo corepack enable
sudo corepack prepare pnpm@9.0.0 --activate

if ! /usr/local/go/bin/go version 2>/dev/null | grep -q "go${GO_VERSION} "; then
  sudo rm -rf /usr/local/go
  curl -fsSL "https://go.dev/dl/go${GO_VERSION}.linux-${go_arch}.tar.gz" |
    sudo tar -xz -C /usr/local
fi
sudo ln -sfn /usr/local/go/bin/go /usr/local/bin/go
sudo ln -sfn /usr/local/go/bin/gofmt /usr/local/bin/gofmt

if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sudo sh
fi

sudo apt-get install -y fuse-overlayfs iptables
if [ -x /usr/sbin/iptables-legacy ]; then
  sudo update-alternatives --set iptables /usr/sbin/iptables-legacy
  sudo update-alternatives --set ip6tables /usr/sbin/ip6tables-legacy
fi

sudo mkdir -p /etc/docker
printf '%s\n' '{' '  "storage-driver": "fuse-overlayfs"' '}' | sudo tee /etc/docker/daemon.json >/dev/null

sudo groupadd -f docker
sudo usermod -aG docker "$(id -un)"

# Config is in place. The daemon is started later, on each agent boot.
sudo service docker stop >/dev/null 2>&1 || true
