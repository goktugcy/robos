# Changelog

## Unreleased

- Gamepads drive with R2 forward and L2 backward, scaled by trigger pressure, and steer with the left stick, which turns on the spot without throttle. The drive button is gone. The controller vibrates for obstacle stops and knocks, harder for faster and harder impacts, and can be switched off or tested on the Gamepad card.
- Robot program version 19 sets the CyberPi's LEDs to the colour chosen under **Lighting → CyberPi LEDs**, which until now changed only the simulator, and keeps them red after a stop with button A. It lights both eyes of the ultrasonic sensor, sets their brightness from **Lighting → mBot2 lights**, and reports obstacle stops and knocks over the robot link.
- **Display** chooses what the mBot2's CyberPi screen shows: connection and battery, the screen text or nothing. Until now the text reached only the simulator. The robot redraws only while its wheels stand still, and status changes at most once a minute.
- The fill light under the mBot2 is left out for now. On CyberOS 44.01.011 none of Makeblock's documented calls lit it, although the sensor answered every reading.
- The robot card on **Hardware** shows the mBot2's local IP address, the last known one while it is offline.
- The header and the dashboard show the robot link's measured round trip while the mBot2 is connected, instead of the simulator's figures.
- The robot link's round trip is the median of the last five pings, sent right after a robot report so that no delayed acknowledgement holds up the reply. Robot program version 21 lists at start what its firmware offers for Wi-Fi, to look for a way to keep the radio awake; most of the round trip is the CyberPi's Wi-Fi sleeping between beacons.

- Added a simulator header badge with the connected controller name, local connect and disconnect alerts and a live diagram for sticks, buttons and triggers. Open it before taking control or view it on Pilot.
- Grouped gamepad settings, per-button input levels, touch status and device information into one Pilot card. Changing the drive button stops simulator input until the new button is released.
- Fixed delivery of newly named JavaScript and CSS files after rebuilding the web app while the API is running.
- Added repeat intervals, ambient light thresholds, editable simulator rules and a view of pending actions. Delays, next interval times and cooldowns survive restarts. Expired jobs are skipped.
- Added simulator camera analysis controls, short-lived box tracking, filterable detection history and object-class automation triggers. The local worker remains optional.
- Added a persistent custom simulator power profile, battery history, mode history and estimated runtime based on simulated load. Suppressed outputs retain their settings through standby.

## 0.2.0 development preview · 2026-12-22

- Added admin-managed device enrollment and revocation, telemetry and independent camera monitoring. The simulator remains the only motion target.
- Added a PlatformIO build for the newer U174-B, a USB configuration helper and two synthetic senders. Hardware validation remains open.
- Added independent archive quotas, thumbnail generation, timed and quality-controlled recording, daily grouping, time and event filters and interruption tracking.
- Fixed a duplicate gamepad disconnect transition that could cancel the next keyboard input.

## 0.1.0 development preview · 2026-12-22

- Added the simulation-first console, authenticated API, SQLite history and bilingual UI.
- Added exclusive remote pilot controls, safety interlocks, test camera, server recording, power profiles and fault injection.
- Added optional MQTT, Ollama and OpenCV integration, rule editor, tests, Compose and CI definitions.
- Physical firmware and device pairing remain unavailable.
