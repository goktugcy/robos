#!/usr/bin/env bash
# RobOS panel installer for a 64-bit Linux host on the robot's network, such as a Raspberry Pi.
#
#   curl -fsSL https://github.com/goktugcy/robos/releases/latest/download/install.sh | sudo bash
#
# It installs Docker if missing, downloads the release, starts the panel with Docker Compose and
# publishes it privately over HTTPS with Tailscale Serve. Running it again upgrades to the
# release it was taken from and keeps the data. The panel listens on the host's loopback only;
# the robot link listens on the host's LAN address.
#
# Settings, all optional, as environment variables (sudo -E, or after "sudo env"):
#   ROBOS_VERSION    release tag to install, for example 2026.12.1. Default: the release of this file
#   ROBOS_DIR        installation directory. Default: /opt/robos
#   ROBOS_LAN_IP     the host's LAN address the mBot2 dials. Default: detected
#   ROBOS_PORT       loopback port of the panel. Default: 8080
#   ROBOS_TAILSCALE  1 to publish over Tailscale HTTPS (default), 0 for loopback only
#   ROBOS_BUILD      1 to build the image on this host instead of pulling it
set -euo pipefail

# The release workflow fills these in.
REPO="${ROBOS_REPO:-@REPO@}"
VERSION="${ROBOS_VERSION:-@VERSION@}"
IMAGE_NAME="${ROBOS_IMAGE_NAME:-@IMAGE@}"

DIR="${ROBOS_DIR:-/opt/robos}"
PORT="${ROBOS_PORT:-8080}"
TAILSCALE="${ROBOS_TAILSCALE:-1}"
BUILD="${ROBOS_BUILD:-0}"

say() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m!!\033[0m %s\n' "$*" >&2; }
die() {
  printf '\033[1;31mxx\033[0m %s\n' "$*" >&2
  exit 1
}
have() { command -v "$1" >/dev/null 2>&1; }

# Sets KEY=value in the env file, replacing an existing line. The file stays private.
set_env() {
  local file=$1 key=$2 value=$3
  if grep -q "^$key=" "$file"; then
    (
      umask 077
      { grep -v "^$key=" "$file" || true; } >"$file.tmp"
    )
    mv "$file.tmp" "$file"
  fi
  printf '%s=%s\n' "$key" "$value" >>"$file"
  chmod 600 "$file"
}

compose() {
  docker compose -f "$DIR/current/docker-compose.yml" --env-file "$DIR/.env" "$@"
}

check_host() {
  [ "$(uname -s)" = Linux ] || die "Linux is required / Linux gerekli."
  [ "$(id -u)" = 0 ] || die "Run as root: curl ... | sudo bash / root olarak çalıştırın: curl ... | sudo bash"
  case "$(uname -m)" in
    aarch64 | arm64 | x86_64 | amd64) ;;
    *) die "A 64-bit OS is required (found $(uname -m)) / 64 bit işletim sistemi gerekli." ;;
  esac
  have curl || die "curl is missing / curl yok: apt-get install -y curl"
  have tar || die "tar is missing / tar yok"
}

resolve_version() {
  case "$REPO" in @*) REPO=goktugcy/robos ;; esac
  case "$IMAGE_NAME" in @*) IMAGE_NAME="ghcr.io/$(printf '%s' "$REPO" | tr '[:upper:]' '[:lower:]')" ;; esac
  case "$VERSION" in
    @*)
      VERSION=$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" |
        sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -n 1)
      [ -n "$VERSION" ] || die "No release found for $REPO / $REPO için sürüm bulunamadı."
      ;;
  esac
  grep -Eq '^20[0-9]{2}\.(1[0-2]|[1-9])\.[1-9][0-9]*(-[0-9A-Za-z.-]+)?$' <<<"$VERSION" ||
    die "Invalid version $VERSION / geçersiz sürüm"
}

install_docker() {
  if ! have docker; then
    say "Installing Docker with get.docker.com / Docker kuruluyor"
    curl -fsSL https://get.docker.com | sh
  fi
  if have systemctl; then systemctl enable --now docker >/dev/null 2>&1 || true; fi
  docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is missing / Docker Compose v2 yok"
}

