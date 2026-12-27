# Changelog

## Unreleased

- **The camera is back within seconds after standby** with **Rasta Cam v5**, instead of up to half a minute. It keeps its Wi-Fi connection and only switches off its sensor, LED and SD card, which uses somewhat more power than v4. Install it once over USB under **Robot connection → Camera**. Tested on a computer only.

- **RobOS Rasta v4 fixes standby.** With Rasta v3 the robot restarted over and over in standby, because it slowed its processor down while the Wi-Fi was on. v4 no longer does that; install it once over USB under **Robot connection**. Until then a robot with v3 uses the earlier, lighter standby and stays on. The robot's note under **Robot loop** now also says why it last started (`boot`).
- Telemetry no longer loses some drives of about two seconds.

- **Standby switches off what it can.** The camera's sensor, Wi-Fi, LED and SD recording go off and its chip sleeps; every half minute it asks the server for a few seconds whether it is wanted again. On the robot the gyroscope, microphone, screen and lights switch off, the distance and line sensors are told to stop measuring, the processor runs at a third of its speed and the Wi-Fi radio sleeps between beacons. The robot stays connected, reports its battery every ten seconds and wakes at once; the camera needs up to about half a minute. This needs **RobOS Rasta v3** and **Rasta Cam v4**, each installed once over USB under **Robot connection**; with older firmware standby works as before and the panel says so. Tested on a computer only: neither the boards nor the battery life have been measured.
- A recording now ends when standby begins, and none can start in it. Continuous recording goes on afterwards.
- **Telemetry** is a page of its own with the readings of the last 90 days, sorted by what the robot did: driving, the assistant's driving, charging, standby and idle time. Each entry shows its time, driver, battery, distance, top speed, closest obstacle and stops, and opens to charts. Administrators can delete one entry or everything. The live values stay on the overview and under Sensors.

- **The camera analysis can recognise 365 kinds of things** instead of 80, among them cabinets, lamps, boxes, carpets and trash cans, with names in English and Turkish that also work in filters, rules and the assistant's tasks. The new **Wide** model is optional: its training data is for academic use only, so RobOS does not include it, and the server downloads it (42 MB) once an administrator accepts its terms under **AI Assistant → Camera analysis → Wide model**. It took about two and a half times as long as Balanced on a Mac. While the robot drives to something that Balanced knows, Balanced does the work, so following stays as quick. Not tried on the Pi or with the robot's camera yet.
- A robot that drives around by itself does not take a carpet for an obstacle.
- [INSTALLATION.md](INSTALLATION.md) leads from an empty server to the first drive, in English and Turkish, and the README is reordered, with new screenshots.
- The notices say under which license FFmpeg is in the server image and where its source is.

- **Buttons of the controller say what they did**, such as "Photo taken", "CyberPi LEDs: Enabled" or "Speed: 60%", in a notice at the top, also over a camera picture that fills the screen. The notice comes when it is done; if it fails, the reason is shown instead. Gas, reverse and steering stay silent.
- **Home map** draws the rooms while the robot drives, whether you drive it or it roams by itself, without markers or other preparation. It measures its way with the wheels and the gyro and draws obstacles from the distance sensor. When the camera recognises a place, the drift is taken out of the whole map. Rooms get names in the panel or in the assistant's conversation, and furniture that the camera analysis sees is marked. The map stays after a restart; the robot then finds itself at a place it knows. Pictures are not kept, only descriptions of their corners, on the server itself. The robot does not drive to a room by itself yet. Tried in a simulated home and with photos of real rooms, not on the real robot yet.

- **RobOS Rasta v2** for the CyberPi clears up the voice on the robot's speaker, which was mostly crackle. The speaker now plays four times as many steps with its rounding noise moved above the voice, no longer swaps pairs of samples, and fades over gaps of a slow network. Install it once under **Robot connection** over USB. Measured on a computer: noise 23 dB lower for a quiet tone. Not heard on the robot yet.
- Your voice is brought to an even, higher level before it is sent, also for a robot with Rasta v1.
- **My microphone** and **Robot’s microphone** are beside the driving controls on every page and can be switched while driving, also with buttons of the controller of your choice under **Gamepad → Button functions**. Sound now stays on from page to page while you drive.
- **Overview → Telemetry → All** shows every reading at once, live, each on its own scale.
- **The assistant drives without stopping** when it explores, goes to something or follows it: faster in the open, slower and in a bend near obstacles, at up to half of the robot's speed. It follows by each new analysed picture and keeps the direction with the gyro in between, and the camera analysis runs at its highest rate meanwhile. A shake no longer counts as a collision; wheels that are driven but do not turn, or slip, do. Tried in a simulated room only, not on the real robot yet.

