# Development status

## Release gate

The simulator remains the only drive target. The independent monitoring group has been exercised with synthetic clients. The CamS3 firmware is compile tested. Physical safety and production readiness remain open.

| Phase | Delivered | Next acceptance gate |
| --- | --- | --- |
| 1 · Foundation | pnpm/Turbo workspace, strict TS, React, Tailwind, shadcn-style UI, EN/TR, Fastify, cookie auth, roles, SQLite migration, audit and sampled telemetry, typed client, simulator | Extend authorization beyond three fixed roles, verify long-running private deployment |
| 2 · Pilot | Socket-bound control, keyboard, touch buttons, virtual stick, gamepad hold switch and settings, ramping, command expiry, watchdog, obstacle stop, emergency latch and acknowledgement statistics | Physical gamepad/browser matrix, clock skew, packet loss and longer stress testing |
| 3 · Controller | [Manufacturer review](hardware-compatibility.md), deliberate enrollment and revocation, per-device credentials, capability checks, read-only telemetry and a synthetic client | Verify CyberPi upload-mode APIs, transport, local watchdog, credential storage and bench behavior before physical I/O |
| 4 · Camera | [New U174-B build](../firmware/cams3/README.md), authenticated JPEG gateway, synthetic sender, independent camera recording, snapshots, fullscreen, quality, duration, quotas, retention, date/time and event filters, thumbnails, playback and download | Verify PY260 driver, revision, private TLS, sustained FPS, power and reconnect on hardware. Driver-specific controls, loop recording and repair remain open |
| 5 · Power | Three preset drive modes, an editable custom profile, standby and two camera modes, independent bench capture, battery warnings, estimates, 24-hour graph and profile history | Measure current and runtime, controller-specific power testing |
| 6 · AI | Optional local Ollama structured answers and confirmed non-motion actions. Optional local motion and YOLO-compatible worker, analysis rate and class controls, temporary tracks, overlays and 24-hour detection history | Test a real model, measure performance and accuracy on Pi, add on-demand scene descriptions and optional voice |
| 7 · Rules | Saved rules for local server time, thresholds, connection loss, recording start, motion, person and selected object classes. Conditions, delay, cooldown, multiple safe actions and event log | Add recurring intervals, durable pending jobs, more sensors. Autonomous driving, line following and navigation remain disabled |
| 8 · Release | CI definition, Compose manifests, security defaults, dependency inventory, tests and backup guide | Container and ARM64 Linux rollout, production security review, recovery drills, physical safety validation, release artifacts and sustained benchmarks |

## Verification on 22 December 2026

Local macOS ARM64, Node 24.24.0. ESLint, strict type checking, production build, pnpm audit and 32 Vitest cases passed. Coverage includes session and role boundaries, socket competition, expiry, watchdog, controller loss, emergency reset, pairing races and expiry, replay rejection, JPEG validation, credential persistence, stream loss, media isolation, timed clips, thumbnails, legacy files, retention, local MQTT, automation and an Ollama-compatible stub. Four Chrome/Playwright scenarios cover detection filters and object rules, power profiles, pilot and device workflows, synthetic senders, snapshots, recording through page reload and browser closure, filtering, EN/TR and responsive layouts. Two Python tests cover motion and synthetic detector output. A separate local OpenCV worker processed simulator frames without model weights, paused for Eco and resumed in Balanced. Three USB configuration tests use synthetic input. PlatformIO Core 6.2.0 compiled the u174b environment locally without uploading. Compose configuration was checked including the AI profile. Container startup remains unverified.

The built-in loopback benchmark sent 100 simulated drive commands at 14.87 Hz. All were acknowledged. Median 24.08 ms, p95 29.41 ms, p99 32.53 ms. This includes an artificial 24 ms acknowledgement delay with simulated jitter. The combined Node test client, simulator and API used about 230 MiB RSS and 3.2% of one CPU during this short run without a viewer, active recorder or inference. Results vary by host. These numbers cannot establish physical latency, sustainable FPS, network quality, Pi capacity or emergency braking distance.

## Known boundaries

- One simulated robot and one administrator-only [monitoring group](device-pairing.md). No physical motor transport or CyberPi upload client. The simulator watchdog offers no physical safety guarantee.
- The simulator camera test target is fixed. Its sensor values, battery life, heading, motor speeds, lighting and display are simulated. The speaker test plays locally. GPS, motor temperatures, battery current, external power telemetry and remote physical wake are absent.
- Capture is periodic authenticated JPEG retrieval. Camera simulator output is 1280 × 720 at a requested 1, 2, 4 or 8 FPS. Delivered FPS and bitrate are client observations. The recorder encodes at the start profile's rate. Under backpressure, dropped frames can shorten playback. No audio, SD fallback, WebRTC or PiP.
- Vision matches boxes of the same class with at least 25% intersection over union for up to 2.5 seconds since the last sighting. Rapid movement, occlusion and crossing paths can split or switch track IDs. These IDs cannot establish identity. Only simulation can feed the worker.
- MQTT publishes low-rate telemetry only. Ollama, OpenCV and the broker are optional. No models ship. The rules engine never commands movement. Server-time schedules use the API process time zone. Pending delays and cooldowns are in memory.
- Physical DualSense/Xbox input, a live Ollama server, a real detector, physical CamS3 operation, Wi-Fi, NVMe retention under load, ARM64 Linux and AMD64 containers all need validation.
