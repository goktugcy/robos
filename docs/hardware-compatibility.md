# Hardware compatibility

Research snapshot, December 2026. The entries below describe manufacturer documentation. None constitutes a hardware test or a RobOS driver certification.

| Device | Manufacturer evidence | Integration boundary |
| --- | --- | --- |
| [mBot2 / Neo](https://support.makeblock.com/hc/en-us/articles/1500006183021-What-is-mBot-Neo-mBot2) | CyberPi, Shield, two encoder motors, Ultrasonic Sensor 2 and Quad RGB | Simulated differential drive, range and four line channels. Simulated limits, battery discharge and sensing noise are illustrative. |
| [CyberPi](https://support.makeblock.com/hc/en-us/articles/12259780402199-What-is-CyberPi) | CyberOS, Wi-Fi, display, five LEDs, IMU, buttons, joystick and light sensing | No assumption of general-purpose MicroPython packages, MQTT, TLS, clock or real-time scheduling. Check the [mBlock Python API reference in the editor](https://support.makeblock.com/hc/en-us/articles/7048529365271-Programming-Software) for upload-mode support and [mBuild modules](https://support.makeblock.com/hc/en-us/articles/20072185354903-APIs-for-mBuild-Modules). |
| [mBot2 Shield](https://support.makeblock.com/hc/en-us/articles/12739821665687-About-mBot2-Neo-Shield) | Integrated 3.7 V 2500 mAh battery, two encoder motor ports, DC and servo ports | No camera data via servo, no assumed battery current, charging, wakeup or thermal telemetry. |
| [M5Stack Unit CamS3 5MP U174-B](https://docs.m5stack.com/en/unit/Unit_CamS3-5MP) | ESP32-S3-WROOM-1-N16R8, 8 MB PSRAM, 16 MB flash, PY260, 2592 × 1944 maximum still, PDM microphone and microSD | Older U174 OV2640 programs are incompatible. See [official pin map and reference settings](https://docs.m5stack.com/en/homeassistant/cameras/unit_cams3_5mp). Sustained resolution, frame rate, audio, authenticated transport and SD reliability unverified. |
| Raspberry Pi 5 | Central host, separate from robot | ARM64 deployment and performance measurements outstanding. No cloud dependency. |
| Gamepads | Browser Gamepad API | Simulated browser input testing is distinct from a physical DualSense or Xbox test. |

## Verified references and test boundaries

The [M5Stack Arduino guide](https://docs.m5stack.com/en/arduino/m5unitcams3_5mp/program) identifies two U174-B revisions using SCCB address 0x1F, register 0x0200. The new module returns 0x01. The older one returns 0xFF and has a separate Arduino 3.1.0 camera-library procedure. The [RobOS build](../firmware/cams3/README.md) accepts only 0x01. The pinned Espressif core uses its M5UnitCAMS3 variant. The adapter requests QVGA JPEG with one PSRAM buffer. The 4 FPS setting is a ceiling. Validate the driver probe, frame integrity, power, memory, clock, TLS, reconnect and thermal behavior on a physical device.

Pin selection follows the camera example linked from that guide and the [M5Stack ESPHome reference](https://docs.m5stack.com/en/homeassistant/cameras/unit_cams3_5mp). Data and clock for SCCB use 17 and 41. XCLK, VSYNC, HREF and PCLK use 11, 42, 18 and 12. Data bits D0–D7 use 6, 15, 16, 7, 5, 10, 4 and 13. Reset is 21, the indicator is active low on 14 and software power-down is unused.

The [CyberPi Python documentation entry point](https://support.makeblock.com/hc/en-us/articles/7048529365271-Programming-Software) and [mBuild module documentation](https://support.makeblock.com/hc/en-us/articles/20072185354903-APIs-for-mBuild-Modules) distinguish onboard and live-mode support. Network transport, credentials and independent watchdog timing on the installed CyberOS version remain unresolved. The host can accept declared telemetry from a compatible bridge. Only the synthetic sender was exercised. The simulator is still the sole motion target.

## Electrical boundary

Use only manufacturer-approved separate power connections. The camera HY2.0 pin table identifies black as ground, red as 5 V and yellow/white as G20/G19. Verify the exact cable orientation, current draw and source ratings independently before connecting. No wiring instructions or approval for connecting the Shield and camera supplies together. No parallel battery connection, switching circuit, assumed power bank telemetry or remote power-on. Do not expose factory streams to the network. A physically powered-down controller requires a physical restart.
