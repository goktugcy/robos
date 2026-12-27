# Operations

## Host and private access

Use any always-on machine on the robot's network as the central host, for example a Raspberry Pi 5 or the Mac you develop on. The mBot2 connects to it over Wi-Fi, see [remote driving](robot-link.md). Prepare a 64-bit OS, Docker Engine with Compose, correct system time and an NVMe directory dedicated to RobOS. Test available storage on that host. Follow the [installation guide](../INSTALLATION.md), or build and start from the repository as shown in [the README](../README.md#development). No physical hardware is required or discovered automatically.

Compose keeps the web server and API in one container, the SQLite volume at `/storage/server`, clips at `/media/robos` and Mosquitto on the internal network. The init job creates credentials and writes only the relevant key to each service volume. No MQTT, model or vision port is published. Keep the loopback port mapping. Use a private reverse proxy with WebSocket forwarding and TLS, for example Tailscale Serve on the Pi, pointing to the loopback HTTP port. Set ROBOS_ORIGIN to the exact HTTPS origin users see, without a trailing slash. Restrict access in the tailnet. Do not use public sharing or port forwarding. Restart Compose after changing environment variables.

For a local-only setup on another machine, use an authenticated SSH tunnel to forward your own loopback port 8080 to the Pi's 127.0.0.1 port 8080 and open http://127.0.0.1:8080. Origin checks distinguish localhost from 127.0.0.1. Check the configured host, scheme and port if you see an origin error.

## Releases and the installer

Releases are numbered year.month.number, for example `2026.12.1`, counting from 1 each month. **Actions → release → Run workflow** on GitHub, with the branch `main`, takes the next number and creates the tag; the release is titled `RobOS Rasta v2026.12.2`, and the panel shows `Rasta v2026.12.2` under its logo. Pushing such a tag by hand releases that commit instead. The workflow runs the checks, builds the server image, with the CyberPi firmware inside, natively on amd64 and arm64 runners, joins both under `ghcr.io/goktugcy/robos:2026.12.1` and `latest`, and publishes a GitHub Release with `install.sh` and its SHA-256. A tag with a suffix, such as `2026.12.1-rc.1`, becomes a pre-release and does not move `latest`. If a check fails, nothing is released. In a public repository the workflow then runs the published installer on a fresh amd64 and arm64 machine, twice, without Tailscale. The arm64 runner is free for public repositories. After the first release, set the package's visibility to public under **Packages → robos → Package settings** if it is private, or the installer cannot pull the image and builds it on the host instead, which takes 10 to 30 minutes on a Raspberry Pi 5.

[install.sh](../scripts/install.sh) runs as root on a 64-bit Linux host such as Debian, Ubuntu or Raspberry Pi OS. On a Mac, and on Windows in a WSL 2 terminal, it uses a running Docker Desktop, installs into `~/robos` without sudo and leaves Tailscale out unless `ROBOS_TAILSCALE=1`; there it has only run against stand-ins for the system's commands. On Linux it installs Docker from get.docker.com and Tailscale from tailscale.com when missing, downloads the release's source archive to `/opt/robos/releases/<tag>`, points `/opt/robos/current` at it, keeps the settings in `/opt/robos/.env` (mode 600) and runs Compose with the released image. `tailscale serve` publishes the loopback port over HTTPS in the tailnet; MagicDNS and HTTPS certificates must be enabled in the Tailscale admin console. `ROBOS_ORIGIN` is set to that HTTPS name. Running the installer again upgrades and keeps volumes, settings and both ports. A first installation takes the first free port from 8080 and the first free Tailscale HTTPS port of 443, 8443 and 10000, so it leaves other services on the host alone. Release 2026.12.1 did not do this and could take over port 443. Settings: `ROBOS_VERSION`, `ROBOS_DIR`, `ROBOS_LAN_IP`, `ROBOS_PORT`, `ROBOS_HTTPS_PORT`, `ROBOS_TAILSCALE=0`, `ROBOS_AI=0` and `ROBOS_BUILD=1`. The camera analysis starts after the panel; if it fails, the installer says so and the panel keeps running. The same holds for the bridge to assistants on the host. Back up before an upgrade as described below.

## Environment

Compose reads `.env`. Native runs read the process environment. Use absolute paths. Native data, keys, clips and models belong outside any web root.

