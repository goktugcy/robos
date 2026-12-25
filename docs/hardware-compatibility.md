# Hardware compatibility

Research snapshot, December 2026. The entries below describe manufacturer documentation. None constitutes a hardware test or a RobOS driver certification.

| Device | Manufacturer evidence | Integration boundary |
| --- | --- | --- |
| [mBot2 / Neo](https://support.makeblock.com/hc/en-us/articles/1500006183021-What-is-mBot-Neo-mBot2) | CyberPi, Shield, two encoder motors, Ultrasonic Sensor 2 and Quad RGB | Driven over the [robot link](robot-link.md) with motor power in percent. Wheel speed in m/s assumes a 64 mm tyre and RPM readings and is not calibrated. |
| [CyberPi](https://support.makeblock.com/hc/en-us/articles/12259780402199-What-is-CyberPi) | CyberOS, Wi-Fi, display, five LEDs, IMU, buttons, joystick and light sensing | No assumption of general-purpose MicroPython packages, MQTT, TLS, clock or real-time scheduling. Check the [mBlock Python API reference in the editor](https://support.makeblock.com/hc/en-us/articles/7048529365271-Programming-Software) for upload-mode support and [mBuild modules](https://support.makeblock.com/hc/en-us/articles/20072185354903-APIs-for-mBuild-Modules). |
| [mBot2 Shield](https://support.makeblock.com/hc/en-us/articles/12739821665687-About-mBot2-Neo-Shield) | Integrated 3.7 V 2500 mAh battery, two encoder motor ports, DC and servo ports | The servo port can power the camera but carries no pictures. Battery voltage and charging state over the robot link. No battery current, wakeup or thermal telemetry. |
| [M5Stack Unit CamS3 5MP U174-B](https://docs.m5stack.com/en/unit/Unit_CamS3-5MP) | ESP32-S3-WROOM-1-N16R8, 8 MB PSRAM, 16 MB flash, PY260, 2592 × 1944 maximum still, PDM microphone and microSD | Older U174 OV2640 programs are incompatible. See [official pin map and reference settings](https://docs.m5stack.com/en/homeassistant/cameras/unit_cams3_5mp). RobOS's firmware runs on the real camera. It starts from the robot's S3 port; longer drives are unverified. Recording to the microSD card is written but untested with a real card; the largest supported card is not published. Audio is unused. |
| Raspberry Pi 5 | Central host, separate from robot | ARM64 deployment and performance measurements outstanding. No cloud dependency. |
| Gamepads | Browser Gamepad API | Browser tests use synthetic input, which is distinct from a physical DualSense or Xbox test. |

## Verified references and test boundaries

The [M5Stack Arduino guide](https://docs.m5stack.com/en/arduino/m5unitcams3_5mp/program) identifies two U174-B revisions using SCCB address 0x1F, register 0x0200. The new module returns 0x01. The older one returns 0xFF and has a separate Arduino 3.1.0 camera-library procedure. The [RobOS build](../firmware/cams3/README.md) uses the library for the new one. The pinned Espressif core uses its M5UnitCAMS3 variant. The firmware asks for JPEG with two PSRAM buffers and always sends the newest picture.

Measured on the project's camera, the new revision, on 25 December 2026 indoors in the evening:

- Register 0x0200 divides the sensor's clock and so limits the exposure. At 1280 × 720 the mean red, green and blue levels were 40, 19 and 31 with divider 1, which the driver leaves in place, 65, 58 and 63 with 2, and 87, 82 and 85 with 3. The sensor gave about 21, 12 and 6 pictures a second with M5Stack's 20 MHz clock. The dark purple picture was the exposure, repeatable in both directions.
- A new picture size sets the divider back to 1 a moment later, so it is written 0.4 s after the size, then read back.
- Writing the JPEG quality or the exposure compensation while pictures flow stopped them until a restart. The three quality values gave the same compression, about 33 on the usual scale, when set at the start.
- With a 24 MHz clock the sensor gave 18 to 27 pictures a second at 1280 × 720 with divider 1, about 17 with 2 and 11 with 3; 33 and 17 at 640 × 480 with 1 and 2; and 11 at 1920 × 1080. It started five times out of five. At 27 MHz pictures stopped until register 0x0102 was set to 0 and 1, one second each. The same reset stops a healthy sensor.
- Over Wi-Fi at 640 × 480 the server received 14.6 pictures a second under a limit of 15.
- At 20 MHz, 1920 × 1080 gave about 8 pictures a second of 85 KB, against 34 KB at 1280 × 720, with a narrower view.

Validate power, memory, reconnects, daylight and heat on the physical device.

Pin selection follows the camera example linked from that guide and the [M5Stack ESPHome reference](https://docs.m5stack.com/en/homeassistant/cameras/unit_cams3_5mp). Data and clock for SCCB use 17 and 41. XCLK, VSYNC, HREF and PCLK use 11, 42, 18 and 12. Data bits D0–D7 use 6, 15, 16, 7, 5, 10, 4 and 13. Reset is 21, the indicator is active low on 14 and software power-down is unused.

### CyberPi bench candidate

The [CyberPi programming guide](https://support.makeblock.com/hc/en-us/articles/7048529365271-Programming-Software) and [mBuild module documentation](https://support.makeblock.com/hc/en-us/articles/20072185354903-APIs-for-mBuild-Modules) distinguish Live and Upload support. The [sensor program](../firmware/cyberpi/sensors.py) targets Upload mode on stock CyberOS. The [host reader](../firmware/cyberpi/bridge.py) handles authentication and HTTP. There is no network stack or secret on the device in this implementation. It never drives.

- The [Makeblock Python reference, archived copy](https://www.lbotics.at/images/mbot2/files/mBot2_API_cyberpi.pdf) describes light, maximum sound level, orientation, accelerometer, gyro, button and joystick getters, firmware version and console output. Its battery section describes the Pocket Shield. A zero can also represent no shield. Treat positive readings as unverified for the mBot2 Shield until compared on hardware. No compass or absolute heading is inferred.
- [Makeblock input modules](https://support.makeblock.com/hc/en-us/articles/20072497351063-Input-modules) documents the four channel names and sensor index. [Ultrasonic Sensor 2](https://support.makeblock.com/hc/en-us/articles/12403842075543-About-Ultrasonic-Sensor-2) uses 300 for out-of-range readings. The [extension board reference, archived copy](https://www.lbotics.at/images/mbot2/files/mbot2_API_mbot2.pdf) describes encoder getters. RobOS limits of ±200 m/s², ±500 RPM and ±2147483647° are input sanity checks, not measured sensor specifications.
- The [Makeblock Python package](https://pypi.org/project/makeblock/0.1.8/) was inspected for the USB Live query format. The separate Upload program uses ordinary print output. A [community serial monitor](https://github.com/weare2plus3/cyberpi-uploader) describes USB output at 115200 baud. This is supporting evidence only. Confirm the selected firmware exposes those lines and the expected module namespaces in Upload mode.
- On 22 December 2026 an authorized USB read test on macOS saw a MicroPython 44.01.008 build banner after opening the port. The controller appeared to restart. Live queries produced no valid readings. No RobOS program was uploaded, no physical motor commands were sent and USB output from the new program remains unverified. Check the [bench procedure](../tests/hardware/README.md) before further tests.
- Later on 22 December 2026 the same board reported firmware 44.01.011 with the MicroPython 44.01.008-13 build. Opening the port with DTR cleared before RTS reset it every time (`POWERON_RESET`). With both lines left asserted, four opens caused no reset. The bridge now keeps both asserted. After the reset the board stopped at the REPL and did not start a program by itself.
- Running sensors.py in the mBlock Python editor's run mode executed it on the Mac and failed in mBlock's own `cyberpi` package (`get_shield` missing). After an Upload, the board printed plain `ROBOS1` lines over USB at 115200 baud. The bridge decoded all eleven groups. Arrival was about 0.75 lines per second, slower than the 250 ms loop delay suggests. A sample at rest read battery 90 %, distance 38.6 cm, all four line channels active, light 0 % and acceleration z −9.8 m/s². Channel responses to physical changes are still unchecked. A constant light reading of 0 needs checking against changing illumination. No motor command was sent.

## Electrical boundary

The camera takes 5 V from the mBot2 Shield's servo port S3, as the user planned from the start. The facts behind it, December 2026:

- [M5Stack's page and schematic](https://docs.m5stack.com/en/unit/Unit_CamS3-5MP) show the Grove socket with GND (black), 5 V (red), and G20 (yellow) and G19 (white), which are the chip's USB data lines. The 5 V line feeds a step-down converter for the 3.3 V parts, so 5 V is the right supply. No current is published.
- Makeblock names 5 V for the Shield's servo ports. The order of the port's three pins, and whether the port has power as soon as the robot is on, are not in the documents that could be read. Both must be checked on the board with a multimeter first. The user measured the project's robot on 25 December 2026: 0.13 V, 5.02 V and −0.04 V from left to right, so signal, 5 V and GND, without a load. The camera, connected to it the same evening, started with the robot and sent its picture.
- A servo port's signal cannot carry pictures. They go over Wi-Fi, so only 5 V and GND are connected.
- USB and the port's 5 V must never be connected together, because nothing separates them on the camera.
- The effect of the motors' starting current on the camera is unknown.

Not provided: batteries in parallel, a switching circuit, a reading of the camera's current, or switching it on remotely. A robot that is switched off needs a person to switch it on. See the [wiring steps](robot-link.md#power-it-from-servo-port-s3).
