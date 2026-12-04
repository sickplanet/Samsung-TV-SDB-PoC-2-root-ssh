#!/bin/sh
set -eu

BASE_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
STARTUP="/opt/etc/parseinfo.sh"
MARKER="# tv-node-ssh persistent administration"
BACKUP="/opt/etc/parseinfo.sh.pre-tv-node-ssh"

if [ ! -f "$BACKUP" ]; then
  cp -p "$STARTUP" "$BACKUP"
fi

if grep -Fq "$MARKER" "$STARTUP"; then
  exit 0
fi

printf '\n%s\n' "$MARKER" >> "$STARTUP"
printf '%s\n' "exec $BASE_DIR/supervisor.sh >>$BASE_DIR/startup.log 2>&1" >> "$STARTUP"
