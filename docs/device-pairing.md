# Device pairing and monitoring

RobOS starts with the simulator. An administrator can also pair one controller and one camera under **Hardware → Manage devices** at `/devices`. This private group is called `bench-01`. Both devices can connect independently. They can send camera frames and declared readings. No command channel, AI tool, rule or simulator setting can actuate either device. The Pilot, Camera and Recordings pages continue to use `mbot2-01`, the simulator.

A paired **CyberPi** becomes the sensor source of the main screens. The overview battery and distance cards, the header battery, the Sensors page, the Power battery view, battery warnings and battery, distance, light and connection-loss rules use its readings. They are tagged *CyberPi*. History rows record their source, and the charts show one source at a time. When the bridge stops, these views show the CyberPi offline with empty values. They do not fall back to simulated readings. Unpairing it, or restarting the server before the bridge reconnects, returns them to the simulator. Every signed-in role can see these readings. Pairing, the device page and bench recordings stay administrator-only. Driving, obstacle stop, the runtime estimate, lights, display and audio stay on the simulator.

![Browser test with two paired synthetic clients and recording enabled](devices.png)

## Run a local exercise

1. Start the built app with `pnpm build && pnpm start` or use the running local server. Sign in as administrator and open **Devices**.
2. In the camera slot keep **Test camera** selected and choose **Create pairing code**. Copy the code privately. It expires after five minutes and is unavailable after leaving the page. Cancel an unused invitation before replacing it.
3. In a terminal at the repository root run the command shown beside the invitation. For the default native server use `pnpm device:demo testCamera http://127.0.0.1:4100`. Enter the code at the hidden prompt. Never pass it as an argument. Wait for the simulation label and live image.
4. Optionally repeat for **Test controller** in another terminal with `pnpm device:demo testController http://127.0.0.1:4100`. The readings and fixed workshop scene are synthetic. The test clients retain their long-lived keys only in memory.
5. Capture a snapshot or start a recording. Reload the browser. The recording continues on the server. Unpair the controller and confirm the camera still works. Unpair the camera to end recording and revoke its key. Existing clips remain available below the slots. Delete them explicitly if needed.
6. If a test process was stopped, revoke its entry before generating a fresh invitation. Restarting the server clears streams and live samples. Enrolled clients with a valid key can reconnect. Recording always requires a new start.

**Türkçe** — Yönetici hesabıyla **Donanım → Cihazları yönet** sayfasını açın. **Test kamerası** için **Eşleştirme kodu oluştur** seçeneğini kullanın. Ekrandaki komutu proje klasöründe çalıştırın ve beş dakika içinde gizli isteme kodu yapıştırın. Test kontrolcüsü için aynı işlemi ayrı bir terminalde yapabilirsiniz. Kamera kaydı, kontrolcü ayrıldığında da devam eder. Kamerada **Eşleştirmeyi kaldır** seçeneği erişimi iptal eder ve açık kaydı kapatır. Kayıtları aynı sayfada bulabilirsiniz. Sürüş ekranı simülatörü yönetir. Eşleşen bir CyberPi; genel bakış, Sensörler, pil görünümleri ve sensör kuralları için ölçüm kaynağı olur ve *CyberPi* etiketiyle gösterilir. Köprü durursa bu ekranlar CyberPi'yi çevrimdışı ve boş gösterir, simülatöre dönmez.

## Connecting equipment

The [CamS3 project](../firmware/cams3/README.md) is a compile-tested candidate for one hardware revision. The [CyberPi integration](../firmware/cyberpi/README.md) includes an mBlock Upload program and a host-side USB reader. Check USB output before issuing a code. The helper authenticates to the gateway and keeps credentials off the board. Hardware model names are self-reported at enrollment, bound to the invitation and marked untested. They provide no hardware attestation.

Use an isolated network with a trusted private HTTPS gateway reachable from the device and an accurate local clock. Set `ROBOS_ORIGIN` to the exact HTTPS origin. Terminate TLS at a trusted proxy and restrict the plaintext upstream to that proxy. A configured origin cannot itself enforce encryption on the wire. A camera on Wi-Fi needs its own route to the gateway and its time server. Membership of the operator laptop in a private network does not confer device access. Do not publish this gateway to the internet.

