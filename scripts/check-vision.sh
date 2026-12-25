#!/usr/bin/env bash
# Sends YOLOX's own example picture to the running camera analysis and checks what it finds.
# Prints the time a picture takes on this host. The arguments are the Compose command:
#   scripts/check-vision.sh docker compose
set -euo pipefail
picture=$(mktemp)
trap 'rm -f "$picture"' EXIT
curl -fsSL https://raw.githubusercontent.com/Megvii-BaseDetection/YOLOX/0.1.1rc0/assets/dog.jpg -o "$picture"
echo "5a9522051c3cec2bbd2f6323fccba32e8fbf3ddcc2b3e2fd46b04c720bc6f866  $picture" | sha256sum -c --quiet
"$@" --profile ai exec -T vision sh -c 'cat > /tmp/picture.jpg && python smoke.py /tmp/picture.jpg' <"$picture"
