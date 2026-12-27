# RobOS

**A self-hosted console for the Makeblock mBot2.** Drive the robot from the browser over Wi-Fi, see through its camera, map your home and, if you like, let an assistant of your own take the wheel. It runs on a Raspberry Pi in your home, without a cloud account.

[![Checks](https://github.com/goktugcy/robos/actions/workflows/checks.yml/badge.svg)](https://github.com/goktugcy/robos/actions/workflows/checks.yml) [![Release](https://img.shields.io/github/v/release/goktugcy/robos)](https://github.com/goktugcy/robos/releases/latest) [![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**[Installation](INSTALLATION.md)** · [Kurulum (Türkçe)](INSTALLATION.md#kurulum) · [First drive](#first-drive) · [What it can do](#what-it-can-do) · [Development](#development) · [Documentation](#documentation) · [Changes](CHANGELOG.md)

![Overview with the camera picture and recognised objects](docs/dashboard.png)

_The overview, with the test robot of the browser tests and a drawn room as its camera picture. The boxes come from the real camera analysis with the Wide model._

## Features

- **Driving** with the keyboard, touch or a game controller such as the DualSense, with an obstacle brake, two independent watchdogs and an emergency stop.
- **Live camera** with photos, recordings on the server and on the camera's SD card.
- **Two-way sound** between the browser and the robot, lights, horn and screen.
- **Home map** that draws itself while the robot drives, without markers.
- **Camera analysis** on your own server: 80 kinds of objects, or 365 with an optional model.
- **AI assistant**: Hermes Agent or a local model carries out requests such as "follow me", only while you allow it.
- **Telemetry** of the last 90 days, sorted by what the robot did.
- **Automations**, power profiles down to a standby that switches the camera and sensors off, and several accounts.
- **English and Turkish**, on a computer or a phone.

## What you need

A [Makeblock mBot2](docs/hardware-compatibility.md), a 64-bit computer that stays on, such as a Raspberry Pi 5, and Wi-Fi with 2.4 GHz. The front camera, an M5Stack Unit CamS3-5MP, is optional. The [installation guide](INSTALLATION.md#what-you-need) has the full list.

## Install

On a Raspberry Pi or another 64-bit Debian or Ubuntu host:

```sh
curl -fsSL https://github.com/goktugcy/robos/releases/latest/download/install.sh | sudo bash
```

It installs what is missing, starts the panel, publishes it privately over HTTPS with Tailscale and prints its address. Run it again to upgrade. **[INSTALLATION.md](INSTALLATION.md)** leads from there through connecting the robot and the camera to the first drive, and covers a Mac, Windows, backup, removal and problems. [Türkçe](INSTALLATION.md#kurulum).

## First drive

**These are real motors: lift the wheels for the first try.** Until a robot is paired, every reading stays empty and **Start driving** is off.

Select **Start driving** on any page. The drive controls stay in the corner while you move between pages; **Pilot** has the larger view. The control session belongs to this tab and ends with **End driving** or when the tab is hidden.

| | Keyboard | Controller (DualSense) |
| --- | --- | --- |
| Forward, back | W, S or arrows | R2, L2: faster the harder you press |
| Steer, turn on the spot | A, D or arrows | Left stick |
| Stop | Release, or Escape | ○, or release |
| Horn, photo, recording | | ✕, □, △ |
| Precision, lights | | L1, R1 |
| Speed limit | | Up, down |

Touch controls and a joystick are on the screen. **Pilot → Gamepad → Button functions** assigns every button of the controller. Stopping at an obstacle or a knock vibrates it. **Emergency stop** latches through restarts, and only an administrator can reset it. The robot sees neither stairs nor edges. See [remote driving](docs/robot-link.md) for safety and troubleshooting.

## What it can do

### Home map

![Home map with rooms, furniture and the robot](docs/map.png)

_The map of the simulated home from the tests, with two rooms and a hall._

Select **Home map → Start mapping** and drive slowly through every room with the lights on. The robot measures its way with its wheels and gyro, draws obstacles from the distance sensor, and takes out the drift when the camera recognises a place. Name the rooms where you are. It needs no markers and keeps no pictures. The robot does not drive to a room by itself yet. See [operations](docs/operations.md#home-map).

### Camera analysis

The camera analysis finds people and 79 kinds of things, such as cups, chairs, dogs and cars, in the picture of the main camera. It runs on the server itself; no picture leaves it. The installer starts the service, and `ROBOS_AI=0` leaves it out. As administrator open **AI Assistant**, enable **Camera analysis** and save, in a profile that permits analysis. Three models of [YOLOX](https://github.com/Megvii-BaseDetection/YOLOX) are included: **Fast**, **Balanced** and **Accurate**. The small ones miss small and distant things and sometimes confuse similar ones; Accurate is better at both and slower.

**Wide** knows 365 kinds of things, among them cabinets, lamps, boxes, carpets and trash cans, and takes about two and a half times as long as Balanced. RobOS does not include it: under **Wide model** an administrator accepts its terms, and the server then downloads it (42 MB). It was trained on a dataset for academic use only, so do not regard it as cleared for commercial use; see the [notices](NOTICE.md#the-wide-model). See [operations](docs/operations.md#optional-intelligence) for a checkout and for a model of your own.

Choose an analysis rate, a minimum confidence and optional comma-separated objects such as `person, cup`, in English or Turkish. Leave them blank for everything. Filters apply to overlays, history and object rules. With a detector running, use **Automations → Object detected** and enter one object to trigger an action such as **Notify**. History shows up to 500 events from the last 24 hours. Short codes associate overlapping boxes across recent frames. The worker gets frames while the main camera sends them.

### AI assistant

**AI Assistant** finds Hermes Agent, Ollama, LM Studio, llama.cpp, vLLM and similar servers on the computer RobOS runs on. Choose one, switch it on and write to it: "How is the battery?", "Drive around", "Dance", "Follow me", "Find a cup and take its photo". Hermes can use the robot from its terminal, Telegram and other channels as well, after **Connect Hermes**. An assistant drives only while you let it, for 1, 5 or 15 minutes, at up to half of the robot's speed, and any drive control takes over. It sees the camera picture only if you allow that. See [operations](docs/operations.md#assistant).

### Automations

Under **Automations**, choose **Repeat every**, enter 60 seconds and leave delay at zero. Deselect **Eco**, select **Notify**, then click **Add**. Check the next interval time and watch the event log for the notification. You can inspect the last attempt, edit the interval, disable the rule or delete it. For an ambient light trigger, set the percentage at which a fresh reading should trigger the actions.

Rules run on the server even when the browser is closed. A rule can have one pending action group at a time. Editing, disabling or deleting it cancels that group. A restart retains future jobs and skips those already due. No rule can start a movement. See [rule timing](docs/api.md#automation-timing).

### Game controller

Connect the controller to the device running the browser via USB or Bluetooth. Focus the tab and press a controller button. Open the controller badge at the top of the panel to see its name, a live drawing, pressed buttons, both sticks and trigger levels. The **Gamepad** card on **Pilot** groups the live diagram, input values, drive settings and device information. You can check inputs before taking control. Connection and disconnection notifications stay in the browser tab. Gamepad input requires a supported browser on localhost or HTTPS.

Expand **Live button values** to check individual input percentages and see which buttons are pressed or touched. **Vibrate on impacts** turns the impact vibration on or off, and **Test vibration** plays one. **Device information** shows the browser slot, button and axis counts, mapping, reported vibration capabilities and time since detection in this tab. **Technical details** shows the raw browser identifier and any vendor and product codes present. Battery level and USB versus Bluetooth transport are unavailable through this interface.

The diagram follows the [standard browser gamepad layout](https://www.w3.org/TR/gamepad/#remapping). Extra buttons use numeric labels. Nonstandard controllers may have a different layout. Only controls exposed by the browser can be displayed. A USB-connected DualSense can report the product name “DualSense Wireless Controller”.

### Power management

Use **Power management** to compare the presets or save one custom profile. Set the wheel speed limit, sampling interval, camera frame rate, display brightness, lights, sound and optional vision processing. A profile change releases the pilot. A running camera recording continues, except in standby. **Standby** uses the least power: camera, sensors, microphone, screen and lights are off, see [standby](docs/robot-link.md#standby). Review the warning threshold, recent profile changes and up to 24 hours of battery history. The charge is worked out from the battery's voltage and is approximate. From robot program version 29 the panel also shows whether the battery is charging or full. There is no runtime estimate. See the [power settings](docs/api.md#power-settings).

### Telemetry

**Telemetry** keeps the readings of the last 90 days, sorted by what the robot did: driving, the assistant's driving, charging, standby and idle time. Open an entry for its charts of distance, battery, speed, light and latency. An administrator can delete one entry or everything. Live values are on **Overview** and **Sensors**.

### Device monitoring and recording

Open **Devices** as administrator. Pair a CyberPi over USB or a JPEG camera of your own for bench tests by following the [device guide in English and Turkish](docs/device-pairing.md). You can use either one on its own. There is no automatic discovery, and this group never drives. Its media lives on the Devices page.

For CyberPi, see the [mBlock Upload program and USB setup in Turkish and English](firmware/cyberpi/README.md). **Devices → CyberPi · mBot2** offers the source file and host command. The dashboard includes recent distance, light and sound levels, four line channels, motion sensors, buttons and encoder readings when declared. The program and USB transport still need an on-device trial.

Open **Manual recording** in either library to choose an automatic stop time and video quality for future manual recordings on this browser. An automation with a recording action has its own settings. Browse clips by day, local start time and trigger. Thumbnails, playback, interruption indicators, download and deletion share the archive's access checks.

## Status

RobOS is a development preview. It drives one real mBot2 with its camera; the [development status](docs/development-status.md) separates what was tried on the real robot from what only tests cover, and [hardware compatibility](docs/hardware-compatibility.md) lists the sources. The camera's SD card and long drives are untested. RobOS is an independent project with no official affiliation to Makeblock or M5Stack.

## Development

Use Node 24 LTS, pnpm 10.34.10 and a recent browser. The repository pins the package manager.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [the local console](http://127.0.0.1:5173). The API listens on loopback port 4100. For a single server run `pnpm build && pnpm start` and open [the built app](http://127.0.0.1:4100) instead. Use one server per data directory: `data-<uid>/` by default, or an absolute `ROBOS_DATA`.

With Docker Engine and Compose v2 or newer, in a checkout:

```sh
cp .env.example .env
docker compose up -d --build
docker compose exec robos cat /storage/server/setup-key
```

Open [the Compose console](http://127.0.0.1:8080) and enter the printed key on first setup. The server publishes only to loopback. Set `ROBOS_ROBOT_BIND` so that the robot can reach it, and `ROBOS_RECORDINGS` to a fresh directory to keep recordings on the host. See [operations](docs/operations.md) for private HTTPS, all settings, backup and restore.

### Checks

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm e2e
pnpm benchmark
uv run --directory services/ai --python 3.12 --frozen pytest -q
```

Browser tests use installed Chrome on macOS when present. Other environments use Playwright Chromium. Tests create isolated temporary databases and synthetic accounts. A small test robot and a test camera in `tests/` stand in for the hardware there and in the benchmark; the product contains neither. No physical motor commands, cloud calls or flash steps belong in these checks.

### Releases

Releases are numbered by year, month and count, for example `2026.12.1`. **Actions → release → Run workflow** on GitHub releases `main` under the next number: it runs every check, builds the images for amd64 and arm64, pushes them to GitHub Container Registry and publishes `install.sh` with the release. See [operations](docs/operations.md#releases-and-the-installer).

## Documentation

| | |
| --- | --- |
| **Use** | [Installation](INSTALLATION.md) · [Remote driving, camera and sound](docs/robot-link.md) · [Operations](docs/operations.md) · [Bench devices](docs/device-pairing.md) |
| **Build** | [Architecture and boundaries](docs/architecture.md) · [API and protocols](docs/api.md) · [Development status](docs/development-status.md) · [Hardware compatibility](docs/hardware-compatibility.md) · [Hardware tests](tests/hardware/README.md) |
| **Firmware** | [RobOS Rasta for the CyberPi](firmware/cyberpi-native/README.md) · [Camera](firmware/cams3/README.md) · [CyberOS programs](firmware/cyberpi/README.md) |
| **Project** | [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Changes](CHANGELOG.md) |

## License

RobOS is [MIT licensed](LICENSE). [NOTICE.md](NOTICE.md) lists the parts by others and their terms. The optional Wide model is not part of RobOS and is not cleared for commercial use.
