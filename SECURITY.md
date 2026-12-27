# Security policy

This development preview is intended for trusted operators on an isolated host or private network. No independent penetration test or physical safety assessment has been performed. Do not expose the development server, broker, device endpoints or camera on the public internet. Use private HTTPS.

| Permission | Viewer | Pilot | Administrator |
| --- | --- | --- | --- |
| View telemetry, diagnostics, live camera, clips and detection history | Yes | Yes | Yes |
| Delete recorded telemetry | No | No | Yes |
| Drive the paired mBot2 and emergency stop | No | Yes | Yes |
| Reset, modify devices, manage recordings, AI, rules and users | No | No | Yes |
| Pair devices, view bench data, snapshots, clips and thumbnails | No | No | Yes |
| Talk to the assistant and choose it | No | No | Yes |
| Let the assistant drive for 1, 5 or 15 minutes | No | While driving | While driving |

A viewer can download camera recordings. Finer-grained camera and archive permissions are outstanding. First registration is local-only by default. Non-loopback binds also require a server-side setup key. Never reuse passwords. User registration beyond the first account requires an administrator. Session tokens are random, stored as digests and sent via HttpOnly SameSite=Strict cookies. The Secure flag depends on the configured HTTPS origin. Sessions expire after 12 hours. Browser state changes and WebSocket upgrades check Origin. Input limits and rate limits apply. Password hashing uses per-user random salts and scrypt with N=131072, r=8, p=1. See the [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) and [WebSocket security](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html) guidance.

## Detection privacy

Only the main camera's frames go to the configured private worker, never those of the bench group. That worker keeps a reduced grayscale frame in memory for motion detection. Detection history stores timestamps, event types, temporary IDs, object labels and scores. All signed-in users can read the last 24 hours, capped at 500 events. Expired rows are pruned on startup and hourly. Only administrators can change the settings or clear history. The audit log, saved recordings and backups have separate retention. Keep the worker secret and model files private.

## Assistants

The wide model of the camera analysis is the only file the server fetches for it, once an administrator accepts its terms. It comes over HTTPS from Hugging Face, which sees the server's address, and is kept only if its SHA-256 is the one in the source code. The server hands it to the analysis service, which itself downloads nothing. No picture leaves the server.

The home map shows the layout of the rooms to every account, viewers included. It stays on the server, with descriptions of picture corners but no pictures; an administrator can erase it. An assistant can read its place names and distances, and a cloud model then receives them.

An assistant can read the state, change lights, sound, screen and power mode, take photos, record, and drive while a driver has opened the permission: in short steps, or without stopping, at up to half of the speed range, when it explores or follows something. It cannot clear the emergency stop or touch pairing, accounts, rules or files. A model can misunderstand you or be misled by text in a picture or a message, so stay beside the robot while it may drive. Pictures reach a model only after an administrator allows it; questions, sensor values and object names always do, and a cloud model sends them to its provider. Anyone who can write to your Hermes Agent can use the robot's tools through it: keep its channels private.

Hermes and the server hold a key of each other's. The server keeps Hermes's encrypted and only the digest of its own. /mcp takes that key and nothing else, refuses requests from web pages and opens no other route. The bridge container shares the host's network, holds no rights and passes requests only to Hermes's ports and to programs that answer as a model server. To find those it asks each program on the host's loopback address, from port 1024 on, once for its front page and `/v1/models`. A server of the kind OpenAI API may itself pass messages on to a cloud.

## Device credentials and media

Only the [four device ingestion routes](docs/device-pairing.md) use bearer authentication. They reject browser cookies and Origin headers. Invitations are model-bound random 256-bit values. Single-use exchange within five minutes yields an independent random credential. The server retains SHA-256 digests. Keys remain valid across restarts until revoked. Model and capability claims are self-reported. The server rejects undeclared measurements, stale timestamps and repeated sequence numbers. Unpair and enroll again to rotate credentials. A backup predating revocation can restore old access. Revoke restored entries before enabling network access.

Use private HTTPS with a restricted reverse proxy. The origin setting does not configure TLS or secure an exposed upstream. Limit request sizes and rates and prevent logging of credentials, invitations and frame bodies. The robot's camera sends its pictures to the server over an authenticated but unencrypted connection on the robot link's port, so keep that port on a trusted network. Keep physical control of the camera and USB port. Device NVS contains the Wi-Fi and device secrets without a configured hardware encryption layer. Treat the pairing clipboard, USB data, recordings, metadata, previews, screenshots and debugging traces as private. Disable or revoke a device before retiring it. See the [OWASP REST guidance](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html).

CyberPi backups contain the Wi-Fi password that was stored on the board. The server encrypts them with AES-256-GCM and serves them to administrators only; a downloaded file is not encrypted. Protect the data directory and volume backups. Telemetry is kept for 90 days with the names of the drivers, and every account can read it. Treat model responses, ONNX files, recordings and telemetry as sensitive. Run trusted models only. Use authenticated service endpoints on isolated networks. There is no user recovery workflow. In a suspected compromise, isolate the host, preserve evidence, stop the service, invalidate sessions and rotate affected credentials before recovery.

Report security problems privately to the repository owner or via private security advisories when available. Include the revision and a minimal reproduction with the test robot. Do not include tokens, personal data, camera frames or real motor tests in public reports.
