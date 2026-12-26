#!/usr/bin/env bash
# Checks that the server's container reaches a program on the host's loopback address through the
# bridge. A web server with fixed answers stands in for Ollama, first on a port as Docker picks
# them and then on its usual one. The arguments are the Compose command:
#   scripts/check-bridge.sh docker compose
set -euo pipefail
folder=$(mktemp -d)
mkdir "$folder/api"
echo '{"models":[]}' >"$folder/api/tags"
printf 'Ollama is running' >"$folder/index.html"
server=
serve() {
  [ -z "$server" ] || { kill "$server"; wait "$server" || true; }
  python3 -m http.server "$1" --bind 127.0.0.1 --directory "$folder" >/dev/null 2>&1 &
  server=$!
}
trap 'kill "$server"; rm -rf "$folder"' EXIT
# The status of an answer from this port of the host, 502 for one the bridge does not pass.
status() {
  "$@" exec -T robos node -e "require('http').get({ socketPath: '/bridge/ai.sock', path: '/api/tags', headers: { 'x-robos-port': '$port' } }, (res) => console.log(res.statusCode)).on('error', (err) => console.log(err.code))"
}
reach() {
  for _ in $(seq 15); do
    answer=$(status "$@")
    [ "$answer" != 200 ] || return 0
    sleep 1
  done
  echo "The bridge answered $answer for $port" >&2
  exit 1
}
serve 45434
# The bridge asks a silent port again only after a minute, so the server has to answer first.
until curl -fsS http://127.0.0.1:45434/ >/dev/null 2>&1; do sleep 0.2; done
port=ollama
reach "$@"
port=45434
[ "$(status "$@")" = 502 ] || { echo "The bridge passed port 45434" >&2; exit 1; }
serve 11434
port=ollama
reach "$@"
port=22
[ "$(status "$@")" = 502 ] || { echo "The bridge passed port 22" >&2; exit 1; }
echo "The bridge reaches the host's assistants"
