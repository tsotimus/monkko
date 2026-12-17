#!/usr/bin/env bash
# Runs on every agent start. The Build snapshot does not keep the Docker daemon.
set -euo pipefail

sudo service docker start
sudo docker compose up -d
