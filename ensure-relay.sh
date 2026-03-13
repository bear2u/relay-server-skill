#!/usr/bin/env bash
set -euo pipefail

HOST="${RELAY_HOST:-127.0.0.1}"
PORT="${RELAY_PORT:-18792}"
URL="http://${HOST}:${PORT}/json/version"

if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  if docker compose ps --status running relay-server 2>/dev/null | grep -q relay-server; then
    echo "relay-server already running"
  else
    docker compose up -d --build
  fi
else
  echo "docker compose unavailable; start relay manually with npm start" >&2
fi

for _ in $(seq 1 20); do
  if curl -fsS "$URL" >/dev/null 2>&1; then
    echo "relay healthy at $URL"
    exit 0
  fi
  sleep 1
done

echo "relay failed health check at $URL" >&2
exit 1
