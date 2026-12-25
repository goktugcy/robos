#!/usr/bin/env bash
# RobOS panel installer for a 64-bit computer on the robot's network that stays on, such as a
# Raspberry Pi. On Linux (Debian, Ubuntu, Raspberry Pi OS):
#
#   curl -fsSL https://github.com/goktugcy/robos/releases/latest/download/install.sh | sudo bash
#
# On a Mac, or on Windows in a WSL 2 terminal, start Docker Desktop first and leave out sudo:
#
#   curl -fsSL https://github.com/goktugcy/robos/releases/latest/download/install.sh | bash
#
# On Linux it installs Docker if missing. It downloads the release, starts the panel with Docker
# Compose and publishes it privately over HTTPS with Tailscale Serve. Running it again upgrades to
# the release it was taken from and keeps the data. The panel listens on the host's loopback only;
# the robot link listens on the host's LAN address.
#
# Settings, all optional, as environment variables (sudo -E, or after "sudo env"):
#   ROBOS_VERSION    release tag to install, for example 2026.12.1. Default: the release of this file
#   ROBOS_DIR        installation directory. Default: /opt/robos, or ~/robos with Docker Desktop
#   ROBOS_LAN_IP     the host's LAN address the mBot2 dials. Default: detected
#   ROBOS_PORT       loopback port of the panel. Default: the one in use, else the first free from 8080
#   ROBOS_TAILSCALE  1 to publish over Tailscale HTTPS (default on Linux), 0 for loopback only
#                    (default with Docker Desktop)
#   ROBOS_HTTPS_PORT Tailscale HTTPS port. Default: the one in use, else the first free of 443, 8443, 10000
#   ROBOS_AI         1 to run the camera analysis, which finds people and things on this host (default),
#                    0 to leave it out. Kept on upgrades. The panel switches the analysis itself on
#   ROBOS_BUILD      1 to build the images on this host instead of pulling them
set -euo pipefail

# The release workflow fills these in.
REPO="${ROBOS_REPO:-@REPO@}"
VERSION="${ROBOS_VERSION:-@VERSION@}"
IMAGE_NAME="${ROBOS_IMAGE_NAME:-@IMAGE@}"

DIR="${ROBOS_DIR:-}"
# 1 on a Mac and in WSL, where Docker Desktop runs the containers. Set by check_host.
DESKTOP=0
# Found by choose_port and tailscale_origin, unless given.
PORT="${ROBOS_PORT:-}"
HTTPS_PORT="${ROBOS_HTTPS_PORT:-}"
TAILSCALE="${ROBOS_TAILSCALE:-}"
BUILD="${ROBOS_BUILD:-0}"
AI="${ROBOS_AI:-}"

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

# Prints a setting of the existing installation, or nothing.
get_env() {
  [ ! -f "$DIR/.env" ] || sed -n "s/^$1=//p" "$DIR/.env" | tail -n 1
}

compose() {
  docker compose -f "$DIR/current/docker-compose.yml" --env-file "$DIR/.env" "$@"
}

check_host() {
  case "$(uname -s) $(uname -r)" in
    Darwin* | Linux*[Mm]icrosoft*) DESKTOP=1 ;;
    Linux*) ;;
    *) die "Linux, macOS or Windows with WSL 2 is required / Linux, macOS ya da WSL 2'li Windows gerekli." ;;
  esac
  if [ "$DESKTOP" = 1 ]; then
    # What root creates on a Mac, Docker Desktop's user cannot use.
    [ "$(uname -s)" = Linux ] || [ "$(id -u)" != 0 ] || die "Run without sudo: curl ... | bash / sudo olmadan çalıştırın: curl ... | bash"
    [ -n "$DIR" ] || DIR="$HOME/robos"
  else
    [ "$(id -u)" = 0 ] || die "Run as root: curl ... | sudo bash / root olarak çalıştırın: curl ... | sudo bash"
    [ -n "$DIR" ] || DIR=/opt/robos
  fi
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
  if [ "$DESKTOP" = 1 ]; then
    docker info >/dev/null 2>&1 ||
      die "Install and start Docker Desktop first (in WSL also switch on its WSL integration) / Önce Docker Desktop'ı kurup açın (WSL'de WSL entegrasyonunu da açın): https://docs.docker.com/desktop"
    # Docker Engine inside WSL would listen on an address the robot cannot reach.
    if [ "$(uname -s)" = Linux ] && [ "$(docker info --format '{{.OperatingSystem}}')" != 'Docker Desktop' ]; then
      die "On Windows, Docker Desktop is required / Windows'ta Docker Desktop gerekli"
    fi
    docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is missing / Docker Compose v2 yok"
    return 0
  fi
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