| Variable | Meaning |
| --- | --- |
| ROBOS_IMAGE | Compose image of the server. `robos:local`, built from the checkout, by default; the installer sets a released image |
| ROBOS_PORT | Compose host port, 8080 |
| ROBOS_VERSION | Release the panel shows under its logo. Set by the installer, empty in a checkout |
| ROBOS_FIRMWARE | Native directory with the built CyberPi firmware: `bootloader.bin`, `partitions.bin` and `firmware.bin`. Defaults to PlatformIO's output in `firmware/cyberpi-native` |
| ROBOS_CAMERA_FIRMWARE | The same for the camera. Defaults to PlatformIO's output in `firmware/cams3` |
| PORT, ROBOS_HOST | Native API port 4100, loopback by default. Any other bind requires ROBOS_DATA and ROBOS_ORIGIN. Use a protected private network |
| ROBOS_ORIGIN | Exact browser origin, including non-default port |
| ROBOS_DATA, ROBOS_MEDIA | Native SQLite and media directories. Media defaults to recordings inside the data directory |
| ROBOS_RECORDINGS | Compose host storage parent or named volume |
| ROBOS_QUOTA_MB, ROBOS_RETENTION_DAYS | Soft media limit in MiB and retention days. Defaults 2048 and 14. Old matching files are removed at startup and hourly. A 128 MiB free-space floor also limits recording |
| ROBOS_BENCH_QUOTA_MB | Separate soft limit for the administrator archive in `bench-01/`, default 1024 MiB. The same retention period and free-space floor apply to both archives |
| ROBOS_MEMORY, VISION_MEMORY | Compose memory limits for server and worker. Defaults 1536m and 1024m |
| ROBOS_AI | Installer only: 1 runs the camera analysis (default), 0 leaves it out. Kept on upgrades |
| ROBOS_VISION_IMAGE | Compose image of the camera analysis. `robos-vision:local`, built from the checkout, by default; the installer sets the released image, tag `vision-<version>` of the server's package |
| VISION_CPUS | Cores the camera analysis may use, default 1. The installer sets 2 on hosts with four or more |
| FFMPEG_PATH | Optional local FFmpeg with libx264. Compose uses the OS package |
| MQTT_URL, MQTT_PASSWORD_FILE | Optional native telemetry broker and password file for user robos. No consumer or control topic is needed |
| OLLAMA_URL | An Ollama on another trusted computer. Assistants on this one are found without it |
| ROBOS_AI_BRIDGE, ROBOS_PANEL_PORT | Set by Compose: the socket file to the host's assistants, and the panel's port as the host sees it |
| ROBOS_VISION_URL, VISION_SECRET_FILE | Native private worker address and shared secret file. Compose sets these automatically |
| ROBOS_MODELS | Optional host directory with a detector of your own, mounted read-only in the AI profile |
| ROBOS_ROBOT_PORT, ROBOS_ROBOT_HOST | Robot link listener, port 4110 on all interfaces by default in native runs. `0` turns it off. See [remote driving](robot-link.md) |
| ROBOS_ROBOT_BIND | Compose host address for the robot link port. Loopback by default, so set the server's LAN address |
| ROBOS_ROBOT_ADDRESS | Comma-separated addresses the panel suggests for the robot program. Defaults to the host's LAN addresses, which are wrong inside a container |

## Recordings and pairing

The main camera and the [device group](device-pairing.md) have independent recording limits under the media root. Each new MP4 can have a `.mp4.jpg` thumbnail and `.mp4.json` index. Keep the entire tree together when backing up. Usage and cleanup include these files. Never serve a recording directory as static content. Old recordings remain playable without metadata. A process crash can leave a partial recording that is quarantined on startup. A clean loss of input closes the clip and marks it interrupted. Only an explicit start creates another bench recording. **Continuous recording** of the main camera writes files of ten minutes, starts again when the camera returns or the server restarts, and on a full quota deletes its own oldest files or stops. The quota is `ROBOS_QUOTA_MB`, 2 GB by default, and files older than `ROBOS_RETENTION_DAYS` go in any case.

When restoring a backup, keep the server isolated until you have reviewed and revoked restored device entries. A saved credential digest can re-enable a previously revoked device. Confirm the device group and the main archive each have the intended storage policy.

## Optional intelligence

### Assistant

**AI Assistant** lists what it finds on the server's computer: Hermes Agent on port 8642, and Ollama, LM Studio, llama.cpp, vLLM and other servers with OpenAI's interface on any port. On Linux it finds them by their answers, also in a container whose port is published on the host; on a Mac and on Windows only on their usual ports 11434, 1234, 8080 and 8000. A server has to be running and hold a model. Choose a model and switch the assistant on. A model has to be able to use tools to act; others only talk. Small models on a Raspberry Pi can take minutes. The panel ends an answer after five.

