# Changelog

## Unreleased

- Fixed **Start pilot** giving control back at once on a slow device: the lease could arrive before the Pilot page had rendered, and the rule that releases control outside Pilot still saw the previous page. This also failed the checks on GitHub on every run.
- **Lighting → mBot2 lights** sets the fill light under the mBot2 again, off, red, green or blue, from robot program version 24. It had stayed dark because the sensor's cable had come loose. The robot pauses line readings while the light is on.
- Robot program version 24 counts the starts of a version installed over Wi-Fi. After three starts without one session that stayed online for two minutes, the program uploaded with mBlock runs again and the robot card names the reason. An installed version 23 restarted the CyberPi over and over after coming online, because versions 22 and 23 trusted a version for good once it reached the server.
- **Audio** has an **mBot2 speaker** card. It plays Makeblock's preset sounds, such as `hello` or `level-up`, or a short beep on the CyberPi at the saved speaker volume, from robot program version 23, which a robot on version 22 installs over Wi-Fi. Until now the test tone played only in the browser.
- Robot program version 22 installs later versions over Wi-Fi: after one last upload with mBlock, an administrator chooses **Install over Wi-Fi** on the robot card. The server sends its own program without any settings, signed with the robot's link key for that session. The robot checks the SHA-256, restarts into the new version and goes back to the program uploaded with mBlock if the new one does not come online. The Wi-Fi password stays on the robot.
- One command installs the panel on a Raspberry Pi or another 64-bit Linux host: `install.sh` sets up Docker, the released image, the robot link on the LAN address and private HTTPS with Tailscale Serve. A version tag builds amd64 and arm64 images in GitHub Actions and publishes the installer with the release.
- Gamepads drive with R2 forward and L2 backward, scaled by trigger pressure, and steer with the left stick, which turns on the spot without throttle. The drive button is gone. The controller vibrates for obstacle stops and knocks, harder for faster and harder impacts, and can be switched off or tested on the Gamepad card.
- Robot program version 19 sets the CyberPi's LEDs to the colour chosen under **Lighting → CyberPi LEDs**, which until now changed only the simulator, and keeps them red after a stop with button A. It lights both eyes of the ultrasonic sensor, sets their brightness from **Lighting → mBot2 lights**, and reports obstacle stops and knocks over the robot link.
- **Display** chooses what the mBot2's CyberPi screen shows: connection and battery, the screen text or nothing. Until now the text reached only the simulator. The robot redraws only while its wheels stand still, and status changes at most once a minute.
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