download() {
  local target="$DIR/releases/$VERSION"
  if [ ! -f "$target/docker-compose.yml" ]; then
    say "Downloading RobOS $VERSION / RobOS $VERSION indiriliyor"
    mkdir -p "$target.part"
    curl -fsSL "https://github.com/$REPO/archive/refs/tags/$VERSION.tar.gz" |
      tar -xz -C "$target.part" --strip-components=1
    rm -rf "$target"
    mv "$target.part" "$target"
  fi
  ln -sfn "$target" "$DIR/current"
}

# The address the mBot2 dials: the source address of the default route.
lan_ip() {
  local ip="${ROBOS_LAN_IP:-}"
  if [ -z "$ip" ] && have ip; then
    ip=$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -n 1)
  fi
  [ -n "$ip" ] || die "LAN address not found; set ROBOS_LAN_IP / yerel ağ adresi bulunamadı; ROBOS_LAN_IP verin"
  case "$ip" in
    10.* | 192.168.* | 172.1[6-9].* | 172.2[0-9].* | 172.3[01].*) ;;
    *) warn "$ip is not a private LAN address / $ip özel bir yerel ağ adresi değil" ;;
  esac
  printf '%s' "$ip"
}

# Publishes the loopback panel over HTTPS inside the tailnet and prints its origin.
tailscale_origin() {
  if ! have tailscale; then
    say "Installing Tailscale / Tailscale kuruluyor" >&2
    curl -fsSL https://tailscale.com/install.sh | sh >&2
  fi
  if ! tailscale status >/dev/null 2>&1; then
    say "Sign this host in to Tailscale with the link below / Aşağıdaki bağlantıyla Tailscale'e giriş yapın" >&2
    tailscale up >&2
  fi
  say "Publishing the panel over HTTPS in your tailnet / Panel tailnet içinde HTTPS ile yayınlanıyor" >&2
  tailscale serve --bg --https=443 "http://127.0.0.1:$PORT" >&2 ||
    die "tailscale serve failed: enable MagicDNS and HTTPS in the Tailscale admin console / Tailscale yönetim panelinde MagicDNS ve HTTPS'i açın"
  local name
  name=$(tailscale status --json | tr -d '\n' | sed -n 's/.*"Self": *{[^}]*"DNSName": *"\([^"]*\)".*/\1/p')
  name=${name%.}
  [ -n "$name" ] || die "Tailscale DNS name not found / Tailscale DNS adı bulunamadı"
  printf 'https://%s' "$name"
}

configure() {
  local ip=$1 origin=$2 env="$DIR/.env"
  [ -f "$env" ] || cp "$DIR/current/.env.example" "$env"
  chmod 600 "$env"
  set_env "$env" ROBOS_IMAGE "$IMAGE_NAME:$VERSION"
  set_env "$env" ROBOS_PORT "$PORT"
  set_env "$env" ROBOS_ORIGIN "$origin"
  set_env "$env" ROBOS_ROBOT_BIND "$ip"
  set_env "$env" ROBOS_ROBOT_ADDRESS "$ip"
}

start() {
  if [ "$BUILD" = 1 ] || ! compose pull robos mqtt; then
    [ "$BUILD" = 1 ] || warn "Pulling the image failed, building it here (10-20 min) / imaj çekilemedi, burada derleniyor (10-20 dk)"
    compose build robos
  fi
  say "Starting RobOS / RobOS başlatılıyor"
  compose up -d --wait --remove-orphans
  local tries=0
  until curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; do
    tries=$((tries + 1))
    [ "$tries" -lt 30 ] || die "The panel did not answer / panel yanıt vermedi: docker compose logs robos"
    sleep 2
  done
}

main() {
  check_host
  resolve_version
  mkdir -p "$DIR/releases"
  install_docker
  download
  local ip origin
  ip=$(lan_ip)
  if [ "$TAILSCALE" = 1 ]; then
    origin=$(tailscale_origin)
  else
    origin="http://127.0.0.1:$PORT"
  fi
  configure "$ip" "$origin"
  start
  local key
  key=$(compose exec -T robos cat /storage/server/setup-key 2>/dev/null || true)
  say "RobOS $VERSION is running / çalışıyor"
  printf '  Panel:       %s\n' "$origin"
  printf '  Robot link:  %s:4110 (mBot2 dials this; reserve the address in the router / bu adresi modemde sabitleyin)\n' "$ip"
  [ -z "$key" ] || printf '  Setup key:   %s (first administrator only / yalnızca ilk yönetici için)\n' "$key"
  printf '  Upgrade:     run this installer again / yükseltmek için kurulumu tekrar çalıştırın\n'
}

main "$@"
