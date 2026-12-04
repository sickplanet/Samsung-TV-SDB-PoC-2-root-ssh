#!/bin/sh
set -eu

BASE_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"

while true; do
  "$BASE_DIR/start.sh"
  sleep 15
done
