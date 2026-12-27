# RobOS Rasta Cam: firmware for the Unit CamS3-5MP

**Runs on a real camera since 25 December 2026**: installation, pairing, Wi-Fi and the picture. The microSD card, the supply from the robot and the heat have not been checked. The [measurements of the sensor](../../docs/hardware-compatibility.md#verified-references-and-test-boundaries) explain its settings.

It is for the M5Stack [Unit CamS3-5MP, U174-B](https://docs.m5stack.com/en/unit/Unit_CamS3-5MP). M5Stack sells two revisions of its sensor and has [a separate procedure for the older one](https://docs.m5stack.com/en/arduino/m5unitcams3_5mp/program); this build uses the library for the newer one. With the older revision the console prints `RobOS no camera sensor`, or the picture stays away.

The camera joins your Wi-Fi, dials the RobOS server on the robot link's port with a key of its own, and sends JPEG pictures there. It has no web page, opens no access point, listens on no port and uses no cloud. On request it also records to its microSD card, without needing the server. Its microphone stays unused.

**Set it up from the panel:** [Connect the camera](../../docs/robot-link.md#connect-the-camera) covers the USB installation, the pairing and the wires to the robot. The wire format is described there too.

## Build

```sh
uvx --python 3.12 --from platformio==6.2.0 pio run -d firmware/cams3 -e u174b
```

The first build downloads the tools. The server offers the result in the panel, from `.pio/build/u174b` or the directory in `ROBOS_CAMERA_FIRMWARE`; released server images contain it. Do not build this and `cyberpi-native` in one PlatformIO folder: this build's platform changes a tool the other one needs. Set `PLATFORMIO_CORE_DIR` to another directory for one of them.

`src/cam.h` holds the connection and shares its building blocks with the [CyberPi firmware](../cyberpi-native/README.md). `src/card.h` records to the card. `src/main.cpp` holds the board: sensor, Wi-Fi, stored settings and the USB console. `test/host.cpp` runs both headers on a computer with drawn pictures and a directory as the card, for the integration tests.

## On the board

| | |
| --- | --- |
| LED | Lit while the camera is connected to the server, off in standby |
| USB console, 115200 baud | Lines starting with `RobOS`, such as `RobOS online` or `RobOS offline wifi`. `SET <key> <hex>` stores a setting and `START` restarts; the panel uses both. Values are never printed |
| Picture | 1920 × 1080, 1280 × 720 or 640 × 480 and the exposure, chosen in the panel. The sensor's JPEG compression is fixed |
| microSD | SPI at 20 MHz with [M5Stack's pins](https://docs.m5stack.com/en/arduino/m5unitcams3_5mp/microsd): CS 9, MOSI 38, CLK 39, MISO 40. FAT32. 64 MB always stay free |
| Standby | The server can switch its sensor, LED and card off. From Rasta Cam v5 it stays connected with the radio asleep between beacons, so it is back within seconds; v4 slept deeply and asked every 30 s. v5 not yet tried on a real camera |
| Pace | At most the power mode's frame rate, and one picture a second while nobody watches |

The Wi-Fi password and the link key are stored on the board without encryption. Whoever holds the board can read them, so erase it before you give it away.

M5Stack offers the factory firmware in its [M5Burner](https://docs.m5stack.com/en/uiflow/m5burner/intro) program. The panel does not back it up.