For local tests use the native loopback server. Requests reaching the API from a container bridge or another non-loopback address require an HTTPS origin. Keep codes, device keys and images out of URLs, shell history, logs and traces. If a response is lost after successful enrollment, unpair from the admin page and issue a new invitation.

## Wire protocol

All paths are relative to `/api/v1`. The [shared schemas](../packages/protocol/devices.ts) and [test sender](../scripts/device-demo.ts) are executable references.

| Administrator session | Purpose |
| --- | --- |
| GET /devices/registry | Group, device IDs, current state, readings, advertised capabilities, expiration, server clock and recording state |
| POST /devices/invitations | JSON model, one of `testController`, `testCamera`, `cyberpi` or `cams3`. Returns id, token and expiration once. A busy slot returns 409 |
| DELETE /devices/registry/{id} | Cancel or revoke. A camera revocation closes its active recording |
| GET /devices/registry/{id}/frame | Sanitized fresh JPEG or 503 |
| GET /devices/storage | Used, free and limit bytes for this archive |
| GET or POST /devices/recordings | List, start with `{"start":true,"id":"<camera UUID>"}` and optional profile, or stop with `{"start":false}` |
| GET or DELETE /devices/recordings/{id} | Play, download or delete finalized MP4 and associated files |
| GET /devices/recordings/{id}/thumbnail | JPEG preview when available |

Browser writes require a same-origin administrator session. The following four endpoints accept POST with `Authorization: Bearer <secret>`. They reject cookies and browser Origin headers. Use JSON except for the JPEG endpoint.

1. Exchange the single-use invitation via `/gateway/register`. For example, send `{"protocolVersion":1,"model":"testCamera","firmware":"fixture-1","capabilities":["jpeg","signal"]}`. The server returns 201 with `id`, `robotId` and a new `token`. Store the new secret securely and discard the invitation.
2. Use the new key at `/gateway/connect` with `{"protocolVersion":1}`. The reply includes a fresh `stream` UUID and server time in Unix milliseconds. Reconnection invalidates all earlier stream IDs for that device.
3. Send each sample with the key and three headers. `X-RobOS-Stream` is the returned UUID. `X-RobOS-Sequence` increases strictly from 1 across telemetry and video together. `X-RobOS-Time` is a 13-digit Unix timestamp in milliseconds, accepted from 2.5 seconds behind to 1 second ahead of the server. Send one request at a time, never resend queued samples. On 401 try a fresh connection once. A rejected key requires new pairing.
4. `/gateway/telemetry` accepts a non-empty snapshot up to 1 KiB. Controllers may declare the fields below. Cameras may declare signal in dBm alongside mandatory JPEG. An update replaces prior readings. Readings expire after 8 seconds.
5. `/gateway/frame` accepts raw `image/jpeg` up to 320 KiB, even dimensions between 32 × 32 and 1280 × 720, fixed for the stream. The server decodes and re-encodes each accepted frame without embedded metadata. Frames expire after 3 seconds independently of radio updates. The recorder samples the newest valid image at 4 FPS. It may duplicate short gaps. No audio is captured.

### Controller telemetry

| Field | Meaning |
| --- | --- |
| battery, light, loudness | Percentage or relative 0–100 sensor level. No audio samples. The USB script omits an ambiguous battery zero. |
| distance | cm. For CyberPi accept 5 up to but excluding 300. The bridge converts a return of 300 to the literal `outOfRange`. |
| line | Four booleans in L2, L1, R1, R2 order. True denotes a detected line. |
| orientation | Pitch, roll and relative yaw in degrees |
| acceleration, gyro | X, Y, Z in m/s² including gravity, or °/s |
| inputs | Seven booleans for A, B, up, down, left, right and center |
| encoderAngles, encoderSpeeds | EM1 and EM2 in degrees or RPM. No left/right assumption. |
| signal | dBm, omitted by the USB bridge |

For a connected CyberPi stream the administrator registry also returns `monitor.hz` from recent server arrivals (up to five seconds, 100 samples) and `monitor.history` with the latest distance, light and loudness in each second over the last minute. A missing reading creates a gap. This history lives in memory for this stream only. A new stream clears it. The active page polls approximately every 350 ms while CyberPi is online. Brief button presses can fall between samples.
