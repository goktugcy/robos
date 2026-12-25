# Device pairing and monitoring

Besides the [mBot2 itself](robot-link.md), an administrator can pair one controller and one camera for bench tests under **Devices** at `/devices`. This private group is called `bench-01`. Both devices can connect independently. They can send camera frames and declared readings. No command channel, AI tool, rule or setting can actuate either device. Pilot and Camera belong to `mbot2-01`, the paired mBot2 and its own camera.

A CyberPi paired here becomes the sensor source of the main screens while no mBot2 is paired. The overview battery and distance cards, the header battery, the Sensors page, the Power battery view, battery warnings and battery, distance, light and connection-loss rules use its readings. They are tagged *CyberPi*. History rows record their source, and the charts show one source at a time. When the bridge stops, these views show the CyberPi offline with empty values. Unpairing it leaves them without a source. Every signed-in role can see these readings. Pairing, the device page and bench recordings stay administrator-only. Driving, obstacle stop, lights, display and sounds need the mBot2 over its robot link.

![Browser test with two paired test clients and recording enabled](devices.png)

## Pair, record and unpair

1. Sign in as administrator and open **Devices**.
2. Choose **Create pairing code** in the controller or camera slot. Copy the code privately. It expires after five minutes and is unavailable after leaving the page. Cancel an unused invitation before replacing it.
3. Give the code to the device: the [USB bridge](../firmware/cyberpi/README.md) asks for it at a hidden prompt. A camera of your own needs a program that follows the [wire protocol](#wire-protocol) below. Never pass the code as an argument.
4. With a camera, capture a snapshot or start a recording. The recording continues on the server when the browser reloads or the controller leaves. Unpairing the camera ends it and revokes the key. Existing clips remain available below the slots until you delete them.
5. Restarting the server clears streams and live samples. Enrolled devices with a valid key can reconnect. Recording always requires a new start.

**Türkçe** — Yönetici hesabıyla **Cihazlar** sayfasını açın. Kontrolcü veya kamera için **Eşleştirme kodu oluştur** seçeneğini kullanın ve kodu beş dakika içinde cihazın kurulum aracına girin. Kamera kaydı, kontrolcü ayrıldığında da devam eder. Kamerada **Eşleştirmeyi kaldır** seçeneği erişimi iptal eder ve açık kaydı kapatır. Kayıtları aynı sayfada bulabilirsiniz. Bu grup robotu sürmez. mBot2 eşleşmemişken burada eşleşen bir CyberPi; genel bakış, Sensörler, pil görünümleri ve sensör kuralları için ölçüm kaynağı olur ve *CyberPi* etiketiyle gösterilir. Köprü durursa bu ekranlar CyberPi'yi çevrimdışı ve boş gösterir.

## Connecting equipment

The Unit CamS3-5MP is not paired here: it is the panel's main camera and [connects over the robot link](robot-link.md#connect-the-camera). The camera slot of this group is for a device of your own that sends JPEG pictures over HTTPS; its model name in the protocol is still `cams3`. The [CyberPi integration](../firmware/cyberpi/README.md) includes an mBlock Upload program and a host-side USB reader. Check USB output before issuing a code. The helper authenticates to the gateway and keeps credentials off the board. Hardware model names are self-reported at enrollment, bound to the invitation and marked untested. They provide no hardware attestation.

Use an isolated network with a trusted private HTTPS gateway reachable from the device and an accurate local clock. Set `ROBOS_ORIGIN` to the exact HTTPS origin. Terminate TLS at a trusted proxy and restrict the plaintext upstream to that proxy. A configured origin cannot itself enforce encryption on the wire. A camera on Wi-Fi needs its own route to the gateway and its time server. Membership of the operator laptop in a private network does not confer device access. Do not publish this gateway to the internet.

For local tests use the native loopback server. Requests reaching the API from a container bridge or another non-loopback address require an HTTPS origin. Keep codes, device keys and images out of URLs, shell history, logs and traces. If a response is lost after successful enrollment, unpair from the admin page and issue a new invitation.

## Wire protocol

All paths are relative to `/api/v1`. The [shared schemas](../packages/protocol/devices.ts) and [test client](../tests/bench.ts) are executable references.

| Administrator session | Purpose |
| --- | --- |
| GET /devices/registry | Group, device IDs, current state, readings, advertised capabilities, expiration, server clock and recording state |
| POST /devices/invitations | JSON model, `cyberpi` or `cams3`. Returns id, token and expiration once. A busy slot returns 409 |
| DELETE /devices/registry/{id} | Cancel or revoke. A camera revocation closes its active recording |
| GET /devices/registry/{id}/frame | Sanitized fresh JPEG or 503 |
| GET /devices/storage | Used, free and limit bytes for this archive |
| GET or POST /devices/recordings | List, start with `{"start":true,"id":"<camera UUID>"}` and optional profile, or stop with `{"start":false}` |
| GET or DELETE /devices/recordings/{id} | Play, download or delete finalized MP4 and associated files |
| GET /devices/recordings/{id}/thumbnail | JPEG preview when available |

Browser writes require a same-origin administrator session. The following four endpoints accept POST with `Authorization: Bearer <secret>`. They reject cookies and browser Origin headers. Use JSON except for the JPEG endpoint.

1. Exchange the single-use invitation via `/gateway/register`. For example, send `{"protocolVersion":1,"model":"cams3","firmware":"fixture-1","capabilities":["jpeg","signal"]}`. The server returns 201 with `id`, `robotId` and a new `token`. Store the new secret securely and discard the invitation.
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
