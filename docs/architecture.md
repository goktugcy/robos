# Architecture

Any always-on machine on the robot's network is the central server. The proposed physical layout has a separate CyberPi and a separate U174-B on a private network. Video never passes through the motion controller. The paired mBot2 is the only robot and connects over the [robot link](robot-link.md). Without it, readings are empty and driving is off. A second read-only group accepts [independent device connections](device-pairing.md) through the API.

```mermaid
flowchart LR
  UI[React browser] <-->|authenticated control and state WS| API[Fastify authority]
  UI <-->|REST and authenticated JPEG / MP4| API
  API --> DB[(SQLite)]
  Device[CyberPi over USB] -->|telemetry| Bench[Read-only device gateway]
  Own[Own HTTPS device] -->|JPEG and RSSI| Bench
  Bench --> API
  Bench --> Capture2[Separate FFmpeg process]
  Capture2 --> Private[(Admin archive)]
  API --> Physical[PhysicalRobotAdapter]
  Physical <-->|authenticated TCP connection| Robot[mBot2 robot.py]
  Cam[Unit CamS3-5MP] -->|own authenticated TCP connection, JPEG| Camera[LinkCamera]
  Camera --> API
  Camera --> Capture[FFmpeg process]
  Capture --> NVMe[(Recording directory)]
  API -. samples .-> MQTT[Mosquitto]
  API <-. questions and tools .-> Assistant[Hermes Agent or a local model]
  API -. bounded JPEG inference .-> Vision[OpenCV service]
```

The gateway holds fresh telemetry and one sanitized JPEG in memory. SQLite persists enrollment and capability declarations. The controller and camera have independent credentials and stream sequences. The logical group has no movement interface. Device media never enters MQTT, AI or automation. Its recording lifecycle is independent from the browser and depends on the API process.

## Boundaries

- `packages/protocol` owns wire types and validation. `packages/sdk` sends same-origin requests, heartbeats and versioned messages. It has no offline movement queue. `packages/shared` contains adapter contracts and differential mixing. `packages/ui` holds the reusable button primitive.
- `apps/api` owns sessions, control arbitration, event rules, recording lifecycle and optional inference. The browser only receives a lease when it owns the socket. A user with two tabs still gets one control lease. Ending a lease sends the robot a stop immediately.
- `PhysicalRobotAdapter` ticks every 25 ms and verifies drive expiry, lease, sequence, readiness, proximity and speed. The robot program runs its own watchdog, obstacle stop and button latch, independent of the server. `RobotSettings` holds what an administrator has set, such as the power mode, the stop distance and the lights, and the emergency latch; the settings apply when the robot connects.
- `LinkCamera` is the camera of the main screens. The camera dials the robot link's port, proves a key of its own and sends pictures on that connection only. The server keeps just the newest picture; browsers wait for the next one with a long request, so a slow viewer skips pictures and never falls behind. The server asks for one picture a second while nobody uses them, or as many as the analysis takes. Tests can pass a drawn `CameraAdapter` to `createServer`.
- Fastify publishes state every 200 ms while clients exist. Browser inputs refresh approximately every 64 ms. The client estimates the server clock offset from the least delayed of its last 30 telemetry frames. The motion window is capped at 230 ms, the server's watchdog at 300 ms, the lease heartbeat timeout at 1.2 seconds. The controller will expire a drive before the longer lease expires. A watchdog or obstacle stop, a refused move and a late message stop the wheels but keep the lease. The lease ends on release, emergency stop, 1.2 s without a message from its connection, a closed connection, a hidden tab, a stale lease in a drive, a profile or stop distance change, or when the robot becomes unavailable. A paired mBot2 counts as available while its link is open, which closes after 3 s without a report. There is no failover or distributed lease. Run one API instance.
- `packages/database` applies idempotent SQLite migrations, enables WAL and persists identities, token digests, profiles, rules, events and samples. Sampling every 5 seconds and hourly cleanup bound telemetry to roughly one day plus the sweep interval and audit to the latest 5,000 entries plus the interval. The UI fetches the newest 360 samples for history. The stop latch is a separate file beside the database.
- `services/recorder` runs FFmpeg as a child with a shared JPEG cache. Fragmented MP4 goes to a private staging name and becomes visible on successful finalization. A browser disconnect has no effect. Partial files are quarantined at startup. The library indexes filenames on disk. Only matching timestamp filenames can be played or deleted.
- `apps/api/src/tools.ts` is everything an assistant can do: read the state, look at the picture (only when allowed), lights, sound, screen, photos, recording, three power modes and short movements. Zod checks each call. There is no tool for the emergency latch, pairing, accounts, rules or files. The panel's chat (`assistant.ts`) gives the tools to a local model over Ollama's interface or the OpenAI-compatible one of LM Studio, llama.cpp and vLLM; Hermes Agent brings its own model and gets them over MCP (`mcp.ts`, Streamable HTTP, one key). Every action goes to the activity log.
- `Autopilot` runs the assistant's movements. They need a permission of 1, 5 or 15 minutes, which the driver opens with the control message `delegate` on the socket that holds the lease. One movement is at most 50 cm forward, 20 cm back or 180° and five seconds, at three tenths of the way between the least power and the limit, and ends by the wheel encoders and the gyro or, without them, by time. The driver's next drive or stop message ends the permission, and so do release, a lost connection, a hidden tab, a changed power mode, the emergency stop and switching the assistant off. The obstacle brake and both watchdogs work as for a driver. The server also strings such movements together without asking the model for each, until the time or the permission is up. `explore` drives forward while the ultrasonic sensor shows room and otherwise turns. `go_to` waits for a fresh result of the camera analysis after each movement, searches all around, turns to the largest object with that name and drives up to it, or keeps following it. `run_steps` carries out a list of at most 30 steps in up to two minutes. Every stop ends all of them; the first two also end without a distance reading or after several failed attempts. Nothing on the robot sees stairs or edges.
- A container cannot reach programs on the host's loopback address. On Linux the `bridge` service, in the host's network, passes requests from a socket file that only the server shares to these programs and opens no port. The server names the kind of program, not a port: the bridge reads Linux's socket tables, asks each program that listens on the loopback address from port 1024 on once for its front page and its list of models, and passes requests to recognised model servers only. Hermes keeps the ports 8642 to 8659. Docker Desktop offers `host.docker.internal` for the same.
- Camera analysis runs in a container of its own with three bundled YOLOX models, one in memory at a time, OpenCV on the CPU, bounded frame sizes, a single in-flight request and a lower CPU share than the server. Vision state expires after four seconds.
- The rules engine evaluates rising edges and recurring intervals, serializes edits with evaluations and persists rules and timers in one SQLite settings row. It reads legacy rule arrays and upgrades them on the next write. It records each attempt before invoking the allowed actions. Rules can stop the robot, change its power mode and turn its lights off. No rule can move the robot. See [timing and recovery](api.md#automation-timing).
