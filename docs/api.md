# RobOS v1 API

Use the same origin as the browser. All paths below are relative to `/api/v1`. Sign in first to access [Swagger on the native server](http://127.0.0.1:4100/api/v1/docs/) and `/api/v1/docs/json`. The OpenAPI document lists registered HTTP routes. Shared TypeScript types and the Zod schemas define detailed payloads including WebSocket commands. Errors use an HTTP status plus an `error` code. The public `/health` route only answers process liveness.

| Method and path | Notes |
| --- | --- |
| GET /auth/status | Initial setup flag, key requirement, signed-in identity |
| POST /auth/register or /auth/login | JSON name and password. Register only while empty, with key when required. Sets a 12-hour HttpOnly session cookie |
| POST /auth/logout | Invalidates cookie and sockets |
| GET or POST /auth/users | Admin list and create. New accounts supply role, name, password |
| GET /robots, /devices, /sensors, /events | Snapshot, capabilities, sampled history and recent events |
| GET /telemetry, /telemetry/{id} | [Activities](#telemetry-history) of the last 90 days, and one with its samples |
| DELETE /telemetry, /telemetry/{id} | All recorded telemetry, or one activity with its samples. Administrator |
| GET /control | WebSocket upgrade, exact Origin and session required |
| GET /voice | WebSocket upgrade, exact Origin, pilot or admin. Two-way sound with the robot. Send `{"listen":bool,"talk":bool}`; each change returns `ready`, `muted`, `listen`, `talk` and `talker`. Binary messages in both directions are 320 bytes: 20 ms of 8-bit mu-law, 16 kHz, mono. One person talks at a time. Nothing is stored |
| POST /control/emergency, /control/reset | Pilot or admin stop, admin reset. No automatic motion after reset |
| PATCH /settings | Admin partial robot settings. See deviceChange in packages/protocol. Power, lighting, display and volume use this route |
| GET /camera/frame | JPEG of the main camera, no cache. 503 without one. With `?after=<number>` the answer waits up to 1.5 s for a picture other than that one and carries its number in the header `x-robos-frame`; start with 0. At most 3000 requests a minute |
| PUT /camera/settings | Admin. `size`, `fhd` (1920 × 1080), `hd` (1280 × 720) or `vga` (640 × 480), `flip`, a half turn of the picture, and `light`, `day`, `room`, `dim` or `dark`, for a longer exposure at a lower rate. 409 recordingNow when the size would change during a recording |
| PUT /camera/card | Admin. Recording to the camera's SD card: `record`, `full` (`delete` the oldest or `stop`) and `fps` (1, 2, 5 or 10). An offline camera gets it when it returns |
| POST /camera/card/format | Admin. Formats the card, only while the camera reports it as unreadable. 409 cardNotUnreadable otherwise |
| POST /camera/invitations | Admin. As POST /robot/invitations, for the camera. 409 slotBusy while one is paired |
| DELETE /camera | Admin. Unpairs the camera or cancels its invitation, and closes its connection |
| GET /camera/firmware/:part | Admin. The built camera firmware, with the same parts as the robot's |
| GET or POST /recordings | Library or admin recording toggle with a boolean start field |
| PUT /recordings/continuous | Admin. `record` and `full` (`delete` the oldest continuous recording or `stop`). Files of ten minutes with the trigger `continuous`. Stopping a running one with `{"start":false}` also switches it off |
| GET or DELETE /recordings/{id} | Authorized byte-range MP4 or admin deletion |
| GET or POST /automations | Read rules or replace up to 50 as admin. Each has a unique UUID, trigger, integer value, optional mode, actions, cooldown and delay in seconds, and enabled flag. Time value is minutes from midnight. Only the object trigger requires and accepts a label |
| GET /automations/status | Read last attempt, pending action time and next interval for enabled rules by UUID |
| GET /ai | Camera analysis: worker, switch and settings |
| GET or PUT /ai/assistant | Admin. The assistants found on the server's computer with their models, whether each can use tools (`tools`, null when unknown) or runs elsewhere (`cloud`), whether Hermes is connected, and the choice: `enabled`, `kind` (`hermes`, `ollama`, `lmstudio`, `llamacpp`, `vllm`, `openai` for others with its interface), `model` and `pictures`. PUT replaces the choice |
| POST /ai/assistant/search | Admin. Looks for them again now |
| GET, POST or DELETE /ai/chat | Admin. The conversation, kept in memory only: `busy` and `entries` with the role `user`, `assistant`, `step` or `error`. POST takes `question` and `language` and answers 202; 409 aiOff or aiBusy |
| POST /ai/chat/stop | Admin. Ends the answer and a movement under way, with Hermes the driving permission too |
| POST or DELETE /ai/hermes | Admin. A one-time code for ten minutes, or disconnects Hermes |
| GET /ai/hermes/connect.sh, POST /ai/hermes/connect | For [connect-hermes.sh](../scripts/connect-hermes.sh), without a session. The POST needs the code as bearer token, takes the `key` and `port` of Hermes's interface and returns the `key` for /mcp |
| POST /mcp | The robot's tools over the Model Context Protocol, Streamable HTTP without sessions. Needs Hermes's key as bearer token and no Origin header. Calls are refused while the assistant is switched off |
| GET or POST /photos | Newest first, at most 500. Pilot or admin take one; 503 camOffline |
| GET or DELETE /photos/{id} | The JPEG, or admin deletion |
| POST /ai/vision | Update camera analysis settings or enable status as admin with a configured worker |
| GET or DELETE /map | The home map: `spots`, `recognised`, `lost`, `pose`, `area` with one character a square (`#` obstacle, space free, `.` unknown), `places` and `things`, in centimetres. DELETE erases it, admin only |
| POST /map/record, /map/roam | Pilot or admin. `on` starts or ends mapping, 409 mapFull. `roam` lets the robot drive around inside the driving permission, 409 mapNoDrive without one |
| POST /map/places, PUT or DELETE /map/places/{id} | Pilot or admin. `name` for the place where the robot is, 409 mapLost while that is unknown; renames or removes one |
| POST or DELETE /ai/vision/wide | Admin. Download the wide model with `{"accept": true}`, which accepts its [terms](../NOTICE.md#the-wide-model), or delete it. DELETE is 409 during the download |
| GET or DELETE /ai/vision/history | Read detection events or clear all as admin |
| GET /diagnostics | Node CPU, RSS, uptime, storage, quota and free space |
| GET /robot/link | Admin. Whether the robot link listens, its port, the suggested LAN addresses, the name of the saved Wi-Fi `network` and `robotId` once paired, so the panel can build an updated program without pairing again. `firmware` names the CyberPi firmware this server can install, or null, and `join` is a robot asking to be paired over Wi-Fi: its `code`, `firmware` and whether button B was pressed (`confirmed`), or null |
| GET, PUT or DELETE /robot/network | Admin. The robot's Wi-Fi `ssid` and `password`, encrypted in the database. GET returns both for the program builder and is never cached, 404 noNetwork without one. At most 32 bytes and 63 characters |
| POST /robot/invitations | Admin. Replaces an unused invitation and returns `id`, single-use `token`, `expires`, `port` and `addresses` for the robot program. 409 slotBusy while a robot is paired |
| POST /robot/join | Admin. Approves the waiting robot with the six-digit `code` shown on its screen. The robot is paired once button B was pressed too |
| GET /robot/firmware/:part | Admin. The built CyberPi firmware as bytes: `bootloader`, `partitions` or `firmware`. 404 noFirmware when the server has none |
| GET or POST /robot/backups | Admin. Lists the CyberPi backups, or stores one: the whole 8 MB flash as `application/octet-stream`, with the board's address in the optional query `mac`. Kept encrypted, at most five. 400 badBackup, 409 backupsFull |
| GET or DELETE /robot/backups/:id | Admin. Downloads or deletes a backup. It contains the Wi-Fi password that was stored on the board |
| DELETE /robot | Admin. Unpairs or cancels, closes the link and stops driving |

## Automation timing

POST /automations replaces the complete list. GET /automations returns that list without the internal timers. Here is a one-rule example.

```json
[
  {
    "id": "a60cd786-dd7b-4e43-8a04-4705521a5446",
    "enabled": true,
    "trigger": "interval",
    "value": 300,
    "delay": 10,
    "cooldown": 60,
    "actions": ["notify"]
  }
]
```

- `interval` uses 5–86400 seconds from creation or re-enablement. The first tick comes after one full interval. The interval keeps its original schedule even when an action is delayed. A missed interval, an occupied pending slot, a cooldown or a mode mismatch can skip a turn.
- `time` uses the API server's local minute of day from 0 to 1439. `light` and `battery` use percentages. `distance` uses centimeters. Sensor rules require a fresh online measurement at or below the threshold. Other triggers use zero for value.
- Except for intervals, a false-to-true transition starts a delay of 0–3600 seconds. The optional power mode must match at the trigger and again when dispatching. A pending group retains the original event even if the sensor later changes. Cooldown is 5–86400 seconds from the last dispatch attempt. Rule evaluation runs once per second and after fresh vision results.
- GET /automations/status returns a map from enabled rule UUID to `{last, due, next}`. Times are Unix milliseconds. Zero means absent. The editor shows these timestamps in browser-local time. Audit events identify the rule using the first eight characters of its UUID.
- The server persists each rule and its timers together. Editing, disabling or removing a rule cancels its pending group. Unchanged rules keep their timers. Future pending actions survive restart. Already expired delays and past intervals are skipped. The server records the attempt before dispatch, so an abrupt shutdown can lose a dispatch. Action groups have no transactional rollback.

## Camera analysis

GET /ai returns `vision` for worker configuration, `worker` with the running worker's `model` name and `labels` (null while it does not answer; `model` is null for motion only), `analyze` for the saved switch `settings` for the current filter and `wide` with the `state` of the wide model, `none`, `loading`, `ready` or `failed`, and the `percent` while it loads. POST /ai/vision accepts either or both fields in this example. Supply all three settings when changing the filter.

```json
{
  "enabled": true,
  "settings": { "model": "balanced", "fps": 2, "confidence": 0.8, "classes": ["person", "cup"] }
}
```

The [schema](../packages/protocol/vision.ts) allows the models `fast`, `balanced`, `accurate` and `wide` (409 wideMissing before its download), 0.5, 1, 2, 4 or 8 FPS and confidence from 0.1 to 1. The worker's `models` lists those it can use; a detector of your own replaces them. Use up to 32 case-insensitive labels, each 1–60 characters without commas or control characters. Defaults are balanced, 4 FPS, 0.45 and an empty list for all classes. Select `trigger: "object"`, `label: "cup"` and `value: 0` in an automation to respond when the filtered class first appears. Motion detection is independent of the class filter.

GET /robots and WebSocket updates contain a nullable `hardware` object for the real sensor source: the paired mBot2 (`source: "mbot2"`), otherwise a real CyberPi attached to the bench controller slot (`source: "cyberpi"`). It holds `online`, `lastSeen`, `capabilities` and the current `readings`, which are empty once stale. Clients choose values through `sensorView` in the [protocol package](../packages/protocol/sensors.ts). GET /sensors rows from a real source carry its `source` marker, null speed and signal, and for the mBot2 the link round trip as latency. GET /power/history battery points carry the same marker.

GET /robots and WebSocket updates contain a nullable `vision` result with capture time, worker processing milliseconds, motion flag, model availability and objects. Each box has a label, score, temporary trackId and normalized x, y, w and h measured from the top left. Results expire after four seconds. GET /ai/vision/history returns up to 500 events from the past 24 hours, newest first. Each has id, time in Unix milliseconds, kind (`object` or `motion`), label and score. Motion starts have null label and score. New object events use the trackId as id. Deletion leaves active tracks and the separate audit log intact.

## Recording profiles and paired devices

POST /recordings accepts `{"start":true,"profile":{"seconds":60,"quality":"standard"}}`. The profile is optional. Use an integer from 0 to 86400 seconds. Zero means until stopped or interrupted. Quality choices compact, standard and high use H.264 CRF 28, 22 and 18. The server owns the timer. Stop with `{"start":false}`. An automation may carry the same profile in `recording` for its record action. Automated capture uses the main camera only.

New clip entries include `info` with trigger, quality, interruption status, thumbnail availability and durationMs calculated from frames submitted at the selected encoding rate. Existing files can lack these fields. GET /recordings/{id}/thumbnail reads the authenticated JPEG preview. Filtering uses browser-local start date and time. A time range crossing midnight matches either side of midnight. Scheduled actions use server time.

See [device pairing and ingress](device-pairing.md) for the separate administrator-only archive, device registration and stream protocol. GET /devices alone lists the main robot and its camera.

## WebSocket

Version 1 envelopes use protocolVersion, messageId (UUID), robotId (`mbot2-01`), deviceId (`cyberpi`), timestamp (Unix ms), sequence (positive, strictly increasing per connection), messageType and payload. Drive also requires commandExpiration in Unix ms. The server sends telemetry and ack/error frames. Responses reference the originating messageId in payload.request. Reasons are stable codes. A refused drive answers `lease` (the lease is from an earlier session and control ends), `notReady`, `blocked` (forward toward an obstacle closer than the stop distance) or `refused`; only `lease` ends control. A late or repeated command answers `expired` and stops the wheels.

Telemetry carries `ready` (the robot accepts a lease), `camera` (the main camera sends pictures), `cam` (paired, pending, connected, online, firmware, address, `signal` in dBm, picture `width` and `height`, measured `fps`, the chosen `size`, `flip` and `light`, `cardPlan`, and `card` with its state, sizes in MB and number of files) and `robot` (paired, pending, online, firmware, safety state, round trip, last report, `info`, the robot's latest loop timing note, and `drop`, the time and reason of the last disconnect). `left` and `right` are motor power fractions, `latency` is the link round trip, and `speed` in m/s comes from the wheel encoders from robot program version 28, null before. `volts` is the battery's voltage and `charge` is `idle`, `charging`, `full` or `error`, both from robot program version 29 and null before. Without a connected robot the readings are null. The robot link wire format is described in [remote driving](robot-link.md).

Acquire, stop, release, emergency and heartbeat have empty object payloads. `delegate` takes `minutes`, 1, 5 or 15, from the connection that holds the lease, and lets the assistant drive for that long; `drive` and `stop` from it end that. The state carries `assistant`, whether one is switched on, and `autopilot`, null or `until`, `moving` and `task` (`explore`, `approach` or null). Send lowercase names. Only a telemetry frame on the owning connection contains payload.lease. Drive uses normalized left and right numbers in [-1,1] and this lease UUID. Mint a new message and deadline for each update. Reconnecting creates a new connection without a lease. Never resubmit a buffered action. See [control timing](architecture.md).

## MQTT

The only publisher topic is `robos/v1/mbot2-01/telemetry`. A JSON object contains time, battery, distance, speed, light and latency with unavailable fields nullable. Units are Unix ms, %, cm, m/s, % and ms. QoS 0, no retain, no command topic. The bundled ACL grants only this write. No stream, credentials or lease is published. The server continues without the broker.

## Power settings

`PATCH /settings` accepts an optional mode of `custom` and a complete `custom` object. Administrators can send the two together to save and activate a profile. The profile persists in the existing SQLite settings row. `jpegQuality` stays in the profile but does nothing: the camera's sensor has one fixed compression. Example payload

```json
{
  "mode": "custom",
  "custom": {
    "maxSpeedCm": 30,
    "fps": 4,
    "jpegQuality": 80,
    "sampleMs": 500,
    "brightness": 50,
    "lighting": false,
    "sound": true,
    "vision": false
  }
}
```

The [profile schema](../packages/protocol/power.ts) bounds speed to 10–60 cm/s, FPS to 2, 4, 8, 15 or 30, JPEG quality to 50–95, sensor interval to 100, 250, 500 or 1000 ms and brightness to 0–100%. Vision permission still requires the configured worker and its separate enable switch. GET /robots and WebSocket state include the saved custom profile and the effective `power` settings. Changing the active profile releases the drive lease. Preferences for display, sound and lights survive temporary suppression.

While the mode is `standby`, the effective `power` has `rest: true`: the camera counts as offline, a running recording ends and POST /recordings answers 409. See [standby](robot-link.md#standby).

### Telemetry history

GET /telemetry returns `{ activities, more }`, the newest 50 first. `?before=` takes the `start` of the last one for the next page, `?kind=` one of `drive`, `ai`, `charge`, `standby` and `idle`. An activity has `id`, `kind`, `start`, `end`, `who` (the driver), `battery` (first and last percent), `meters`, `top` (m/s), `nearest` (cm) and `impacts`; what the robot did not report is null. `meters` adds up the wheels' speed and is approximate. GET /telemetry/{id} returns `{ activity, samples }` with at most about 600 samples, spread evenly.

Samples are taken every second while somebody or the assistant drives, otherwise every five seconds. After a day, those outside every activity are deleted, and of charging, standby and idle time one a minute stays. Drives and assistant permissions count from two seconds on, the others from a minute. A connection lost for less than 20 seconds does not divide an activity. Deleting everything also empties the battery graph of the last 24 hours.

GET /power/history returns the final battery reading per minute for the last 24 hours and the 50 latest retained profile events. A missing or stale controller gives a null history reading. The browser combines recent live data with those readings and leaves gaps for missing periods. For the mBot2 the percentage is worked out from the battery's voltage, see [battery and charging](robot-link.md#battery-and-charging). Rows from before 24 December 2026 hold CyberOS's own percentage, which reads too high. A bench CyberPi still reports that one. No runtime is estimated.
