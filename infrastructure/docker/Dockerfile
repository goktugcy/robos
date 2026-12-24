# The CyberPi firmware that the panel installs over USB. The workflows put the built files in
# prebuilt/; without them it is built here, which can take 15 minutes.
FROM python:3.12-slim-bookworm AS firmware
COPY firmware/cyberpi-native /firmware
WORKDIR /firmware
RUN if [ -f prebuilt/firmware.bin ]; then mkdir -p .pio/build && cp -r prebuilt .pio/build/cyberpi; \
  else pip install --no-cache-dir platformio==6.2.0 && pio run; fi

FROM node:24-bookworm-slim AS build
ARG ROBOS_VERSION=
ENV TURBO_TELEMETRY_DISABLED=1
WORKDIR /app
RUN npm install -g pnpm@10.34.10
COPY . .
RUN pnpm install --frozen-lockfile && ROBOS_VERSION="$ROBOS_VERSION" pnpm build

FROM node:24-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install --no-install-recommends -y ffmpeg fonts-dejavu-core ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production FFMPEG_PATH=/usr/bin/ffmpeg
COPY --from=build --chown=node:node /app /app
COPY --from=firmware --chown=node:node /firmware/.pio/build/cyberpi/bootloader.bin /firmware/.pio/build/cyberpi/partitions.bin /firmware/.pio/build/cyberpi/firmware.bin /app/firmware/cyberpi-native/.pio/build/cyberpi/
USER node
CMD ["node","--import","tsx","apps/api/src/main.ts"]
