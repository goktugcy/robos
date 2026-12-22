# Unit CamS3 5MP · U174-B

**Compile tested only.** This C++ firmware targets the newer U174-B. No physical camera, driver, TLS session or sustained frame rate has been tested. Read the [hardware matrix](../../docs/hardware-compatibility.md) and [M5Stack revision guide](https://docs.m5stack.com/en/arduino/m5unitcams3_5mp/program) before evaluating it. The firmware requires revision 0x01 and PSRAM. A missing, unknown or older sensor stops startup. The older 0xFF revision needs a different driver workflow.

## Compile without a board

Run from the repository root with PlatformIO Core 6.2.0. Compilation downloads the toolchain and libraries on first use. It never selects a serial port or uploads an image.

```sh
pio run -d firmware/cams3 -e u174b
```

The local board JSON maps the [Espressif M5UnitCAMS3 variant](https://github.com/espressif/arduino-esp32/blob/3.3.13/boards.txt) to PlatformIO with USB CDC, 16 MB flash and OPI PSRAM. It uses the [pioarduino 55.03.313 platform](https://github.com/pioarduino/platform-espressif32/releases/tag/55.03.313), Arduino-ESP32 3.3.13, its bundled camera driver and ArduinoJson 7.4.2. The JSON is a RobOS build definition. The driver must successfully probe the actual PY260 before any streaming can occur. Compilation alone cannot establish that result.

## Private configuration

Installation on hardware requires separate permission, a reviewed supply and cable, and verification of the exact revision. There is no automatic flashing step. After an authorized installation on an isolated bench, use Python 3.12 and pyserial 3.5 for USB provisioning. Set SELECTED_USB_PORT to the manually verified serial port of the intended module before running this command. It replaces the RobOS configuration in device storage and restarts the module.

```sh
python firmware/cams3/provision.py "$SELECTED_USB_PORT"
```

The interactive script asks for the private HTTPS origin, a file containing one public PEM root CA, a reachable local NTP host, the Wi-Fi SSID and password, and a new camera invitation from [Devices](../../docs/device-pairing.md). It prompts for secrets without echo. Keep network and time settings ready before creating a five-minute code. Never supply a private key. The JSON goes over the local USB console. Keep physical access restricted. The prototype uses Preferences in NVS without configured flash encryption.

The firmware requests a single 320 × 240 JPEG buffer and posts at most four frames per second to the private server. It reports Wi-Fi RSSI every three seconds. TLS requires the supplied CA and synchronized time. The LED indicates an active uplink. Recording is controlled separately at the server. The camera has no inbound HTTP listener. Audio, microSD, OTA and remote sensor adjustments are disabled.

A rejected registration or connection key suspends retries. Unpair stale entries before creating a replacement code. A lost network session reconnects with the stored device credential. Revocation blocks the server connection but cannot erase the device. Retire local credentials using a separately authorized hardware procedure.