With Compose on Linux the server reaches these programs through the `bridge` service, which the installer starts. In a checkout run `docker compose --profile assistant up -d`. `scripts/check-bridge.sh docker compose` checks it while no Ollama runs.

**Hermes Agent** answers with its own model and memory, and can use the robot from its terminal, Telegram and other channels too. Select **Connect Hermes** and run the command shown on the server as the user who runs Hermes. It switches on Hermes's local interface, trades keys with the panel, adds RobOS as an MCP server and restarts Hermes's gateway, all with `hermes config set`. Hermes's port has to be between 8642 and 8659 with Compose. The connection was tried with Hermes Agent 1.0.6 and a stand-in for its model. **Disconnect** makes the key useless at once; `hermes config unset mcp_servers.robos` removes the entry in Hermes.

**May look at the camera picture** is off at first. With a cloud model, or Hermes using one, pictures then go to that provider; without it the model still gets your messages, the sensor values and the names of recognised objects.

To let it drive, select **Start driving** and then 1, 5 or 15 minutes beside **Let the assistant drive**. Stay beside the robot and keep the tab visible. Any drive control, key or trigger takes over and ends the permission. See [the limits](architecture.md#boundaries).

Ask in your own words: "drive around", "draw a square", "dance", "follow me", "find a cup and take its photo". The robot goes on by itself until it is done or the permission is up, turning away from what its distance sensor sees. It misses stairs, edges, thin chair legs and low things: block stairs and keep it on the floor. Finding and following need **Camera analysis** switched on, and following is slower than walking. **End permission** or any drive control stops everything. How well a request is understood depends on the model; small local ones manage simple requests only. After an upgrade from 2026.12.5 restart Hermes once with `hermes gateway restart`, because it reads the list of tools at its start. No assistant has driven the real robot yet.

### Camera analysis

### Home map

Under **Home map** select **Start mapping**, then drive slowly through every room with the lights on, and come back to where you began. Or open the driving permission and select **Let it roam by itself**; stay with the robot, which cannot see stairs or edges. The camera must be connected, the analysis service must run, and eco mode pauses it. The camera analysis itself need not be on; with it, furniture appears on the map.

**Places recognised again** should grow when the robot returns somewhere. Without that the map drifts by a few percent of the way. Plain walls, darkness and much faster driving prevent it, and so can quite different light. On photos of ten real rooms the service recognised all ten from 10 to 20 cm beside, seven of them in other light as well, and mistook none. After a restart the panel says that the robot does not know where it is; drive it to a place it has seen, facing the same way.

The installer starts the camera analysis. In a checkout run `docker compose --profile ai up -d --build`. Then enable **Camera analysis** in AI Assistant, which also shows whether the service runs, its model and the milliseconds per picture. The image holds YOLOX Nano, Tiny and S, trained on the 80 classes in [coco.txt](../services/ai/coco.txt); the build downloads them from the official release and checks their SHA-256. **Fast**, **Balanced** and **Accurate** choose between them, and only the chosen one is in memory. The running service has no published port and downloads nothing. It takes every picture size of the camera and scales it to 416 × 416, or 640 × 640 for Accurate, which finds smaller things and takes about two and a half times as long as Balanced.

**Wide**, D-FINE-S, knows the 365 kinds of things in [objects365.txt](../services/ai/objects365.txt), under the same names as the others where they know them too. It is not in the image, because its training data is for [academic use only](../NOTICE.md#the-wide-model). Under **Wide model** an administrator accepts that and starts the download of 42 MB from Hugging Face; then choose **Wide** under **Model** and save. The file is in the server's data directory under `models/`, and **Delete the model** removes it. The analysis service gets it from the server and again after each of its starts. The service then used about 450 MB of memory on the development Mac; its limit is VISION_MEMORY, 1024m.

On ten photos of real rooms at 640 pixels, with two threads on the development Mac, Balanced found 18 things in 32 ms a picture and Wide 94 in 82 ms. Nobody counted how many of them were right; both make mistakes. While the robot drives to something that Balanced knows, Balanced takes over. The panel shows the time on your own host. If Wide takes longer than about a second there, the robot sees obstacles beside the ultrasonic sensor's beam late or not at all while it drives around by itself: use Balanced for that.

```sh
cd /opt/robos/current
sudo docker compose --env-file /opt/robos/.env --profile ai ps vision
sudo bash scripts/check-vision.sh docker compose --env-file /opt/robos/.env
```

The second command sends YOLOX's example picture through the service, with each bundled model, checks the result and prints the median time on this host. The analysis uses at most VISION_CPUS cores, and the server goes first when all are busy.

To use another trusted detector, put `detector.onnx` and `detector.txt`, one label per line, into ROBOS_MODELS and restart the service. It gets one 640 × 640 RGB picture scaled to 0–1 and must return YOLO output [1, 4 + classes, anchors]: center XYWH in pixels and a confidence per class, without embedded NMS. Such a model has only been tested with synthetic output. The person trigger expects the literal label `person`. Confidence defaults to 0.45.

Set the [analysis options](api.md#camera-analysis) separately from capture FPS. Analysis is limited to one request in flight and slows down when processing takes longer than four fifths of the requested interval. Eco, standby, camera loss or a profile without vision permission suspend analysis. Without a camera on the main screens there is nothing to analyse. Object rules need a running detector and a model label allowed by the class filter. A person rule also requires the person class to pass the filter.

For native testing, create a private random secret file outside the repository. Export its absolute path in VISION_SECRET_FILE for both processes. Export ROBOS_VISION_URL=http://127.0.0.1:8100 for the API. Run the worker with `uv run --directory services/ai --python 3.12 --frozen uvicorn main:app --host 127.0.0.1 --port 8100`. Set VISION_THREADS to the number of cores to use. A checkout holds no model, so without one the worker detects motion only: download [yolox_tiny.onnx](https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_tiny.onnx) and its siblings `yolox_nano.onnx` and `yolox_s.onnx` to `services/ai/model/`, or set VISION_MODEL to the absolute path of your own. A single worker holds the previous motion frame for a single input source.

## Scheduled actions

Daily schedules use the API process time zone. The editor displays activity timestamps in the browser's time zone. Check the server clock and schedules before leaving the API running unattended. To suspend a rule and cancel any pending action, disable it in **Automations**. Restarting the API preserves future delays and cooldowns. Expired delays produce a warning on restart. Past intervals are skipped. A restored backup may contain previously enabled rules. Review the restored schedule before reconnecting clients.

## Backup, restore and upgrade

1. End driving and recording, wait for the clip to appear and stop the server. For Compose use `docker compose stop`. Preserve volumes. Never copy just a live SQLite main file.
2. For native installations, copy the complete ROBOS_DATA directory including WAL sidecars, `secret.key` (the key to the robot's saved Wi-Fi network), emergency latch and any separate ROBOS_MEDIA tree. For Compose, archive the mounted directories from the stopped container using `docker compose cp robos:/storage/server ./backup-server` and `docker compose cp robos:/media/robos ./backup-clips` into fresh destinations. Store the configuration separately. Restrict and encrypt backups as they include account and session data.
3. Validate the copy with `sqlite3 backup-server/robos.sqlite 'PRAGMA integrity_check'`. Keep the current installation intact until a test restoration succeeds.
4. Restore into a clean installation of the same version. For native runs, set ROBOS_DATA and ROBOS_MEDIA to private copies. For Compose, run the init service once, create the stopped server container, then copy the backed-up contents with `docker compose cp ./backup-server/. robos:/storage/server/` and `docker compose cp ./backup-clips/. robos:/media/robos/`. Ensure UID 1000 owns the files. Invalidate restored sessions with `sqlite3 backup-server/robos.sqlite 'DELETE FROM sessions'` on the restoration copy before transferring it.
5. Start locally. Verify sign-in, stop state, clip playback, and rule settings. For upgrades, back up first, check out the reviewed version, run the frozen install and build or `docker compose up -d --build`. Database initialization runs on startup. Roll back by restoring both the old code and its matching backup.

## Troubleshooting

- **Unable to drive**. Look for another tab that is driving, latch, missing telemetry, suspended mode or battery at or below 1%. Clear the condition explicitly. Reconnect with a fresh lease. Check the robot's status on Robot connection and its screen, see [troubleshooting](robot-link.md#troubleshooting).
- **No gamepad**. Use localhost or HTTPS. Focus the panel's tab, press a button, release it, check axes and verify the button index.
- **No camera or recording**. For the main camera, see **Camera status** on the Camera page: _Disconnected_ means that it does not reach the server's robot link port, _Connected, no picture_ that its sensor sends nothing, and _Standby_ that the power mode keeps it off. Its USB console names the reason. See [Connect the camera](robot-link.md#connect-the-camera). For a bench camera, check its state on Devices, free space and the recorder state in Diagnostics. Verify FFmpeg supports libx264. After a crash, preserve any `.part.interrupted` files before retention runs. Inspect a copy with ffprobe. Incomplete files are never treated as finished clips.
- **Stale services**. Check `docker compose ps`, `docker compose logs --tail 100 robos mqtt` and private host reachability. Driving works without MQTT, Ollama and vision. Do not post logs containing credentials or private images.
