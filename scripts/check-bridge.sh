#!/usr/bin/env bash
# Checks that the server's container reaches a program on the host's loopback address through the
# bridge. A web server with one fixed answer stands in for Ollama. The arguments are the Compose
# command:
#   scripts/check-bridge.sh docker compose
set -euo pipefail
folder=$(mktemp -d)
mkdir "$folder/api"
echo '{"models":[]}' >"$folder/api/tags"
python3 -m http.server 11434 --bind 127.0.0.1 --directory "$folder" >/dev/null 2>&1 &
server=$!
trap 'kill "$server"; rm -rf "$folder"' EXIT
# The status of an answer from this port of the host, 502 for one the bridge does not pass.
status() {
  "$@" exec -T robos node -e "require('http').get({ socketPath: '/bridge/ai.sock', path: '/api/tags', headers: { 'x-robos-port': '$port' } }, (res) => console.log(res.statusCode)).on('error', (err) => console.log(err.code))"
}
port=11434
for _ in $(seq 15); do
  answer=$(status "$@")
  [ "$answer" != 200 ] || break
  sleep 1
done
[ "$answer" = 200 ] || { echo "The bridge answered $answer" >&2; exit 1; }
port=22
[ "$(status "$@")" = 502 ] || { echo "The bridge passed port 22" >&2; exit 1; }
echo "The bridge reaches the host's assistants"
