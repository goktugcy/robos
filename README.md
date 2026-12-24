# RobOS

RobOS is a self-hosted robotics console for a private network. The current release drives one **simulated** differential-drive robot, with independently switchable controller and camera connections. It runs without a cloud account, an AI model or a physical robot.

![RobOS live simulator in the browser](docs/dashboard.png)

**Development preview, MIT.** An independent read-only device group supports deliberate pairing. CamS3 firmware compiles for one revision and awaits hardware verification. Physical motor output is disabled. RobOS is an independent project with no official affiliation to Makeblock or M5Stack. See [development status](docs/development-status.md) and [hardware compatibility](docs/hardware-compatibility.md) before connecting equipment.

## Start locally

Use Node 24 LTS, pnpm 10.34.10 and a recent browser. The repository pins the package manager. From the repository root run these commands.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Visit [the local console](http://127.0.0.1:5173). The API listens on loopback port 4100. Use the Vite address for development. For a single server run `pnpm build && pnpm start` and open [the built app](http://127.0.0.1:4100) instead. Use one server per data directory. Native development uses `data-<uid>/` by default. Set an absolute `ROBOS_DATA` to override it.

1. Create the first local administrator. Use a username of 2–32 letters, digits, hyphens or underscores and a unique password of at least 12 characters. There is no default password. Switch language before sign-in or under Settings.
2. Select **Start driving** on any page. The drive controls stay in the corner while you move between pages; **Pilot** has the larger view. Hold W, A, S, D, an arrow, or a touch control. A/D pivot. Use two keys for an arc, or choose Joystick. Release to stop. Escape stops at once, also while typing. The control session belongs to this tab and ends with **End driving** or when the tab is hidden.
3. To try a gamepad, connect it to the browser host and press a button, then start driving with the triggers and the left stick let go. R2 drives forward and L2 backward, faster the harder you press, up to the speed setting. The left stick steers: the further it leans, the tighter the arc. Without a trigger it turns the robot on the spot, and both triggers together brake. Stopping at an obstacle or a knock vibrates the controller, harder for faster and harder impacts.
4. Use **Simulator** to simulate packet delay on acknowledgements, controller or camera loss, stale samples, obstacles and battery changes. Restore the state and acquire a new session after a fault. Emergency stop latches through restarts. Only an administrator can reset it. Reset leaves motion stopped.
5. Start recording from the camera toolbar. You can close the browser, return and stop recording. View, filter, download or delete clips under the picture on **Camera**. Camera uses a fixed workshop test image with a live UTC clock and simulated heading. The scene does not represent the obstacle arena. No microphone is used.
6. Try a rule under **Automations**, for example battery ≤ 20% → Eco. Set the simulated battery to 19% under **Simulator**. Verify the event and mode, then restore the battery and power profile.

## Check a gamepad

Connect the controller to the device running the browser via USB or Bluetooth. Focus the tab and press a controller button. Open the controller badge at the top of the simulator to see its name, a live drawing, pressed buttons, both sticks and trigger levels. The **Gamepad** card on **Pilot** groups the live diagram, input values, drive settings and device information. You can check inputs before taking control. Connection and disconnection notifications stay in the browser tab. Gamepad input requires a supported browser on localhost or HTTPS.

Expand **Live button values** to check individual input percentages and see which buttons are pressed or touched. **Vibrate on impacts** turns the impact vibration on or off, and **Test vibration** plays one. **Device information** shows the browser slot, button and axis counts, mapping, reported vibration capabilities and time since detection in this tab. **Technical details** shows the raw browser identifier and any vendor and product codes present. Battery level and USB versus Bluetooth transport are unavailable through this interface.

The diagram follows the [standard browser gamepad layout](https://www.w3.org/TR/gamepad/#remapping). Extra buttons use numeric labels. Nonstandard controllers may have a different layout. Only controls exposed by the browser can be displayed. A USB-connected DualSense can report the product name “DualSense Wireless Controller”.

## Power management

Use **Power management** to compare the simulator presets or save one custom profile. Set the wheel speed limit, sampling interval, camera frame rate and JPEG quality, display brightness, lights, sound and optional vision processing. A profile change releases the pilot. A running camera recording continues. Review the estimated runtime, warning threshold, recent profile changes and up to 24 hours of battery history. These estimates describe the simulator only. See the [power settings](docs/api.md#simulator-power).

## Device monitoring and recording

Open **Devices** as administrator. Pair an independent test camera or test controller by following the [device guide in English and Turkish](docs/device-pairing.md). You can use either one on its own. There is no automatic discovery or physical driving. Bench media lives on the Devices page, separate from the simulator.

For CyberPi, see the [mBlock Upload program and USB setup in Turkish and English](firmware/cyberpi/README.md). **Devices → CyberPi · mBot2** offers the source file and host command. The dashboard includes recent distance, light and sound levels, four line channels, motion sensors, buttons and encoder readings when declared. The program and USB transport still need an on-device trial.

Open **Manual recording** in either library to choose an automatic stop time and video quality for future manual recordings on this browser. A simulator automation with a recording action has its own settings. Browse clips by day, local start time and trigger. Thumbnails, playback, interruption indicators, download and deletion share the archive's access checks.

## Local camera analysis

Configure the [optional vision worker](docs/operations.md) and open **AI Assistant** as administrator. In a profile that permits analysis, enable **Camera analysis** and save. OpenCV can detect changes between frames without a model. Object boxes and object rules require a compatible local ONNX model and its label file. No model is bundled or downloaded.

Choose an analysis rate, a minimum confidence and optional comma-separated classes such as `person, cup`. Leave classes blank to allow all labels. Filters apply to overlays, history and object rules. With a detector running, use **Automations → Object detected** and enter one model label to trigger an action such as **Notify**. History shows up to 500 events from the last 24 hours. Short codes associate overlapping boxes across recent frames. Only the simulator feeds the worker.

## Simulator automations

Under **Automations**, choose **Repeat every**, enter 60 seconds and leave delay at zero. Deselect **Eco**, select **Notify**, then click **Add**. Check the next interval time and watch the event log for the notification. You can inspect the last attempt, edit the interval, disable the rule or delete it. For an ambient light trigger, set the percentage at which a fresh reading should trigger the actions.

Rules run on the server even when the browser is closed. A rule can have one pending action group at a time. Editing, disabling or deleting it cancels that group. A restart retains future jobs and skips those already due. The simulator has independent control safeguards. See [rule timing](docs/api.md#automation-timing).

## Remote driving the mBot2

The real robot drives through the robot link. Save its Wi-Fi network and create its program under **Robot connection**, upload it with mBlock and select **mBot2** as the drive target there or in **Pilot**. Test with the wheels lifted first. See [remote driving](docs/robot-link.md) for setup, safety and troubleshooting.

## Server and Compose

The server can be any always-on machine on the robot's network, such as a Raspberry Pi 5 or a Mac. Use a 64-bit OS on the central server. The server and recording service stay on the host.

On a Raspberry Pi or another 64-bit Linux host, one command installs the latest release with Docker and publishes the panel privately over HTTPS with Tailscale. See [remote driving](docs/robot-link.md#1-prepare-the-server).

```sh
curl -fsSL https://github.com/goktugcy/robos/releases/latest/download/install.sh | sudo bash
```

A release comes from a version tag: `git tag v0.3.0 && git push origin v0.3.0` runs every check, builds the image for amd64 and arm64, pushes it to GitHub Container Registry and publishes `install.sh` with the release. See [operations](docs/operations.md#releases-and-the-installer).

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

Browser tests use installed Chrome on macOS when present. Other environments use Playwright Chromium. Tests create isolated temporary databases and synthetic accounts. The benchmark starts an isolated loopback simulator. No physical motor commands, cloud calls or flash steps belong in these checks.

## Project guide

- [Architecture and boundaries](docs/architecture.md) · [API and protocols](docs/api.md) · [Test results and roadmap](docs/development-status.md)
- [Remote driving](docs/robot-link.md) · [CyberPi](firmware/cyberpi/README.md) · [Unit CamS3 5MP](firmware/cams3/README.md) · [Hardware test gates](tests/hardware/README.md)
- [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Changes](CHANGELOG.md) · [Licenses](NOTICE.md)
