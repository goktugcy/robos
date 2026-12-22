# RobOS v1 API

Use the same origin as the browser. All paths below are relative to `/api/v1`. Sign in first to access [Swagger on the native server](http://127.0.0.1:4100/api/v1/docs/) and `/api/v1/docs/json`. The OpenAPI document lists registered HTTP routes. Shared TypeScript types and the Zod schemas define detailed payloads including WebSocket commands. Errors use an HTTP status plus an `error` code. The public `/health` route only answers process liveness.

| Method and path | Notes |
| --- | --- |
| GET /auth/status | Initial setup flag, key requirement, signed-in identity |
| POST /auth/register or /auth/login | JSON name and password. Register only while empty, with key when required. Sets a 12-hour HttpOnly session cookie |
| POST /auth/logout | Invalidates cookie and sockets |
| GET or POST /auth/users | Admin list and create. New accounts supply role, name, password |
| GET /robots, /devices, /sensors, /events | Snapshot, capabilities, sampled history and recent events |
| GET /control | WebSocket upgrade, exact Origin and session required |
| POST /control/emergency, /control/reset | Pilot or admin stop, admin reset. No automatic motion after reset |
| PATCH /settings | Admin partial simulator profile or fault flags. See deviceChange in packages/protocol. Power, lighting, display and volume use this route |
| GET /camera/frame | JPEG, no cache. Used for snapshots and the test feed |
| GET or POST /recordings | Library or admin recording toggle with a boolean start field |
| GET or DELETE /recordings/{id} | Authorized byte-range MP4 or admin deletion |
| GET or POST /automations | Read or replace up to 50 rules as admin. Each has UUID, trigger, integer value, optional mode, actions, cooldown and delay in seconds, and enabled flag. Time value is minutes from midnight |
| GET or POST /ai | Status, toggle via enabled, or send question and language to configured Ollama |
| POST /ai/confirm, /ai/vision | Confirm a JSON action string or toggle camera analysis via enabled |
| GET /diagnostics | Node CPU, RSS, uptime, storage, quota and free space |

## Recording profiles and paired devices

POST /recordings accepts `{"start":true,"profile":{"seconds":60,"quality":"standard"}}`. The profile is optional. Use an integer from 0 to 86400 seconds. Zero means until stopped or interrupted. Quality choices compact, standard and high use H.264 CRF 28, 22 and 18. The server owns the timer. Stop with `{"start":false}`. An automation may carry the same profile in `recording` for its record action. Automated capture is limited to simulation.

New clip entries include `info` with trigger, quality, interruption status, thumbnail availability and durationMs calculated from frames submitted at the selected encoding rate. Existing files can lack these fields. GET /recordings/{id}/thumbnail reads the authenticated JPEG preview. Filtering uses browser-local start date and time. A time range crossing midnight matches either side of midnight. Scheduled actions use server time.

See [device pairing and ingress](device-pairing.md) for the separate administrator-only archive, device registration and stream protocol. GET /devices alone retains the simulator inventory.

## WebSocket

Version 1 envelopes use protocolVersion, messageId (UUID), robotId (`mbot2-01`), deviceId (`cyberpi`), timestamp (Unix ms), sequence (positive, strictly increasing per connection), messageType and payload. Drive also requires commandExpiration in Unix ms. The server sends telemetry and ack/error frames. Responses reference the originating messageId in payload.request. Reasons are stable codes.

Acquire, stop, release, emergency and heartbeat have empty object payloads. Send lowercase names. Only a telemetry frame on the owning connection contains payload.lease. Drive uses normalized left and right numbers in [-1,1] and this lease UUID. Mint a new message and deadline for each update. Reconnecting creates a new connection without a lease. Never resubmit a buffered action. See [control timing](architecture.md).

## MQTT

The only publisher topic is `robos/v1/mbot2-01/telemetry`. A JSON object contains time, battery, distance, signal, speed, light and latency with unavailable fields nullable. Units are Unix ms, %, cm, dBm, m/s, % and ms. QoS 0, no retain, no command topic. The bundled ACL grants only this write. No stream, credentials or lease is published. The server continues without the broker.

## Simulator power

`PATCH /settings` accepts an optional mode of `custom` and a complete `custom` object. Administrators can send the two together to save and activate a profile. The profile persists in the existing SQLite settings row. Example payload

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

The [profile schema](../packages/protocol/power.ts) bounds speed to 10–60 cm/s, FPS to 2, 4 or 8, JPEG quality to 50–95, sensor interval to 100, 250, 500 or 1000 ms and brightness to 0–100%. Vision permission still requires the configured worker and its separate enable switch. GET /robots and WebSocket state include the saved custom profile and the effective `power` settings. Changing the active profile releases the drive lease. Preferences for display, sound and lights survive temporary suppression.

GET /power/history returns the final battery reading per minute for the last 24 hours and the 50 latest retained profile events. A missing or stale controller gives a null history reading. The browser combines recent live data with those readings and leaves gaps for missing periods. All figures refer to the simulator. Estimated minutes use current battery divided by the simulated discharge rate, which varies with wheel velocity, camera settings, display, lighting and sensor cadence. No physical power bank, charging state or battery voltage is inferred.
