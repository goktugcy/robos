#!/usr/bin/env bash
# Connects Hermes Agent and RobOS on the same computer, in both directions: Hermes gets RobOS's
# robot tools (MCP), and the panel may ask Hermes. Run it as the user who runs Hermes; the panel
# shows the whole command with a one-time code under AI Assistant:
#   curl -fsS http://127.0.0.1:8080/api/v1/ai/hermes/connect.sh | bash -s -- http://127.0.0.1:8080 CODE
# It uses `hermes config set` only, and changes nothing else in Hermes.
set -euo pipefail

say() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
die() {
  printf '\033[1;31mxx\033[0m %s\n' "$*" >&2
  exit 1
}

main() {
  local panel=${1:-} code=${2:-} hermes key port answer own
  case "$panel" in http://127.0.0.1:* | http://localhost:*) ;; *) code= ;; esac
  [ -n "$code" ] || die "Copy the whole command from the panel / Komutun tamamını panelden kopyalayın"
  hermes=$(command -v hermes || true)
  [ -n "$hermes" ] || { [ -x "$HOME/.local/bin/hermes" ] && hermes="$HOME/.local/bin/hermes"; } ||
    die "Hermes Agent not found for user $(id -un); run this as the user who runs it / Bu kullanıcıda Hermes Agent bulunamadı"

  # An existing key stays, so that other programs keep working.
  key=$("$hermes" config get API_SERVER_KEY --raw 2>/dev/null </dev/null | tail -n 1 || true)
  if ! LC_ALL=C grep -Eq '^[!-~]{16,200}$' <<<"$key"; then
    key=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
  fi
  case "$key" in *[\"\\]*) die "API_SERVER_KEY contains a quote or backslash / API_SERVER_KEY tırnak ya da ters bölü içeriyor" ;; esac

  port=$("$hermes" config get API_SERVER_PORT --raw 2>/dev/null </dev/null | tail -n 1 || true)
  grep -Eq '^[0-9]{2,5}$' <<<"$port" || port=8642

  say "Exchanging keys with the panel / Panelle anahtarlar değiştiriliyor"
  answer=$(printf '{"key":"%s","port":%s}' "$key" "$port" |
    curl -fsS -X POST -H "Authorization: Bearer $code" -H 'Content-Type: application/json' \
      --data-binary @- "$panel/api/v1/ai/hermes/connect") ||
    die "The panel refused the code; make a new one / Panel kodu kabul etmedi, yeni kod alın"
  own=$(printf '%s' "$answer" | sed -n 's/.*"key":"\([A-Za-z0-9_-]*\)".*/\1/p')
  [ -n "$own" ] || die "Unexpected answer from the panel / Panelden beklenmeyen yanıt"

  say "Setting up Hermes / Hermes ayarlanıyor"
  set_hermes() { "$hermes" config set "$1" "$2" >/dev/null </dev/null || die "hermes config set $1 failed / başarısız"; }
  set_hermes API_SERVER_ENABLED true
  set_hermes API_SERVER_KEY "$key"
  set_hermes MCP_ROBOS_API_KEY "$own"
  set_hermes mcp_servers.robos.url "$panel/api/v1/mcp"
  # Hermes fills the key in from its own settings file.
  # shellcheck disable=SC2016
  set_hermes mcp_servers.robos.headers.Authorization 'Bearer ${MCP_ROBOS_API_KEY}'

  say "Restarting the Hermes gateway / Hermes ağ geçidi yeniden başlatılıyor"
  # Without an installed service a plain restart would keep running in this terminal.
  if ! "$hermes" gateway restart --detach </dev/null; then
    say "Hermes is set up. Restart its gateway yourself: hermes gateway restart"
    say "Hermes ayarlandı. Ağ geçidini kendiniz yeniden başlatın: hermes gateway restart"
    return 0
  fi
  local tries=0
  until grep -q hermes-agent <<<"$(curl -fsS "http://127.0.0.1:$port/health" 2>/dev/null)"; do
    tries=$((tries + 1))
    if [ "$tries" -ge 30 ]; then
      say "Hermes is set up, but its gateway does not answer yet. Start it with: hermes gateway"
      say "Hermes ayarlandı ama ağ geçidi yanıt vermiyor. Şununla başlatın: hermes gateway"
      return 0
    fi
    sleep 2
  done
  say "Connected. Choose Hermes in the panel under AI Assistant / Bağlandı. Panelde YZ Asistanı altında Hermes'i seçin"
}

main "$@"