port_used() {
  if have ss; then
    [ -n "$(ss -ltnH "sport = :$1" 2>/dev/null)" ]
  elif have lsof; then
    lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1
  else
    return 1
  fi
}

cores() {
  nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 1
}

# An upgrade keeps the port and the way of publishing. A new installation never takes a port
# that another program already uses.
choose_port() {
  local origin
  origin=$(get_env ROBOS_ORIGIN)
  if [ -z "$TAILSCALE" ]; then
    case "$origin" in
      http://*) TAILSCALE=0 ;;
      https://*) TAILSCALE=1 ;;
      *) TAILSCALE=$((1 - DESKTOP)) ;;
    esac
  fi
  if [ -z "$PORT" ] && [ -n "$origin" ]; then PORT=$(get_env ROBOS_PORT); fi
  [ -z "$PORT" ] || return 0
  PORT=8080
  while port_used "$PORT"; do
    PORT=$((PORT + 1))
    [ "$PORT" -lt 8180 ] || die "No free port from 8080; set ROBOS_PORT / 8080'den sonra boş port yok; ROBOS_PORT verin"
  done
  [ "$PORT" = 8080 ] || warn "Port 8080 is in use, using $PORT / 8080 kullanımda, $PORT kullanılıyor"
}

# The address the mBot2 dials: the source address of the default route.
lan_ip() {
  local ip="${ROBOS_LAN_IP:-}" card
  if [ -z "$ip" ] && [ "$(uname -s)" = Darwin ]; then
    card=$(route -n get default 2>/dev/null | sed -n 's/.*interface: *//p')
    ip=$(ipconfig getifaddr "${card:-en0}" 2>/dev/null || true)
  elif [ -z "$ip" ] && [ "$DESKTOP" = 1 ]; then
    # WSL has an address of its own behind Windows; the robot needs that of Windows.
    # shellcheck disable=SC2016
    ip=$(powershell.exe -NoProfile -Command '(Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq "Up" } | Select-Object -First 1).IPv4Address.IPAddress' 2>/dev/null </dev/null | tr -d '\r\n' || true)
  elif [ -z "$ip" ] && have ip; then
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
    [ "$DESKTOP" = 0 ] || die "Install Tailscale with its command line first / Önce Tailscale'i komut satırıyla birlikte kurun: https://tailscale.com/download"
    say "Installing Tailscale / Tailscale kuruluyor" >&2
    curl -fsSL https://tailscale.com/install.sh | sh >&2
  fi
  if ! tailscale status >/dev/null 2>&1; then
    say "Sign this host in to Tailscale with the link below / Aşağıdaki bağlantıyla Tailscale'e giriş yapın" >&2
    tailscale up >&2
  fi
  # Other services on this host keep their addresses: a port is ours if it already leads to the
  # panel, and free if nothing is served on it.
  local served origin https="$HTTPS_PORT" port
  served=$(tailscale serve status --json 2>/dev/null | tr -d ' \t\n' || true)
  origin=$(get_env ROBOS_ORIGIN)
  if [ -z "$https" ]; then
    case "$origin" in
      https://*:*) https=${origin##*:} ;;
      https://*) https=443 ;;
    esac
    for port in $https 443 8443 10000; do
      https=$port
      case "$served" in
        *":$port\":{\"Handlers\":{\"/\":{\"Proxy\":\"http://127.0.0.1:$PORT\""*) break ;;
        *"\"$port\":{"* | *":$port\":{"*) https= ;;
        *) break ;;
      esac
    done
    [ -n "$https" ] ||
      die "Tailscale ports 443, 8443 and 10000 are taken; set ROBOS_HTTPS_PORT / Tailscale portları dolu; ROBOS_HTTPS_PORT verin"
  fi
  say "Publishing the panel over HTTPS in your tailnet / Panel tailnet içinde HTTPS ile yayınlanıyor" >&2
  tailscale serve --bg "--https=$https" "http://127.0.0.1:$PORT" >&2 ||
    die "tailscale serve failed: enable MagicDNS and HTTPS in the Tailscale admin console / Tailscale yönetim panelinde MagicDNS ve HTTPS'i açın"
  local name
  name=$(tailscale status --json | tr -d '\n' | sed -n 's/.*"Self": *{[^}]*"DNSName": *"\([^"]*\)".*/\1/p')
  name=${name%.}
  [ -n "$name" ] || die "Tailscale DNS name not found / Tailscale DNS adı bulunamadı"
  if [ "$https" = 443 ]; then printf 'https://%s' "$name"; else printf 'https://%s:%s' "$name" "$https"; fi
}