- **The assistant carries out whole tasks.** From a free sentence it can drive around until the driving permission is up, find something the camera analysis recognises and drive up to it or follow it, and carry out lists of steps such as a square, a dance or a light show. It starts a task once and the server goes on in the same short slow steps, turning away from obstacles; before, every step waited for the model, so it gave up after one or two. Hermes Agent has to be restarted once to see the new tools. The robot cannot see stairs or edges.
- **AI Assistant** finds Ollama, LM Studio, llama.cpp, vLLM and other servers with OpenAI's interface on any port of a Linux host, by their answers, also when Docker picked the port.

- **AI Assistant** finds Hermes Agent, Ollama, LM Studio, llama.cpp and vLLM on the server's computer and lets the one you choose use the robot: read the sensors, lights, sound, screen, power mode, photos and recordings, with every step shown in the conversation. **Connect Hermes** gives Hermes Agent the same tools for its terminal, Telegram and other channels. The earlier question box with its confirm button and `OLLAMA_MODEL` are gone.
- **Let the assistant drive** opens a permission for 1, 5 or 15 minutes while you are driving. It moves in short slow steps, and any drive control, the obstacle brake and the emergency stop end or interrupt it.
- An assistant sees the camera picture only after you allow it.
- **Gamepad → Button functions** assigns every button of the controller, gas and reverse included: horn, stop, photo, recording, precision, speed limit, lights, eyes, floor light, end driving and emergency stop.
- **Camera → Photos** keeps photos taken in the panel, with the controller or by the assistant.
- The camera analysis has a choice of three models, **Fast**, **Balanced** and **Accurate**, up to 8 pictures a second, and uses more of the time the server has.
- The installer also runs on a Mac and in WSL 2 with Docker Desktop. Not tried on real ones yet.

- **Camera analysis finds people and objects** without further setup. The installer now starts the analysis service with a bundled model, YOLOX-Tiny, which knows 80 kinds of things, on the server itself; no picture leaves it. Switch it on under **AI Assistant → Camera analysis**. `ROBOS_AI=0` leaves the service out.
- Object names appear in Turkish or English in the picture, the history, the filter and the rules, which suggest the names the model knows. AI Assistant shows the model, the time per picture and whether the service runs.
- The analysis takes every picture size of the camera, not only 1280 × 720. By itself it makes the camera send only as many pictures as it needs.
- The activity log records a person or motion that comes and goes once in ten seconds, not at every change.

- **The camera**: RobOS Rasta Cam v3, our own firmware for the M5Stack Unit CamS3-5MP, feeds **Overview**, **Pilot** and **Camera**, with snapshots, recordings and camera analysis. **Robot connection → Camera** installs it from Chrome or Edge over USB, pairs it and updates it. It offers 1920 × 1080, 1280 × 720 and 640 × 480 and an exposure for daylight, indoors, dim and dark rooms, with up to 30 pictures a second at 640 × 480 in daylight. The camera's rate is now limited to 15 in Balanced and 30 in Performance. The JPEG quality is gone from the power profile, because the sensor ignores it.
- **Camera → Continuous recording on the server** records without an end in files of ten minutes, goes on after interruptions and restarts, and on full storage deletes its oldest file or stops.
- **Camera → SD card** records to the camera's own microSD card in the background, without a driver, the panel or Wi-Fi, and goes on after a restart. On a full card it deletes the oldest recording or stops, as you choose. Not tried with a real card yet.
- The panel shows each new picture as soon as it arrives, instead of asking at fixed times, and shows the real size and measured frame rate. An administrator can choose the size and turn the picture.
- The Balanced power mode now allows 15 camera pictures a second instead of 4, and Performance 30 instead of 8. A custom profile can choose either.
- The camera slot under **Devices** is now only for HTTPS devices of your own. The earlier CamS3 test firmware with `provision.py` is gone.

