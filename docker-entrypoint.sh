#!/bin/sh
set -eu

DATA_DIR="${LH_DATA_DIR:-/data}"
mkdir -p "$DATA_DIR"

if [ "$(id -u)" = "0" ]; then
	chown -R node:node "$DATA_DIR"
	exec runuser -u node -- "$@"
fi

exec "$@"
