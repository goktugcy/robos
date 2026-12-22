# Architecture

Any always-on machine on the robot's network is the central server. The proposed physical layout has a separate CyberPi and a separate U174-B on a private network. Video never passes through the motion controller. The default robot combines two simulated devices. An administrator can switch the drive target to the paired mBot2, which connects over the [robot link](robot-link.md). A second read-only group accepts [independent device connections](device-pairing.md) through the API.

```mermaid
flowchart LR
  UI[React browser] <-->|authenticated control and state WS| API[Fastify authority]
  UI <-->|REST and authenticated JPEG / MP4| API
  API --> DB[(SQLite)]
  Device[Controller or test sender] -->|telemetry| Bench[Read-only device gateway]
  Cam[CamS3 or test sender] -->|JPEG and RSSI| Bench
  Bench --> API
  Bench --> Capture2[Separate FFmpeg process]
  Capture2 --> Private[(Admin archive)]
  API --> Switch[DriveSwitch]
  Switch --> Controller[SimulatedRobotAdapter]
  Switch --> Physical[PhysicalRobotAdapter]
  Physical <-->|authenticated TCP connection| Robot[mBot2 robot.py]
  API --> Camera[SimulatedCameraAdapter]
  Camera --> Capture[FFmpeg process]
  Capture --> NVMe[(Recording directory)]
  API -. samples .-> MQTT[Mosquitto]
  API -. optional questions .-> Ollama
  API -. bounded JPEG inference .-> Vision[OpenCV service]
```

The gateway holds fresh telemetry and one sanitized JPEG in memory. SQLite persists enrollment and capability declarations. The controller and camera have independent credentials and stream sequences. The logical group has no movement interface. Device media never enters simulator MQTT, AI or automation. Its recording lifecycle is independent from the browser and the simulator, and depends on the API process.

## Boundaries

- `packages/protocol` owns wire types and validation. `packages/sdk` sends same-origin requests, heartbeats and versioned messages. It has no offline movement queue. `packages/shared` contains adapter contracts and differential mixing. `packages/ui` holds the reusable button primitive.
- `apps/api` owns sessions, control arbitration, event rules, recording lifecycle and optional inference. The browser only receives a lease when it owns the socket. A user with two tabs still gets one control lease. Ending a lease clears target and actual simulated wheel velocity immediately.
- The adapter ticks every 25 ms with elapsed time bounds and verifies drive expiry, lease, sequence, readiness, proximity and speed. It simulates a rectangular test arena, a center line and battery consumption. Linear limit 0.6 m/s, Eco 0.25 m/s, acceleration 1.6 m/s². These are test parameters. The local tick provides a second check within the same process. A real device needs its own independent safety loop.
- Fastify publishes state every 200 ms while clients exist. Browser inputs refresh approximately every 64 ms. The client estimates the server clock offset from the least delayed of its last 30 telemetry frames. The motion window is capped at 230 ms, the simulated watchdog at 300 ms, the lease heartbeat timeout at 1.2 seconds. The controller will expire a drive before the longer lease expires. A watchdog or obstacle stop, a refused move and a late message stop the wheels but keep the lease. The lease ends on release, emergency stop, 1.2 s without a message from its connection, a closed connection, a hidden tab, a stale lease in a drive, a profile or target change, or when the robot becomes unavailable. A paired mBot2 counts as available while its link is open, which closes after 3 s without a report. There is no failover or distributed lease. Run one API instance.
- `packages/database` applies idempotent SQLite migrations, enables WAL and persists identities, token digests, profiles, rules, events and samples. Sampling every 5 seconds and hourly cleanup bound telemetry to roughly one day plus the sweep interval and audit to the latest 5,000 entries plus the interval. The UI fetches the newest 360 samples for history. The stop latch is a separate file beside the database.
- `services/recorder` runs FFmpeg as a child with a shared JPEG cache. Fragmented MP4 goes to a private staging name and becomes visible on successful finalization. A browser disconnect has no effect. Partial files are quarantined at startup. The library indexes filenames on disk. Only matching timestamp filenames can be played or deleted.
- Ollama runs on demand. Schema validation restricts suggestions to a small action enum. Responses are displayed as text. Confirmation requires administrator access. Separate OpenCV inference uses bounded frame sizes and a single in-flight request. Vision state expires after four seconds.
- The simulator rules engine evaluates rising edges and recurring intervals, serializes edits with evaluations and persists rules and timers in one SQLite settings row. It reads legacy rule arrays and upgrades them on the next write. It records each attempt before invoking the allowed actions. Timers never control physical devices. No autonomous movement command exists. See [timing and recovery](api.md#automation-timing).