configure() {
  local ip=$1 origin=$2 env="$DIR/.env"
  [ -f "$env" ] || cp "$DIR/current/.env.example" "$env"
  chmod 600 "$env"
  set_env "$env" ROBOS_IMAGE "$IMAGE_NAME:$VERSION"
  set_env "$env" ROBOS_VERSION "$VERSION"
  set_env "$env" ROBOS_PORT "$PORT"
  set_env "$env" ROBOS_ORIGIN "$origin"
  set_env "$env" ROBOS_ROBOT_BIND "$ip"
  set_env "$env" ROBOS_ROBOT_ADDRESS "$ip"
  [ -n "$AI" ] || AI=$(get_env ROBOS_AI)
  [ "$AI" = 0 ] || AI=1
  set_env "$env" ROBOS_AI "$AI"
  # In the server's package, under a tag of its own.
  set_env "$env" ROBOS_VISION_IMAGE "$IMAGE_NAME:vision-$VERSION"
  # Two cores for the analysis where that leaves two for everything else.
  if [ -z "$(get_env VISION_CPUS)" ]; then
    if [ "$(cores)" -ge 4 ]; then set_env "$env" VISION_CPUS 2; else set_env "$env" VISION_CPUS 1; fi
  fi
}

# The camera analysis is an extra: whatever goes wrong with it, the panel and driving stay up.
start_ai() {
  if [ "$AI" = 0 ]; then
    compose --profile ai rm -sf vision >/dev/null 2>&1 || true
    return 0
  fi
  say "Starting the camera analysis / Kamera analizi başlatılıyor"
  if [ "$BUILD" = 1 ] || ! compose --profile ai pull vision; then
    [ "$BUILD" = 1 ] || warn "Pulling its image failed, building it here / imajı çekilemedi, burada derleniyor"
    compose --profile ai build vision || true
  fi
  compose --profile ai up -d --wait --no-build vision ||
    warn "The camera analysis did not start; everything else works / Kamera analizi başlamadı, diğer her şey çalışıyor: docker compose logs vision"
}

# Lets the panel reach assistants such as Hermes Agent and Ollama on this host. Docker Desktop
# does that by itself. An extra as well.
start_bridge() {
  [ "$DESKTOP" = 0 ] || return 0
  compose --profile assistant up -d --no-build bridge ||
    warn "The panel cannot reach assistants on this host; everything else works / Panel bu makinedeki asistanlara ulaşamıyor, diğer her şey çalışıyor: docker compose logs bridge"
}

start() {
  if [ "$BUILD" = 1 ] || ! compose pull robos mqtt; then
    [ "$BUILD" = 1 ] || warn "Pulling the image failed, building it here (10-30 min) / imaj çekilemedi, burada derleniyor (10-30 dk)"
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
  choose_port
  ip=$(lan_ip)
  if [ "$TAILSCALE" = 1 ]; then
    origin=$(tailscale_origin)
  else
    origin="http://127.0.0.1:$PORT"
  fi
  configure "$ip" "$origin"
  start
  start_bridge
  start_ai
  local key
  key=$(compose exec -T robos cat /storage/server/setup-key 2>/dev/null || true)
  say "RobOS Rasta v$VERSION is running / çalışıyor"
  printf '  Panel:       %s\n' "$origin"
  printf '  Robot link:  %s:%s (mBot2 dials this; reserve the address in the router / bu adresi modemde sabitleyin)\n' "$ip" "$(get_env ROBOS_ROBOT_PORT | grep . || echo 4110)"
  [ -z "$key" ] || printf '  Setup key:   %s (first administrator only / yalnızca ilk yönetici için)\n' "$key"
  printf '  Upgrade:     run this installer again / yükseltmek için kurulumu tekrar çalıştırın\n'
}

main "$@"