- **RobOS Rasta v1**, our own firmware for the CyberPi, replaces Makeblock's CyberOS on request. It answers faster than `robot.py` and supports all of the panel's lights, sounds, screen and sensors.
- The panel installs it from Chrome or Edge over USB: it first copies Makeblock's firmware to the server, encrypted, then installs RobOS and hands over the Wi-Fi network and the pairing. **Makeblock backups** lists the copies and writes one back with a click.
- A robot with RobOS Rasta that already knows the network can be paired again over Wi-Fi by comparing a six-digit code, pressing button B and approving in the panel.
- **Two-way sound** on **Pilot** and **Sensors**: listen to the robot's microphone and speak through its speaker. Needs RobOS Rasta and, for your microphone, an HTTPS address.
- The panel shows its release under the logo, for example `Rasta v2026.12.2`.
- Fixed the installer taking port 8080 or the Tailscale HTTPS port 443 from another service. It now picks free ports, and an upgrade keeps the ports in use.

- Fixed the mBot2's battery percentage, which read far too high near the end: 30 % when the battery was almost empty. The server now works it out from the voltage; for robot programs before version 29 it corrects CyberOS's coarse steps. Driving now stops at 1 % on this scale, about the same voltage as before.
- The panel shows whether the mBot2 is charging, full or reports a charging fault, and the battery's voltage, from robot program version 29. The activity log records when charging starts, ends and completes, and there is no low battery warning while charging.
- Removed the simulator. The paired mBot2 is the only robot: **Start driving** is available to administrators and pilots while it is connected, without choosing a drive target first. Without a robot or camera the panel shows empty values and says what is missing. The Simulator page, fault injection, the runtime estimate, the Wi-Fi signal figure, the browser test tone, and the test camera and test controller are gone, with `pnpm device:demo` and `POST /robot/target`. Pairings of the former test devices are deleted at the first start; recordings are kept.
- Fixed the speed gauge on **Overview**, which stayed empty while driving the mBot2. From robot program version 28 it shows the speed from the wheel encoders, which the robot now reads about once a second while driving. Older programs show the motor power in percent instead. The metres per second are approximate: they assume a 64 mm tyre and readings in revolutions per minute.
- Fixed **Start pilot** giving control back at once on a slow device: the lease could arrive before the Pilot page had rendered, and the rule that releases control outside Pilot still saw the previous page. This also failed the checks on GitHub on every run.
- **Lighting → mBot2 lights** sets the fill light under the mBot2 again, off, red, green or blue, from robot program version 24. It had stayed dark because the sensor's cable had come loose. The robot pauses line readings while the light is on.
- Robot program version 27 is updated with mBlock only. Updates over Wi-Fi, tried in versions 22 to 26, restarted the CyberPi over and over or did not take effect, so they are gone from the robot program, the server and the panel.
- **Start driving** works on every page. The driver keeps control while moving between pages, with a small control panel in the corner that can be folded. Until now leaving Pilot gave control back. Losing focus, hiding the tab, Escape, the emergency stop and every watchdog still stop the robot; keys typed into a field never drive.
- The pages are arranged by task. **Robot connection** holds the mBot2's state, Wi-Fi network and program. **Lights, sound, screen** replaces three pages, **Camera** includes the recordings, **Diagnostics** the activity log. **Devices** has its own menu entry, for administrators. Old addresses lead to the new pages.
- **Stop distance** moved from the simulator's settings to **Pilot**, because it also applies to the mBot2.
- The robot's Wi-Fi network is entered once and stored encrypted (AES-256-GCM) on the server, which fills it into every new robot program.
- Fixed the **Update robot program** button being too narrow for its text.
- Fixed a cached web build that kept handing out the previous robot program after `robot.py` changed.
- **Audio** has an **mBot2 speaker** card. It plays Makeblock's preset sounds, such as `hello` or `level-up`, or a short beep on the CyberPi at the saved speaker volume, from robot program version 23. Until now the test tone played only in the browser.
- One command installs the panel on a Raspberry Pi or another 64-bit Linux host: `install.sh` sets up Docker, the released image, the robot link on the LAN address and private HTTPS with Tailscale Serve. **Run workflow** on the release action builds amd64 and arm64 images and publishes the installer as the next version, numbered by year and month such as `2026.12.1`.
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
