# RobOS

RobOS is a self-hosted robotics console for a private network. It drives one real [mBot2](docs/robot-link.md) over Wi-Fi from the browser, shows its sensors live and keeps their history. It runs without a cloud account or an AI model. If you like, an assistant of your own, Hermes Agent or a local model, can use it too.

![RobOS overview with a connected robot, here the test robot of the browser tests](docs/dashboard.png)

**Development preview, MIT.** The [camera](docs/robot-link.md#connect-the-camera), an M5Stack Unit CamS3-5MP, runs our firmware on the robot and feeds the main screens; its SD card and long drives are untested. A separate read-only device group supports bench tests. RobOS is an independent project with no official affiliation to Makeblock or M5Stack. See [development status](docs/development-status.md) and [hardware compatibility](docs/hardware-compatibility.md) before connecting equipment.

## Start locally

Use Node 24 LTS, pnpm 10.34.10 and a recent browser. The repository pins the package manager. From the repository root run these commands.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Visit [the local console](http://127.0.0.1:5173). The API listens on loopback port 4100. Use the Vite address for development. For a single server run `pnpm build && pnpm start` and open [the built app](http://127.0.0.1:4100) instead. Use one server per data directory. Native development uses `data-<uid>/` by default. Set an absolute `ROBOS_DATA` to override it.

1. Create the first local administrator. Use a username of 2–32 letters, digits, hyphens or underscores and a unique password of at least 12 characters. There is no default password. Switch language before sign-in or under Settings.
2. Pair the robot under **Robot connection**: save its Wi-Fi network, create its program and upload it with mBlock. See [remote driving](docs/robot-link.md). Until then every reading stays empty and **Start driving** is off.
3. Lift the wheels for the first try: these are real motors. Select **Start driving** on any page. The drive controls stay in the corner while you move between pages; **Pilot** has the larger view. Hold W, A, S, D, an arrow, or a touch control. A/D pivot. Use two keys for an arc, or choose Joystick. Release to stop. Escape stops at once, also while typing. The control session belongs to this tab and ends with **End driving** or when the tab is hidden.
4. To use a gamepad, connect it to the browser host and press a button, then start driving with the triggers and the left stick let go. R2 drives forward and L2 backward, faster the harder you press, up to the speed setting. ✕ is the horn, ○ stops, □ takes a photo, △ starts and stops a recording, L1 switches precision, R1 the lights, and up and down change the speed limit. **Pilot → Gamepad → Button functions** assigns every button, gas and reverse included. The left stick steers: the further it leans, the tighter the arc. Without a trigger it turns the robot on the spot, and both triggers together brake. Stopping at an obstacle or a knock vibrates the controller, harder for faster and harder impacts.
5. **Emergency stop** latches through restarts. Only an administrator can reset it. Reset leaves motion stopped.

## Check a gamepad

Connect the controller to the device running the browser via USB or Bluetooth. Focus the tab and press a controller button. Open the controller badge at the top of the panel to see its name, a live drawing, pressed buttons, both sticks and trigger levels. The **Gamepad** card on **Pilot** groups the live diagram, input values, drive settings and device information. You can check inputs before taking control. Connection and disconnection notifications stay in the browser tab. Gamepad input requires a supported browser on localhost or HTTPS.

Expand **Live button values** to check individual input percentages and see which buttons are pressed or touched. **Vibrate on impacts** turns the impact vibration on or off, and **Test vibration** plays one. **Device information** shows the browser slot, button and axis counts, mapping, reported vibration capabilities and time since detection in this tab. **Technical details** shows the raw browser identifier and any vendor and product codes present. Battery level and USB versus Bluetooth transport are unavailable through this interface.

The diagram follows the [standard browser gamepad layout](https://www.w3.org/TR/gamepad/#remapping). Extra buttons use numeric labels. Nonstandard controllers may have a different layout. Only controls exposed by the browser can be displayed. A USB-connected DualSense can report the product name “DualSense Wireless Controller”.

## Power management

Use **Power management** to compare the presets or save one custom profile. Set the wheel speed limit, sampling interval, camera frame rate, display brightness, lights, sound and optional vision processing. A profile change releases the pilot. A running camera recording continues. Review the warning threshold, recent profile changes and up to 24 hours of battery history. The charge is worked out from the battery's voltage and is approximate. From robot program version 29 the panel also shows whether the battery is charging or full. There is no runtime estimate. See the [power settings](docs/api.md#power-settings).

## Device monitoring and recording

Open **Devices** as administrator. Pair a CyberPi over USB or a JPEG camera of your own for bench tests by following the [device guide in English and Turkish](docs/device-pairing.md). You can use either one on its own. There is no automatic discovery, and this group never drives. Its media lives on the Devices page.

For CyberPi, see the [mBlock Upload program and USB setup in Turkish and English](firmware/cyberpi/README.md). **Devices → CyberPi · mBot2** offers the source file and host command. The dashboard includes recent distance, light and sound levels, four line channels, motion sensors, buttons and encoder readings when declared. The program and USB transport still need an on-device trial.

Open **Manual recording** in either library to choose an automatic stop time and video quality for future manual recordings on this browser. An automation with a recording action has its own settings. Browse clips by day, local start time and trigger. Thumbnails, playback, interruption indicators, download and deletion share the archive's access checks.

## Local camera analysis

The camera analysis finds people and 79 kinds of things, such as cups, chairs, dogs and cars, in the picture of the main camera. It runs on the server itself; no picture leaves it. The installer starts the service, and `ROBOS_AI=0` leaves it out. As administrator open **AI Assistant**, enable **Camera analysis** and save, in a profile that permits analysis. Three models of [YOLOX](https://github.com/Megvii-BaseDetection/YOLOX) are included: **Fast**, **Balanced** and **Accurate**. The small ones miss small and distant things and sometimes confuse similar ones; Accurate is better at both and slower. See [operations](docs/operations.md#optional-intelligence) for a checkout and for a model of your own.

Choose an analysis rate, a minimum confidence and optional comma-separated objects such as `person, cup`, in English or Turkish. Leave them blank for everything. Filters apply to overlays, history and object rules. With a detector running, use **Automations → Object detected** and enter one object to trigger an action such as **Notify**. History shows up to 500 events from the last 24 hours. Short codes associate overlapping boxes across recent frames. The worker gets frames while the main camera sends them.

## AI assistant

**AI Assistant** finds Hermes Agent, Ollama, LM Studio, llama.cpp, vLLM and similar servers on the computer RobOS runs on. Choose one, switch it on and write to it: "How is the battery?", "Drive around", "Dance", "Follow me", "Find a cup and take its photo". Hermes can use the robot from its terminal, Telegram and other channels as well, after **Connect Hermes**. An assistant drives only while you let it, for 1, 5 or 15 minutes, at up to half of the robot's speed, and any drive control takes over. It sees the camera picture only if you allow that. See [operations](docs/operations.md#assistant).

## Automations

Under **Automations**, choose **Repeat every**, enter 60 seconds and leave delay at zero. Deselect **Eco**, select **Notify**, then click **Add**. Check the next interval time and watch the event log for the notification. You can inspect the last attempt, edit the interval, disable the rule or delete it. For an ambient light trigger, set the percentage at which a fresh reading should trigger the actions.

Rules run on the server even when the browser is closed. A rule can have one pending action group at a time. Editing, disabling or deleting it cancels that group. A restart retains future jobs and skips those already due. No rule can start a movement. See [rule timing](docs/api.md#automation-timing).

## Remote driving the mBot2

The real robot drives through the robot link. Save its Wi-Fi network under **Robot connection**, then either install **RobOS Rasta**, our own CyberPi firmware, from the panel over USB, with a backup of Makeblock's firmware first, or upload `robot.py` with mBlock. The robot connects by itself, and **Start driving** is ready. Test with the wheels lifted first. See [remote driving](docs/robot-link.md) for setup, safety and troubleshooting.

## Server and Compose

The server can be any always-on machine on the robot's network, such as a Raspberry Pi 5 or a Mac. Use a 64-bit OS on the central server. The server and recording service stay on the host.

On a Raspberry Pi or another 64-bit Linux host such as Debian or Ubuntu, one command installs the latest release with Docker and publishes the panel privately over HTTPS with Tailscale. See [remote driving](docs/robot-link.md#1-prepare-the-server).

```sh
curl -fsSL https://github.com/goktugcy/robos/releases/latest/download/install.sh | sudo bash
```

On a Mac, or on Windows in a WSL 2 terminal, start Docker Desktop and run the same command with `| bash` instead of `| sudo bash`. This way has not been tried on a real Mac or Windows computer yet.

Releases are numbered by year, month and count, for example `2026.12.1`. **Actions → release → Run workflow** on GitHub releases `main` under the next number: it runs every check, builds the images for amd64 and arm64, pushes them to GitHub Container Registry and publishes `install.sh` with the release. See [operations](docs/operations.md#releases-and-the-installer).

In a local checkout with Docker Engine and Compose v2 or newer run the following.

```sh
cp .env.example .env
docker compose up -d --build
docker compose exec robos cat /storage/server/setup-key
```

Open [the Compose console](http://127.0.0.1:8080) on the server or through a private tunnel. On first setup enter the printed key. Keep it private. The server publishes only to loopback. Point `ROBOS_RECORDINGS` at an NVMe directory before starting to use host storage. The installer creates a dedicated `robos` child there for UID 1000. Choose a fresh directory. All other storage defaults to named volumes.

See [operations](docs/operations.md) for private HTTPS, optional AI, environment settings, backup, restore, upgrades and troubleshooting. Compose configuration was parsed locally. Container startup and Pi performance require validation.

## Checks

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

## Project guide

- [Architecture and boundaries](docs/architecture.md) · [API and protocols](docs/api.md) · [Test results and roadmap](docs/development-status.md)
- [Remote driving](docs/robot-link.md) · [CyberPi](firmware/cyberpi/README.md) · [Own CyberPi firmware](firmware/cyberpi-native/README.md) · [Camera firmware](firmware/cams3/README.md) · [Hardware test gates](tests/hardware/README.md)
- [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Changes](CHANGELOG.md) · [Licenses](NOTICE.md)
