# Remote driving the mBot2

[Türkçe](#mbot2yi-uzaktan-sürmek)

The real mBot2 is driven through the **robot link**. The CyberPi joins your Wi-Fi and dials the computer that serves the RobOS panel. That computer can be any always-on machine on the same network: the Mac you develop on, a Raspberry Pi or a small server. The robot never accepts incoming connections.

```mermaid
flowchart LR
  Browser -->|Pilot WebSocket, lease| API[RobOS server]
  API -->|TCP 4110, authenticated connection| Robot[CyberPi robot.py]
  Robot -->|5 Hz telemetry, hits| API
  API -->|drive, lights| Robot
```

## 1. Prepare the server

New here? The [installation guide](../INSTALLATION.md) leads through all steps in order.

**One command on a Raspberry Pi or any 64-bit Linux host.** Needs a [Tailscale](https://tailscale.com) account; the panel is then reachable over HTTPS from your own devices in the tailnet, which also lets browsers use a gamepad.

```sh
curl -fsSL https://github.com/goktugcy/robos/releases/latest/download/install.sh | sudo bash
```

The installer installs Docker and Tailscale if missing, asks you to sign the host in to Tailscale, downloads the release, pulls its image, writes `/opt/robos/.env` with the host's LAN address for the robot link and the Tailscale HTTPS origin, starts the panel and prints the panel address and the setup key for the first administrator. The panel stays on the host's loopback; the robot link listens on the LAN address. Install Tailscale on the computer or phone you drive from and open the printed `https://….ts.net` address. Run the command again to upgrade; the data stays. `sudo ROBOS_TAILSCALE=0 bash` instead of `sudo bash` skips Tailscale and keeps the panel on the host only; `ROBOS_LAN_IP` sets the robot link address and `ROBOS_VERSION` a release. Reserve the host's address in the router.

**Native run (`pnpm dev` or `pnpm start`).** The link listens on port 4110 on every interface. Set `ROBOS_ROBOT_PORT` to change the port or to `0` to turn the link off, and `ROBOS_ROBOT_HOST` to bind one address. On macOS, allow incoming connections for `node` if the firewall asks.

**Compose.** The link port is published to loopback only by default. In `.env` set the server's LAN address so the robot can reach it, and the address the panel should suggest:

```sh
ROBOS_ROBOT_BIND=192.168.1.20
ROBOS_ROBOT_ADDRESS=192.168.1.20
```

Use a fixed address or a DHCP reservation for the server. Never forward port 4110 from the internet.

## 2. Pair the robot

There are two programs for the CyberPi. **RobOS Rasta** is this project's own firmware and replaces Makeblock's CyberOS. It answers faster and adds two-way sound; mBlock and Makeblock's app stop working until CyberOS is restored. `robot.py` runs on CyberOS and leaves it in place, but has no two-way sound and is uploaded with mBlock.

First, for both: sign in as administrator, open **Robot connection**, enter the network's name and password once under **Robot Wi-Fi** and select **Save**. The server keeps them encrypted. **Change** and **Forget** manage the saved network.

### RobOS Rasta, over USB from the panel

Needs Chrome or Edge on a computer, with the panel opened over HTTPS (the Tailscale address) or on the server itself (`localhost`). Phones and Safari cannot reach the USB port.

1. Put the robot on a stand with its wheels off the ground, connect the CyberPi to that computer by USB and close mBlock and mLink; they hold the port.
2. Check the server address, select **Connect the CyberPi** under **Set up over USB** and choose the port in the browser's list. The panel shows what is on the board.
3. On a board with Makeblock's firmware select **Back up and install RobOS**. The panel first copies the whole 8 MB flash to the server, which takes about seven minutes, and erases nothing until the server has that copy. It then installs RobOS and sends the Wi-Fi network, the server address and an invitation. Keep the page open and the cable in.
4. The CyberPi restarts, and the panel shows **Online**.

For a board that already runs RobOS the same card offers **Install this version**, which updates it and keeps the network and the pairing, **Send network and server**, and **Install from scratch**. Installing from scratch removes the old pairing, because the robot's key is erased with the old program. The firmware comes with the server, so a new panel release brings a new firmware; it does not reach the robot by itself, and not over Wi-Fi.

### Makeblock backups

**Makeblock backups** lists the copies on the server, at most five, with their date and the board's address. A copy contains the Wi-Fi password that was stored on the board, so the server keeps it encrypted and only administrators can download, delete or restore it. A copy made with `flash.py` can be added from a file. **Restore** writes a copy back to the board connected over USB, byte for byte. RobOS is then gone from the robot: driving, two-way sound and the sensor values in the panel stop until you install RobOS again or upload `robot.py` in mBlock. Restore a copy only to the board it came from.

### Pairing again over Wi-Fi

A robot that runs RobOS Rasta and knows the network and this server can be paired without a cable, for example after it was unpaired in the panel. A new board needs USB once, because it does not know the network yet.

1. The robot shows a six-digit code, and **Robot connection** shows the same code under **Pair over Wi-Fi**.
2. Compare them. If they match, press button **B** on the robot and approve in the panel. Both are needed, within two minutes.

Different codes mean that something else on the network is answering: do not approve. While a robot is paired, the server refuses such requests.

### robot.py on CyberOS, with mBlock

1. Under **Robot program for mBlock**, check the server address (the panel lists the server's LAN addresses), select **Create robot program** and download `robot.py`. The file contains the Wi-Fi password: keep it private and delete it afterwards.
2. In mBlock choose the CyberPi, **Python** and **Upload** mode. Replace the code with `robot.py` and upload it within five minutes. This replaces the program on the CyberPi, such as `sensors.py`.
3. The robot screen shows `Wi-Fi`, `Connecting` and then `RobOS online`. The panel shows **Online** with the firmware and round trip time.

The invitation is single-use. The robot stores its link key in `/flash/robos_link.txt` and reconnects on every boot. For a new program version choose **Update robot program**: it keeps the robot's identity, so the stored key stays valid and no pairing is needed. See [Program updates](#program-updates). To pair again from scratch, unpair it in the panel and upload a new program.

Redrawing the CyberPi console can take seconds and holds up the other CyberPi calls, so during a session the screen changes only as described under [Screen](#screen). The LEDs show the state: blue while connecting, then the colour chosen under **Lights, sound, screen → CyberPi LEDs** once online (green until the server sends it), red after button A until button B, amber after a disconnect.

## 3. First drive: wheels lifted

1. Put the robot on a stand so that the wheels turn freely. Keep a hand near the power switch.
2. Open **Pilot**. The robot must be shown as connected. Administrators and pilots can drive it, one at a time.
3. Select **Start driving** and press **W** briefly. Both wheels must turn forward.
4. If a wheel turns backwards, change `LEFT_SIGN` or `RIGHT_SIGN` at the top of `robot.py` and upload again. The default follows the Makeblock documentation, where a positive power turns each shaft counterclockwise. It has not been confirmed on this robot yet.
5. Check that releasing the key stops the wheels, and that button **A** on the CyberPi stops the robot and **B** releases it.

Only then drive on the floor, starting at a low speed.

## Connect the camera

The M5Stack [Unit CamS3-5MP (U174-B)](https://docs.m5stack.com/en/unit/Unit_CamS3-5MP) gives the panel its front camera. It connects over Wi-Fi by itself; the robot only supplies its power. Installation, pairing and the picture work on a real camera; so does the supply from the robot's S3 port. The SD card, and driving for longer with the camera on, have not been tried yet.

### Install and pair it over USB

Needs Chrome or Edge, as for the CyberPi, and the saved **Robot Wi-Fi** (2.4 GHz). Keep the camera off the robot's supply during these steps.

1. With the camera unplugged, join its pins **G0** and **GND** with one of the jumper wires from its box. This starts the chip's loader and is needed only for the first installation.
2. Plug the camera into the computer with the USB-C adapter from its box. Under **Robot connection → Camera** select **Install the camera firmware** and choose the port, usually _USB JTAG/serial debug unit_. This replaces M5Stack's firmware. The panel does not back it up; M5Stack offers it in M5Burner.
3. Unplug the camera, remove the jumper wire, plug it in again and select **Pair the camera**. The panel sends the network, the server address and an invitation. The camera's LED lights up and the picture appears on **Overview**, **Pilot** and **Camera**.

**Update over USB** installs a later version and keeps the network and the pairing. For another Wi-Fi network, unpair the camera and pair it again over USB. Do not connect the factory firmware to your home network: according to a [guide by DigiKey](https://forum.digikey.com/t/unit-cams3-5mp/59402) it uploads pictures to M5Stack's cloud unless this is turned off.

### Power it from servo port S3

Only two wires go from the mBot2 Shield to the camera, and the port's signal pin stays empty, because the picture travels over Wi-Fi. Two male-to-female jumper wires are enough: the female ends go on S3, the male ends into the two black strips on the camera's back. Hold the camera with the lens down and the card slot towards you.

| Servo port S3 | Camera's back                           | Or its Grove cable |
| ------------- | --------------------------------------- | ------------------ |
| 5 V           | Right strip, lowest hole, marked **5V** | Red                |
| GND           | Left strip, lowest hole, marked **G**   | Black              |
| Signal        | Not connected                           | Not connected      |

- Never put 5 V into **G43**, the hole above **5V**: it can destroy the camera. Leave **G0**, above **G**, empty, or the camera starts its loader instead of RobOS.

- Switch the robot off while you connect the wires.
- **Check the order of the S3 pins on your board first**, by its print or with a multimeter. Makeblock's documents that we could read do not give it. On the project's own robot, measured on 25 December 2026, the middle pin has 5.02 V and the two outer ones are signal and GND. Which outer pin is GND depends on the side you look from, so measure at the wires' ends. Swapped wires can destroy the camera.
- Measure between 5 V and GND before connecting the camera: about 5 V, never above 5.5 V. Also check that the port has power as soon as the robot is on; this is not documented either.
- **Never connect USB and S3 at the same time.** Both feed the same 5 V line.
- The camera's current is not published. If the camera restarts, or the robot does when the motors start, give the camera a supply of its own.

### Picture and Wi-Fi

**Camera** shows the signal, the picture's size and the measured frame rate. An administrator can choose the size there: 1280 × 720 for driving, 640 × 480 for the smoothest picture, or 1920 × 1080 for the sharpest, with a narrower view, about two and a half times the data and at most 11 pictures a second. **Light around the camera** sets the exposure: **Indoors** is the default with about 17 pictures a second, **Dim room** gives about 11 and **Dark** about 8. **Daylight** is the smoothest, about 20 at 1280 × 720 and 30 at 640 × 480, but dark and purple indoors. The lens has a fixed focus. An administrator can also turn the picture for a camera mounted upside down. The highest frame rate belongs to the [power mode](api.md#power-settings): 15 pictures a second in Balanced and up to 30 in Performance. Recordings on the server keep at most 15, continuous ones 8. While nobody watches, records or analyses, the camera sends one picture a second, so that driving has the Wi-Fi to itself. If driving becomes sluggish with the camera on, choose the smaller picture or a lower rate.

### Record to the server

**Camera → Continuous recording on the server** records without an end, also with the panel closed, and starts again by itself after the camera or the server was away. The files, ten minutes each, appear under **Recordings** to play and download. **When the storage is full** it deletes the oldest continuous recording or stops; single recordings are never deleted for room. The limit is 2 GB unless `ROBOS_QUOTA_MB` says otherwise, and files are removed after 14 days. The red button on the picture makes a single recording; while the continuous one runs, it stops it. A recording made by an automation gets its own file, and the continuous one goes on after it. Continuous recording keeps the camera at the power mode's full rate, so the Wi-Fi is never idle; the SD card does not need the Wi-Fi. Both can run at once.

### Record to the camera's SD card

Put a microSD card into the camera while it has no power. **Camera → SD card → Record to the SD card** starts a recording that needs neither a driver, the panel nor Wi-Fi. It runs as long as the camera has power, and the camera remembers it: after a restart it goes on by itself. Powered from S3, that means while the robot is switched on. **Not tried with a real card yet.**

- **When the card is full** either deletes the oldest recording and goes on, or stops and says so in the activity log. Only recordings in the camera's own folder are deleted, never other files.
- **Pictures per second on the card** can be 1, 2, 5 or 10. Size, quality and orientation are those of the live picture.
- Recordings are in the folder `robos` as `00000001.avi` and so on, five minutes each, Motion JPEG without sound. To watch them, stop the recording, take the card out and open them on a computer, for example in VLC. The panel does not play or download them. If the power goes, the open file loses about its last five seconds.
- The files' dates come from the server's clock and time zone. Without a connection since the start, they are wrong.
- The card must be FAT32. Cards of 64 GB and more usually come as exFAT; the panel then offers **Format the card**, which deletes everything on it.
- Anybody who takes the card can watch the recordings; they are not encrypted. Unpairing the camera ends the recording as soon as the camera reaches the server.

A slow network loses pictures instead of delaying them: the camera always sends its newest one, and the server keeps only that.

## Safety

| Where  | Stop condition                                                                                                                                                           |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Robot  | No drive command for 300 ms, no frame from the server for 3 s, link closed, obstacle within 12 cm ahead, button A (B releases). No motion at boot or in standby. Power capped at 60 %. |
| Server | Pilot lease and heartbeat, command expiry, emergency stop, suspended power modes, the obstacle threshold, battery at or below 1 %, stale telemetry (3.5 s), unpairing.   |

Any requested motion starts at 15 % motor power, below which the mBot2's wheels do not move the robot, and rises to the power profile's speed limit, used as a percentage and capped at 60 %. A full stick at half speed in precision mode thus still moves the robot slowly. The limit is not a calibrated speed in cm/s.

## Lights and impacts

Both eyes of the ultrasonic sensor light up when the program starts. Each eye has four blue LEDs: Makeblock's API sets only their brightness, not their colour. **Lights, sound, screen → mBot2 lights** sets their brightness and **Lights, sound, screen → CyberPi LEDs** the colour of the CyberPi's five LEDs. The server sends the saved choice whenever the robot connects and again when it changes, in the frame `L|seq|brightness|rrggbb|fill`. Power modes without lighting, such as Eco and Standby, turn them off. From version 24, **Lights, sound, screen → mBot2 lights** also sets the fill light under the robot, on the quad RGB line sensor: off, red, green or blue, the colours Makeblock documents for it. The robot calls `set_led(colour, 1)` or `off_led(1)`, or the older names `set_led_color` and `close_led`, and prints the call on the USB console. Because each line reading takes the light over again, the robot does not read the line sensor while the fill light is on. Versions 19 to 23 take `L|seq|brightness|rrggbb` without it. Versions 15 to 18 took a fill light field before the colour, which the server sends as `off`; version 15 takes no colour, and earlier programs get no light frames, which they would refuse.

When the robot stops in front of an obstacle while driving forward, or feels a knock, the driver's controller vibrates: harder and longer the faster the robot went and the harder the knock. The server records the stops at its own obstacle threshold. The robot reports its own 12 cm stops and its knocks in the frame `H|seq|kind|power|shake`, where `kind` is `obstacle` or `bump`. While the wheels turn and for 0.8 s after, it reads the CyberPi's shake strength (0 to 100) every 120 ms and reports 30 or more as a knock, at most every 0.4 s. A stop or knock right after another counts only if it is harder. **Pilot → Gamepad → Vibrate on impacts** turns the vibration off and **Test vibration** tries it. Whether a controller can vibrate depends on the browser: the card's **Vibration support** shows what the browser reports.

## Screen

**Lights, sound, screen → CyberPi screen** chooses what the CyberPi's screen shows during a session, from robot program version 17: **Connection and battery** (`RobOS online`, the battery rounded to 5 %, the power mode and the button help), **Text** (the screen text, up to 80 characters in lines of 16) or **Nothing**. The server sends the lines in the frame `W|seq|mode|line~line`. The link carries printable ASCII only, so Turkish letters lose their accents (`dünya` becomes `dunya`). Because a redraw can hold up the robot for seconds, the robot draws only while the wheels stand still, two seconds after they last turned, and the server sends a change of the status lines, such as the battery, at most once a minute. A change of mode or text goes at once. In status mode the robot shows `RobOS offline` and the reason when the link drops. Power modes without screen brightness leave the screen blank. Each redraw prints `RobOS screen <mode> <ms> ms` on the USB console.

## Sound

From robot program version 23 the robot plays sounds on the CyberPi's speaker. The **Speaker** card on **Lights, sound, screen** plays one of Makeblock's preset sounds, such as `hello`, `wow` or `level-up`, or a short 880 Hz beep. Only administrators can play sounds. The server sends `A|seq|sound|name|volume` or `A|seq|tone|hertz|volume`, with **Speaker volume** as the volume. The server sends nothing while that volume is 0 or the power mode has no sound. The robot sets the volume only when it changes. It calls `cyberpi.audio.play(name)` or `cyberpi.audio.play_tone(hertz, 0.2)`, one call per loop turn, and only while the wheels stand still. A newer sound replaces one still waiting. Makeblock documents that `play_until` waits for the sound to end, which implies `play` does not; it does not say whether `play_tone` waits. Preset names that contain a space are left out. The user confirmed on the robot, with version 24, that sounds play.

### Two-way sound

With [RobOS Rasta v1](../firmware/cyberpi-native/README.md), RobOS's own CyberPi firmware, **Pilot** and **Sensors** have a **Two-way sound** card for pilots and administrators. **Listen to the robot** plays the robot's microphone in the browser; several people can listen. **My microphone** plays your voice on the robot's speaker, at **Speaker volume**, for one person at a time. Both work while driving and are off until you switch them on. While you drive, **My microphone** and **Robot’s microphone** are also beside the driving controls on every page, and the controller's buttons can switch them (**Gamepad → Button functions**). They end when you leave these pages without driving, close the panel or lose the connection, and nothing is recorded. While the microphone is open the robot's screen shows `Microphone on`, except while the robot is held or refused.

- Browsers give the microphone only to a page opened over HTTPS or on the server itself (`localhost`). On a plain `http://192.168…` address the card says so.
- The robot's microphone pauses while the robot speaks, so you do not hear yourself. Your silence is not sent.
- `robot.py` on CyberOS cannot do this.
- With Rasta v1 the voice crackles. Rasta v2 plays 64,000 steps a second instead of 16,000, moves the rounding noise of the ESP32's eight-bit converter above the voice, writes both channels, because the ESP32 swaps each pair of 16-bit samples of a single one ([Espressif](https://docs.espressif.com/projects/esp-idf/en/v5.1/esp32/api-reference/peripherals/i2s.html)), and fades over gaps. The browser also brings your voice to nearly full level. This has not been heard on the robot yet.

Sound has its own connections and never travels on the control channel. When the panel wants sound the server sends `M|seq|listen|talk|volume`. The robot then opens a second TCP connection to the same port, `VOICE|2|robot|nonce`, and both sides prove the link key with fresh nonces as for the main link. Raw blocks of 320 bytes follow in both directions: 20 ms of 8-bit mu-law, 16 kHz, mono. The server accepts this connection only during that robot's session and closes it with the session. Blocks that a slow network cannot take are dropped, so the sound does not fall behind. Like the rest of the link, the sound between robot and server is authenticated at the start but not encrypted: somebody who can capture traffic on your local network could listen.

## Speed

**Overview** and the camera picture show the mBot2's speed from its two wheel encoders, from robot program version 28. While the wheels turn, and for 0.8 s after, every other value the robot reads is one wheel's speed, so each wheel comes round about once a second without extra calls. The server averages both wheels, taking the direction from the motor power; turning on the spot is 0 m/s. The conversion assumes a 64 mm tyre and that `EM_get_speed` returns revolutions per minute. Neither is confirmed by Makeblock's reference, so compare it once with a measured metre. Older programs read each wheel only every six seconds or so; the gauge then shows the motor power in percent.

## Battery and charging

From robot program version 29 the robot sends the battery's voltage and the charger's state in the frame `B|seq|volts|state`, about once per sensor sweep. The server works the percentage out from the voltage with a common lithium-ion curve, so it is approximate. CyberOS's own percentage is not used: its steps call 3.51 V 30 %, where the battery is nearly empty. For older programs, which send only that percentage, the server converts each step to the middle of its voltages. The voltage drops while the wheels turn, so readings count again three seconds after they stop. The charger raises it: while charging, the percentage can read too high, and it reaches 100 % only when the charger reports a full battery. Driving is off at or below 1 %, about 3.34 V.

The state, 0 not charging, 1 charging, 2 full and 3 fault, comes from `power_get_charge_state` in the firmware's module for the mBot2 Shield. Makeblock does not document it; the meanings follow the names in firmware 44.01.011 and have not been checked against the charging cable yet. The USB console prints `RobOS power volts=… charge=…` at each change. Older programs show no charging state.

## Standby

**Power management → Standby** is for a robot that waits. It needs RobOS Rasta v4 on the CyberPi and Rasta Cam v5 on the camera; older firmware only switches off lights, sound and screen, and the panel asks you to update it over USB. **Tested on a computer only; the savings have not been measured on the robot.**

| | In standby |
| --- | --- |
| Camera | Sensor held in reset, LED and SD recording off. It stays connected, and its radio sleeps between beacons |
| Distance and line sensor | Told to stop measuring, eyes and fill light off |
| Gyroscope, microphone, speaker, light sensor | Off or not read |
| Screen and LEDs | Off. Button A still stops the robot and shows it in red |
| CyberPi | Wi-Fi sleeps between beacons, a report every 10 s |
| Still on | The shield, its 5 V supply and the sensors' own electronics, which the firmware cannot switch off. The battery is still read |

Another power mode wakes the robot at once and the camera within seconds. Nothing drives in standby, and the robot itself refuses drive commands. After a loss of power both boards start awake and are told again.

**Rasta v3 restarts over and over in standby**, as the user reported on 27 December 2026. It slowed the processor down, which stops the clock that the running Wi-Fi needs. Rasta v4 leaves the speed alone, and the server no longer puts a robot with v3 into this standby.

- Rasta Cam v4 switched its Wi-Fi off as well and asked every 30 s whether it was wanted, so it took up to half a minute to return. The user found that too slow. v5 uses somewhat more power instead; how much has not been measured. The 5 V of servo port S3 cannot be switched by the firmware, so the camera cannot simply lose its power.
- On a computer's USB port the camera stays awake, or the port would vanish.
- To see what standby uses, charge the robot, leave it in standby for an hour and look at the battery of that entry under **Telemetry**. The percentage comes from the voltage and falls unevenly. For storage, use the shield's power switch: only that ends all consumption.

On the link, the server sends the robot `Z|seq|1` for standby and `Z|seq|0` for the end, also after each connection, and every report then leaves all readings empty. The robot takes 25 s of silence instead of 3 s for a lost server meanwhile. The camera gets `Z|seq|seconds` every five seconds, answers with its note and sends no pictures until the next `C`; Rasta Cam v4 closed the connection and slept for that long instead.

## Program updates

New versions go onto the robot with mBlock: choose **Update robot program**, then upload the file in Upload mode. The pairing stays. The card shows when a newer version is ready.

Versions 22 to 26 could also receive a newer version over Wi-Fi. It never worked on the CyberPi: versions 23 and 25 restarted the robot over and over, and version 26 did not take the place of the uploaded program. Version 27 drops it and deletes the files it left on the robot.

## How the Wi-Fi password is kept

The server stores the network with AES-256-GCM in its SQLite database. The key is in the separate file `secret.key` in the data directory, readable only by the server's user. A copy of the database alone reveals nothing; a copy of the whole data directory holds both, so protect backups. Only administrators can read the password back, and only the program builder asks for it. It crosses the network when you save it and when you create a program: open the panel over HTTPS or on the server itself if you do not trust the network. If `secret.key` is lost, enter the network again.

## How the link is protected

MicroPython 1.11 on the CyberPi cannot verify TLS certificates, so the link does not rely on TLS. Instead both sides prove a shared 256-bit key with HMAC-SHA256 and fresh random nonces when the connection opens. Later frames carry a sequence number but no signature, and a repeated or reordered frame closes the connection. Up to link 1 every frame was signed, but on the CyberPi one HMAC-SHA256 took a large part of each loop turn, so the robot could not keep up with driving. Since link 2 the session relies on the authenticated TCP connection: a device on the same network that can tamper with that connection could send commands or fake readings. The robot's own stops still apply. The server also closes a session that sends no report within 5 s of the handshake or then stays silent for 3 s; the robot stops its motors after 3 s without a frame from the server. The invitation token never crosses the network: the robot proves knowledge of its hash. Traffic is readable on the network, so keep the link on a trusted private LAN.

Pairing over Wi-Fi has no invitation, so both sides agree on a key with X25519 instead. After a refusal the robot sends `JOIN|2|commitment|firmware|capabilities`, where the commitment is the SHA-256 of `robos-join|` and its fresh public key. The server answers `KEY|public key`, and only then does the robot open its commitment with `OPEN|public key`. Both derive the link key from the shared secret and a six-digit code from the two public keys. Because of the commitment, somebody in the middle gets one guess in a million at matching codes and cannot search for a pair that fits. Button B sends `YES|proof`; after the administrator's approval of that same code the server answers `OK|id|proof`, and the robot stores the key and connects again as usual. A request ends after 120 s.

The camera uses the same port on a connection of its own and has its own key, so it can never drive. It opens with `CAMNEW|2|id|nonce|firmware` for a fresh invitation or `CAM|2|id|nonce|firmware` with its stored key. The server answers `CHAL|nonce`, the camera `PROOF|…` and the server `OK|id|…`, as for the robot, with the labels `cam-enroll`, `cam-auth` and `cam-ready`. Then the camera sends packets of one letter, a length in three bytes and the content: `F` for a JPEG of at most 512 KB and `I` for a note such as `rssi=-58 up=120`. The server sends `C|seq|fhd, hd or vga|flip|clock divider|rate` on each change and once a second; after 5 s without it the camera connects again. `S|seq|record|delete oldest|rate|clock` sets the recording to the card and `X|seq` formats a card that cannot be read; the camera adds the card's state, sizes in MB and number of files to its notes. **The pictures are not encrypted between camera and server**: someone who can capture traffic on your network can see them.

Wire format: [apps/api/src/link.ts](../apps/api/src/link.ts), [firmware/cyberpi/robot.py](../firmware/cyberpi/robot.py), [firmware/cyberpi-native/src/link.h](../firmware/cyberpi-native/src/link.h) and, for the camera, [firmware/cams3/src/cam.h](../firmware/cams3/src/cam.h).

## Troubleshooting

| Robot screen, LEDs or USB console                       | Meaning                                                                                                                                                                                                                                                   |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Amber LEDs, USB console `RobOS offline wifi`            | Wrong Wi-Fi name or password, or a 5 GHz-only network. The CyberPi needs 2.4 GHz.                                                                                                                                                                         |
| Amber LEDs, `RobOS offline` with a timeout or `Errno`   | The server address or port is wrong, the server is not running or a firewall blocks 4110.                                                                                                                                                                 |
| `Not paired` and `denied`                               | The invitation expired or was used, or the robot was unpaired. Create a new program.                                                                                                                                                                      |
| Red LEDs                                                | Button A was pressed. Press B.                                                                                                                                                                                                                            |
| Only one eye of the distance sensor lights              | The robot runs a program from before version 15. Choose **Update robot program**.                                                                                                                                                                         |
| The CyberPi LEDs stay green                             | The robot runs a program from before version 16, which takes no LED colour. Choose **Update robot program**.                                                                                                                                              |
| The fill light under the robot stays dark               | The robot runs a program from before version 24, or the quad RGB sensor's cable is loose. Check the USB console for `RobOS line`.                                                                                                                         |
| The CyberPi restarts over and over after a Wi-Fi update | Upload version 27 or later with mBlock. Versions 22 to 26 could install a newer version over Wi-Fi, which crashed.                                                                                                                                        |
| The round trip stays above 400 ms                       | Weak Wi-Fi or a slow robot loop. Bring the robot nearer the access point, compare with an ICMP ping to the robot and check `gap` in **Robot loop**.                                                                                                       |
| **Obstacle detected** on every forward command          | The distance on the Pilot video is below the **Stop distance** set on **Pilot** (20 cm by default) or the robot's own 12 cm. Point the sensor at open space. The sensor's blue eyes light up when the program starts; if they stay dark, check its cable. |

The mBot2 card on **Robot connection** shows **Local IP**, the robot's address on the LAN (the last known one while it is offline), for example to ping it, and **Robot loop**, the robot's own note for about the last five seconds: `up` (seconds since the program started; a small value after a disconnect means the robot restarted), `boot` (from Rasta v4: why it last started; 1 power, 3 restart, 4 crash, 5 to 7 watchdog, 9 low voltage), `last` (why the robot ended its previous session), `n` (loop turns), `sh` (strongest shake strength, to tune the knock threshold), `gap` (longest loop turn), `win` (length of the window), then the total time spent reading the link (`rx`), sending (`tx`), in CyberPi calls (`io`, with the slowest in `max`) and in motor calls (`mo`). Times are in milliseconds. Whatever remains of `win` went to the program's own work or to other threads. The program prints the same note on the USB console. At start it also prints one `RobOS check` line: the clock, free memory, the milliseconds a busy loop lost in half a second and its turns (`spin`, how fast the interpreter runs), and the microseconds of one SHA-256, one HMAC and one hand-off of the interpreter lock. **Last disconnect** gives the server's reason: `silent` (no report in time), `rejected …` (a frame failed its check), `closed` (the robot closed the link) or `unpaired`. When the robot runs an older program than the panel hands out, the card says so; choose **Update robot program**.

While a program runs in Upload mode, each CyberPi call can take tens to hundreds of milliseconds. The robot therefore makes at most one call per loop turn and reads the link between any two of them, without waiting for it. The call goes to the task furthest behind its period: the buttons (150 ms), the range ahead (100 ms while driving forward, 300 ms otherwise) or the next single value of the sensor sweep, the battery first. On a slow loop each still gets its share. The panel repeats a held drive command about every 60 ms; the robot applies the newest waiting command as soon as it is read and calls the motors only when the power changes. A full sweep of the sensors takes a few seconds.

The round trip on the robot card and in the header is the median of the last five pings, so a single stall does not swing it. The server pings at most once a second and right after a robot report: the ping then also acknowledges the report at once, and the robot's network stack, which holds a new packet back until its last one is acknowledged, sends the reply without waiting for a delayed acknowledgement. The figure covers the Wi-Fi hop both ways, the wait for the robot's next loop turn, the CyberPi call made in that turn and the reply. On the CyberPi's ESP32 the Wi-Fi hop alone swings between a few and about 280 ms, as the radio sleeps between the access point's beacons and each packet to the robot waits for it to wake; an ICMP ping from the server shows this part on its own, since it never reaches the robot program. A loop turn in Upload mode takes 60 to 100 ms, now and then about 300 ms, and each send about 25 ms. Over Wi-Fi to a MicroPython robot the round trip is therefore tens to a few hundred milliseconds, never 1–2 ms. A drive command waits for no reply: it needs the Wi-Fi hop one way and the next loop turn, so it reaches the wheels sooner than the round trip suggests. Version 20 showed that reading the sensors does not slow the loop and that MicroPython 1.11 cannot switch off the holding back of small packets. At start, version 21 prints `RobOS radio network=… wlan=… wifi=… board=…`: the names the firmware offers for Wi-Fi, from which a switch to keep the radio awake could be chosen. It only lists them. On the access point, a DTIM interval of 1 on the 2.4 GHz network, where the setting exists, shortens the robot's sleep.

Version 8 on the robot made only about three loop turns a second, The buttons, due every 150 ms, took every turn, so the range and the battery were never read: the panel showed no distance and treated the unknown battery as empty. Version 9 showed why: 5 turns in 3.6 s, of which only 0.4 s went to reading, sending and CyberPi or motor calls. The program runs in its own thread while the firmware's `>>>` prompt waits for USB input in another. MicroPython 1.11 hands the interpreter lock between threads every few dozen bytecodes, and the waiting prompt keeps it for whole 10 ms ticks. Version 10 therefore ran its loop through MicroPython's scheduler, which never switches threads. The loop stayed as slow, so most of the time goes elsewhere, and the scheduled loop may have kept mBlock from uploading the next program. Version 12 starts directly again and measures at start where the time goes. Version 14 stopped signing every frame, which made driving smooth. Version 15 lights both eyes, sets the lights from the panel and reports obstacle stops and knocks. Version 16 also sets the CyberPi's LEDs and tries both names of the fill light calls. Version 17 stops reading the line sensor while the fill light is on, since each line reading took the light over again, and shows the status or a text from the panel on the screen. The fill light still stayed dark, although `set_led` returned without error. Makeblock's article [About Quad RGB Sensor](https://support.makeblock.com/hc/en-us/articles/12545566572695-About-Quad-RGB-Sensor) calls it the fill light of line following and offers only red, green and blue (block _sets fill light color of line-following to_). Version 18, a one-off diagnosis, tried five ways before connecting: `set_led` alone, `set_led_color` with line readings, `set_led_color` with deviation readings, colour readings and `set_led` with grey readings. The sensor answered every reading, yet none lit the fill light, so version 19 leaves it out, reads the line sensor again at all times and takes `L|seq|brightness|rrggbb`. Version 20 measured at start how much the sensor readings slow its loop (they do not) and tried to switch off the network stack's holding back of small packets, which the firmware does not offer. Version 21 drops both checks and lists the firmware's Wi-Fi names instead. The fill light had stayed dark because the sensor's cable had come loose from its socket: once the user plugged it back in, the light worked, and version 24 takes the fill light again. After an upload, if the USB console or the Hardware card still shows the old version, switch the robot off, unplug USB, wait a few seconds and switch it on again: the firmware puts an uploaded program in place when it restarts.

---

# mBot2'yi uzaktan sürmek

[English](#remote-driving-the-mbot2)

Gerçek mBot2 **robot bağlantısı** üzerinden sürülür. CyberPi Wi-Fi ağınıza katılır ve RobOS panelini sunan bilgisayara kendisi bağlanır. Bu bilgisayar aynı ağdaki sürekli açık herhangi bir makine olabilir: geliştirme yaptığınız Mac, bir Raspberry Pi veya küçük bir sunucu. Robot dışarıdan bağlantı kabul etmez.

## 1. Sunucuyu hazırlayın

İlk kez mi kuruyorsunuz? [Kurulum rehberi](../INSTALLATION.md#kurulum) bütün adımları sırayla anlatır.

**Raspberry Pi'de veya herhangi bir 64 bit Linux sunucuda tek komut.** Bir [Tailscale](https://tailscale.com) hesabı gerekir; panel böylece tailnet içindeki kendi cihazlarınızdan HTTPS ile açılır ve tarayıcılar gamepad'i de kullanabilir.

```sh
curl -fsSL https://github.com/goktugcy/robos/releases/latest/download/install.sh | sudo bash
```

Kurulum betiği eksikse Docker'ı ve Tailscale'i kurar, sunucuyu Tailscale'e bağlamanız için bir bağlantı gösterir, sürümü indirir, imajını çeker, robot bağlantısı için sunucunun yerel ağ adresini ve Tailscale HTTPS adresini `/opt/robos/.env` dosyasına yazar, paneli başlatır ve panel adresiyle ilk yönetici için kurulum anahtarını yazdırır. Panel yalnızca sunucunun loopback'inde kalır; robot bağlantısı yerel ağ adresini dinler. Sürüş yapacağınız bilgisayara veya telefona da Tailscale kurun ve yazdırılan `https://….ts.net` adresini açın. Yükseltmek için komutu yeniden çalıştırın; veriler korunur. `sudo bash` yerine `sudo ROBOS_TAILSCALE=0 bash` Tailscale'i atlar ve paneli yalnızca sunucuda tutar; `ROBOS_LAN_IP` robot bağlantısının adresini, `ROBOS_VERSION` bir sürümü seçer. Sunucunun adresini modemde sabitleyin.

**Doğrudan çalıştırma (`pnpm dev` veya `pnpm start`).** Bağlantı tüm arayüzlerde 4110 portunu dinler. Portu değiştirmek için `ROBOS_ROBOT_PORT`, kapatmak için `ROBOS_ROBOT_PORT=0`, tek bir adrese bağlamak için `ROBOS_ROBOT_HOST` kullanın. macOS güvenlik duvarı sorarsa `node` için gelen bağlantılara izin verin.

**Compose.** Bağlantı portu varsayılan olarak yalnızca loopback'e açılır. Robotun erişebilmesi için `.env` dosyasında sunucunun yerel ağ adresini ve panelin önereceği adresi girin:

```sh
ROBOS_ROBOT_BIND=192.168.1.20
ROBOS_ROBOT_ADDRESS=192.168.1.20
```

Sunucuya sabit adres veya DHCP rezervasyonu verin. 4110 portunu internete asla yönlendirmeyin.

## 2. Robotu eşleştirin

CyberPi için iki program vardır. **RobOS Rasta** bu projenin kendi yazılımıdır ve Makeblock'un CyberOS'unun yerine geçer. Daha hızlı yanıt verir ve sesli iletişim ekler; CyberOS geri yüklenene kadar mBlock ve Makeblock uygulaması çalışmaz. `robot.py` ise CyberOS üzerinde çalışır ve onu silmez, ama sesli iletişimi yoktur ve mBlock ile yüklenir.

İkisi için de önce yönetici olarak girin, **Robot bağlantısı** sayfasını açın, **Robotun Wi-Fi ağı** kartına ağın adını ve şifresini bir kez girip **Kaydet**'e basın. Sunucu bunları şifreli saklar. Kayıtlı ağı **Değiştir** ve **Unut** ile yönetirsiniz.

### RobOS Rasta: panelden USB ile

Bilgisayarda Chrome veya Edge gerekir; panel HTTPS ile (Tailscale adresi) ya da sunucunun kendisinde (`localhost`) açılmalıdır. Telefonlar ve Safari USB portuna erişemez.

1. Robotu tekerlekleri havada olacak şekilde bir desteğe koyun, CyberPi'yi bu bilgisayara USB ile bağlayın, mBlock ve mLink'i kapatın; portu onlar tutar.
2. Sunucu adresini kontrol edin, **USB ile kur** kartında **CyberPi'yi bağla**'ya basın ve tarayıcının listesinden portu seçin. Panel kartta ne yüklü olduğunu gösterir.
3. Makeblock yazılımı olan bir kartta **Yedekle ve RobOS'u kur**'a basın. Panel önce 8 MB belleğin tamamını sunucuya kopyalar; bu yaklaşık yedi dakika sürer ve kopya sunucuya ulaşmadan hiçbir şey silinmez. Sonra RobOS'u kurar; Wi-Fi ağını, sunucu adresini ve daveti gönderir. Sayfayı kapatmayın, kabloyu çıkarmayın.
4. CyberPi yeniden başlar ve panelde **Çevrimiçi** görünür.

RobOS yüklü bir kartta aynı kartta üç seçenek vardır: ağı ve eşleşmeyi koruyarak güncelleyen **Bu sürümü yükle**, **Ağ ve sunucu bilgisini gönder** ve **Sıfırdan kur**. Sıfırdan kurulum eski eşleşmeyi kaldırır, çünkü robotun anahtarı eski programla silinir. Yazılım sunucuyla birlikte gelir: yeni panel sürümü yeni yazılımı getirir, ama yazılım robota kendiliğinden ya da Wi-Fi üzerinden yüklenmez.

### Makeblock yedekleri

**Makeblock yedekleri** kartı sunucudaki en fazla beş kopyayı tarihi ve kartın adresiyle listeler. Kopyada kartta kayıtlı Wi-Fi şifresi bulunur; bu yüzden sunucu onu şifreli saklar ve yalnızca yöneticiler indirebilir, silebilir veya geri yükleyebilir. `flash.py` ile alınmış bir yedeği dosyadan ekleyebilirsiniz. **Geri yükle**, kopyayı USB ile bağlı karta aynen yazar. Bundan sonra robotta RobOS yoktur: RobOS'u yeniden kurana ya da mBlock ile `robot.py` yükleyene kadar panelden sürüş, sesli iletişim ve sensör değerleri çalışmaz. Bir yedeği yalnızca alındığı karta geri yükleyin.

### Wi-Fi ile yeniden eşleştirme

RobOS Rasta çalıştıran, ağı ve bu sunucuyu bilen bir robot kablosuz eşleştirilebilir; örneğin panelde eşleşmesi kaldırıldıktan sonra. Yeni bir kart ağı henüz bilmediği için bir kez USB ister.

1. Robot altı haneli bir kod gösterir; **Robot bağlantısı** sayfasındaki **Wi-Fi ile eşleştir** kartında aynı kod görünür.
2. Kodları karşılaştırın. Aynıysa robotta **B** tuşuna basın ve panelde onaylayın. İki dakika içinde ikisi de gerekir.

Kodlar farklıysa ağda başka bir cihaz araya girmiş olabilir: onaylamayın. Eşleşmiş bir robot varken sunucu bu istekleri reddeder.

### CyberOS üzerinde robot.py: mBlock ile

1. **mBlock için robot programı** kartında sunucu adresini kontrol edin (panel sunucunun yerel ağ adreslerini listeler), **Robot programını oluştur**'a basın ve `robot.py` dosyasını indirin. Dosyada Wi-Fi şifresi vardır: kimseyle paylaşmayın ve işiniz bitince silin.
2. mBlock'ta CyberPi, **Python** ve **Yükle (Upload)** modunu seçin. Kodu `robot.py` ile değiştirip beş dakika içinde yükleyin. Bu, CyberPi'deki `sensors.py` gibi mevcut programın yerini alır.
3. Robot ekranında sırasıyla `Wi-Fi`, `Connecting` ve `RobOS online` görünür. Panelde yazılım sürümü ve gidiş dönüş süresiyle **Çevrimiçi** görünür.

Davet tek kullanımlıktır. Robot bağlantı anahtarını `/flash/robos_link.txt` dosyasında saklar ve her açılışta yeniden bağlanır. Programın yeni sürümü için **Robot programını güncelle**'yi kullanın: robotun kimliği korunur, kayıtlı anahtar geçerli kalır ve yeniden eşleştirme gerekmez. Bkz. [Program güncelleme](#program-güncelleme). Sıfırdan eşleştirmek için paneldeki eşleşmeyi kaldırıp yeni program yükleyin.

CyberPi konsolunu yeniden çizmek saniyeler sürebilir ve diğer CyberPi çağrılarını bekletir; bu yüzden oturum sırasında ekran yalnızca [Ekran](#ekran) bölümünde anlatıldığı gibi değişir. Durumu LED'ler gösterir: bağlanırken mavi; çevrimiçiyken **Işık, ses ve ekran → CyberPi LED'leri**'nde seçilen renk (sunucu gönderene kadar yeşil); A tuşundan sonra B'ye basılana kadar kırmızı; kopmadan sonra turuncu.

## 3. İlk sürüş: tekerlekler havada

1. Robotu tekerlekleri serbestçe dönecek şekilde bir desteğe koyun. Eliniz güç anahtarının yakınında olsun.
2. **Sürüş** sayfasını açın. Robot bağlı görünmelidir. Yöneticiler ve pilotlar sürebilir, aynı anda tek kişi.
3. **Sürüşü başlat**'a basın ve **W** tuşuna kısa basın. İki teker de ileri dönmelidir.
4. Bir teker geri dönüyorsa `robot.py` dosyasının başındaki `LEFT_SIGN` veya `RIGHT_SIGN` değerini değiştirip yeniden yükleyin. Varsayılan değer, pozitif gücün mili saat yönünün tersine çevirdiğini söyleyen Makeblock belgesine dayanır ve bu robotta henüz doğrulanmadı.
5. Tuşu bırakınca tekerlerin durduğunu, CyberPi'deki **A** tuşunun robotu durdurduğunu ve **B**'nin kilidi açtığını kontrol edin.

Ancak bundan sonra robotu yere koyup düşük hızla başlayın.

## Kamerayı bağlayın

M5Stack [Unit CamS3-5MP (U174-B)](https://docs.m5stack.com/en/unit/Unit_CamS3-5MP) panelin ön kamerası olur. Wi-Fi'a kendi başına bağlanır; robottan yalnızca güç alır. Kurulum, eşleştirme ve görüntü gerçek kamerada çalışıyor; robotun S3 portundan besleme de çalışıyor. SD kart ve kamera açıkken uzun sürüş henüz denenmedi.

### USB ile kurma ve eşleştirme

CyberPi'de olduğu gibi Chrome veya Edge ve kayıtlı **Robotun Wi-Fi ağı** (2.4 GHz) gerekir. Bu adımlarda kamera robotun beslemesine bağlı olmasın.

1. Kamera takılı değilken **G0** ve **GND** pinlerini kutudan çıkan jumper kablolardan biriyle birleştirin. Bu, çipin yükleyicisini başlatır ve yalnızca ilk kurulumda gerekir.
2. Kamerayı kutusundaki USB-C adaptörüyle bilgisayara takın. **Robot bağlantısı → Kamera** kartında **Kamera yazılımını kur**'a basın ve portu seçin; adı genellikle _USB JTAG/serial debug unit_ olur. Bu işlem M5Stack yazılımının yerine geçer. Panel onu yedeklemez; M5Stack aynı yazılımı M5Burner'da sunar.
3. Kamerayı çıkarın, jumper kabloyu sökün, yeniden takın ve **Kamerayı eşleştir**'e basın. Panel ağı, sunucu adresini ve daveti gönderir. Kameranın LED'i yanar; görüntü **Genel bakış**, **Sürüş** ve **Kamera** sayfalarında görünür.

**USB ile güncelle** yeni sürümü kurar, ağı ve eşleşmeyi korur. Başka bir Wi-Fi ağı için eşleşmeyi kaldırıp USB ile yeniden eşleştirin. Fabrika yazılımını ev ağınıza bağlamayın: [DigiKey'in bir kılavuzuna](https://forum.digikey.com/t/unit-cams3-5mp/59402) göre kapatılmadıkça görüntüleri M5Stack'in bulutuna yükler.

### Servo S3 portundan besleme

mBot2 Shield'den kameraya yalnızca iki kablo gider; görüntü Wi-Fi ile taşındığı için portun sinyal pini boş kalır. İki erkek-dişi jumper yeter: dişi uçlar S3'e, erkek uçlar kameranın arkasındaki iki siyah sıraya girer. Kamerayı lens aşağıda, kart yuvası size doğru olacak şekilde tutun.

| Servo portu S3 | Kameranın arkası                     | Veya Grove kablosu |
| -------------- | ------------------------------------ | ------------------ |
| 5 V            | Sağ sıra, en alt delik, **5V** yazan | Kırmızı            |
| GND            | Sol sıra, en alt delik, **G** yazan  | Siyah              |
| Sinyal         | Bağlanmaz                            | Bağlanmaz          |

- 5 V'u **5V**'un üstündeki **G43** deliğine asla takmayın, kamera bozulabilir. **G**'nin üstündeki **G0** boş kalsın, yoksa kamera RobOS yerine yükleyiciyi başlatır.

- Kabloları takarken robot kapalı olsun.
- **Önce kendi kartınızda S3 pinlerinin sırasını** baskıdan veya multimetreyle doğrulayın. Okuyabildiğimiz Makeblock belgelerinde bu sıra yazmıyor. Ters kablo kamerayı bozabilir. Projenin robotunda 25 Aralık 2026'da ölçülen: orta pin 5,02 V, dıştaki ikisi sinyal ve GND. Hangi dış pinin GND olduğu baktığınız yöne göre değişir; bu yüzden kabloların ucunda ölçün.
- Kamerayı takmadan önce 5 V ile GND arasını ölçün: yaklaşık 5 V olmalı, 5,5 V'u asla geçmemeli. Robot açılır açılmaz portta gerilim olup olmadığına da bakın; bu da belgelenmemiş.
- **USB ile S3'ü asla aynı anda bağlamayın.** İkisi de aynı 5 V hattını besler.
- Kameranın çektiği akım yayımlanmamış. Kamera ya da motorlar çalışınca robot yeniden başlıyorsa kameraya ayrı bir besleme verin.

### Görüntü ve Wi-Fi

**Kamera** sayfası sinyali, görüntü boyutunu ve ölçülen kare hızını gösterir. Yönetici burada boyutu seçebilir: sürüş için 1280 × 720, en akıcı görüntü için 640 × 480, en net görüntü için 1920 × 1080 (daha dar alan, yaklaşık iki buçuk kat veri, saniyede en çok 11 kare). **Ortam ışığı** pozlamayı belirler: varsayılan **Ev içi** saniyede yaklaşık 17, **Loş oda** 11, **Karanlık** 8 kare verir. **Gün ışığı** en akıcıdır (1280 × 720'de yaklaşık 20, 640 × 480'de 30 kare), ama kapalı yerde karanlık ve mor görünür. Lensin odağı sabittir. Yönetici ayrıca ters monte edilmiş kamera için görüntüyü çevirebilir. En yüksek kare hızı güç moduna bağlıdır: Dengeli modda saniyede 15, Performans modunda en çok 30 kare. Sunucudaki kayıtlar en çok 15, sürekli kayıtlar 8 kare tutar. Kimse izlemiyor, kaydetmiyor veya analiz etmiyorsa kamera saniyede bir kare gönderir; böylece Wi-Fi sürüşe kalır. Kamera açıkken sürüş ağırlaşırsa küçük görüntüyü veya düşük kare hızını seçin.

### Sunucuya kayıt

**Kamera → Sunucuya sürekli kayıt** panel kapalıyken de durmadan kaydeder; kamera veya sunucu gidip gelirse kendiliğinden devam eder. Onar dakikalık dosyalar **Kayıtlar** bölümüne düşer, oradan izlenir ve indirilir. **Alan dolunca** en eski sürekli kayıt silinir ya da kayıt durur; tek seferlik kayıtlar yer açmak için silinmez. Sınır, `ROBOS_QUOTA_MB` ile değiştirilmedikçe 2 GB'tır ve dosyalar 14 gün sonra silinir. Görüntünün üstündeki kırmızı düğme tek seferlik kayıt yapar; sürekli kayıt açıkken onu durdurur. Otomasyonun başlattığı kayıt ayrı dosyaya yazılır, ardından sürekli kayıt devam eder. Sürekli kayıtta kamera hep güç modunun tam hızında yayın yapar, yani Wi-Fi boş kalmaz; SD kart Wi-Fi kullanmaz. İkisi aynı anda çalışabilir.

### Kameranın SD kartına kayıt

microSD kartı kameraya güç yokken takın. **Kamera → SD kart → SD karta kayıt yap** ile başlayan kayıt için sürücü, açık panel veya Wi-Fi gerekmez. Kamerada güç olduğu sürece devam eder. Kamera ayarı hatırlar ve yeniden başlayınca kayda kendiliğinden döner. Güç S3'ten geliyorsa bu, robot açık olduğu sürece demektir. **Gerçek kartla henüz denenmedi.**

- **Kart dolunca** ya en eski kayıt silinip devam edilir ya da kayıt durur ve etkinlik günlüğüne yazılır. Yalnızca kameranın kendi klasöründeki kayıtlar silinir, diğer dosyalara dokunulmaz.
- **Karta saniyede kare** 1, 2, 5 veya 10 olabilir. Boyut, kalite ve yön canlı görüntüyle aynıdır.
- Kayıtlar `robos` klasöründe `00000001.avi` gibi adlarla, beşer dakikalık ve sessiz Motion JPEG dosyalarıdır. İzlemek için kaydı durdurun, kartı çıkarın ve bilgisayarda örneğin VLC ile açın. Panel bunları oynatmaz ve indirmez. Güç kesilirse açık dosyanın yaklaşık son beş saniyesi kaybolur.
- Dosya tarihleri sunucunun saatinden ve saat diliminden gelir. Kamera açıldığından beri sunucuya bağlanmadıysa tarihler yanlış olur.
- Kart FAT32 olmalıdır. 64 GB ve üzeri kartlar genellikle exFAT gelir; panel o zaman **Kartı biçimlendir** seçeneğini gösterir. Bu, karttaki her şeyi siler.
- Kayıtlar şifreli değildir, kartı alan izleyebilir. Eşleşme kaldırılınca kamera sunucuya ulaştığı anda kaydı bitirir.

Yavaş ağda görüntü gecikmez, kare atlanır: kamera hep en yeni kareyi gönderir, sunucu da yalnızca onu tutar.

## Güvenlik

| Nerede | Durdurma koşulu                                                                                                                                                          |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Robot  | 300 ms sürüş komutu gelmemesi, 3 sn sunucudan mesaj gelmemesi, bağlantının kopması, önde 12 cm içinde engel, A tuşu (B açar). Açılışta ve beklemede hareket yok. Güç en fazla %60.    |
| Sunucu | Sürüş kirası ve canlılık sinyali, komut süresi, acil durdurma, askıya alan güç modları, engel eşiği, %1 ve altı pil, 3,5 sn'den eski telemetri, eşleşmenin kaldırılması. |

İstenen her hareket %15 motor gücünden başlar; bunun altında mBot2'nin tekerleri robotu yürütmez. Güç, güç profilindeki hız sınırına kadar çıkar; bu sınır yüzde olarak kullanılır ve en fazla %60'tır. Böylece hassas modda, yarım hızda tam itilen çubuk robotu yine yavaşça yürütür. Sınır, kalibre edilmiş bir cm/sn hızı değildir.

## Işıklar ve çarpmalar

Program başlarken mesafe sensörünün iki gözü de yanar. Her gözde dört mavi LED vardır; Makeblock'un API'si yalnızca parlaklıklarını ayarlar, renklerini değil. **Işık, ses ve ekran → mBot2 ışıkları** gözlerin parlaklığını, **Işık, ses ve ekran → CyberPi LED'leri** CyberPi'nin beş LED'inin rengini ayarlar. Sunucu kayıtlı seçimi robot her bağlandığında ve seçim değiştiğinde `L|sıra|parlaklık|rrggbb|alt` mesajıyla gönderir. Eko ve Bekleme gibi aydınlatmanın kapalı olduğu güç modları bunları söndürür. 24. sürümden itibaren **Işık, ses ve ekran → mBot2 ışıkları** robotun altındaki, dörtlü RGB çizgi sensöründeki dolgu ışığını da ayarlar: kapalı, kırmızı, yeşil ya da mavi; Makeblock bu ışık için bu renkleri belgeler. Robot `set_led(renk, 1)` ya da `off_led(1)` çağrısını, yoksa eski adlarla `set_led_color` ve `close_led` çağrısını yapar ve çağrıyı USB konsoluna yazar. Her çizgi okuması ışığın kontrolünü yeniden aldığı için robot, dolgu ışığı yanarken çizgi sensörünü okumaz. 19–23. sürümler bu alan olmadan `L|sıra|parlaklık|rrggbb` alır. 15–18. sürümler renkten önce bir dolgu ışığı alanı alıyordu; sunucu bunu `off` olarak gönderir. 15. sürüm renk almaz; daha eski programlar, reddedecekleri ışık mesajlarını hiç almaz.

Robot ileri giderken bir engelin önünde durduğunda ya da bir darbe hissettiğinde sürücünün kumandası titrer: robot ne kadar hızlı gidiyorsa ve darbe ne kadar sertse titreşim o kadar güçlü ve uzun olur. Sunucu kendi engel eşiğindeki durmaları kaydeder. Robot kendi 12 cm durmalarını ve darbeleri `H|sıra|tür|güç|sarsıntı` mesajıyla bildirir; `tür` `obstacle` veya `bump` olur. Tekerler dönerken ve durduktan sonraki 0,8 sn boyunca CyberPi'nin sarsıntı gücünü (0–100) 120 ms'de bir okur, 30 ve üzerini en fazla 0,4 sn'de bir darbe olarak bildirir. Hemen ardından gelen bir durma veya darbe ancak daha sertse sayılır. **Sürüş → Oyun kumandası → Çarpmalarda titret** titreşimi kapatır, **Titreşimi dene** dener. Kumandanın titreyip titreyemeyeceği tarayıcıya bağlıdır: karttaki **Titreşim desteği** tarayıcının bildirdiğini gösterir.

## Ekran

**Işık, ses ve ekran → CyberPi ekranı**, robot programının 17. sürümünden itibaren CyberPi ekranında oturum boyunca ne görüneceğini seçer: **Bağlantı ve şarj** (`RobOS online`, 5'in katına yuvarlanmış pil, güç modu ve düğme yardımı), **Metin** (ekran metni; en fazla 80 karakter, 16 karakterlik satırlarla) veya **Hiçbir şey**. Sunucu satırları `W|sıra|mod|satır~satır` mesajıyla gönderir. Bağlantı yalnızca yazdırılabilir ASCII taşır; bu yüzden Türkçe harfler aksansız gösterilir (`dünya` → `dunya`). Yeniden çizim robotu saniyelerce bekletebildiği için robot yalnızca tekerler dururken, son hareketten iki saniye sonra çizer. Sunucu da pil gibi durum satırlarındaki değişiklikleri en fazla dakikada bir gönderir. Mod veya metin değişikliği hemen gider. Durum modunda bağlantı koparsa robot `RobOS offline` ve nedenini gösterir. Ekran parlaklığı olmayan güç modları ekranı boş bırakır. Her çizim USB konsoluna `RobOS screen <mod> <ms> ms` yazar.

## Ses

Robot programının 23. sürümünden itibaren robot CyberPi'nin hoparlöründen ses çalar. **Işık, ses ve ekran** sayfasındaki **Hoparlör** kartı Makeblock'un hazır seslerinden birini (`hello`, `wow` ya da `level-up` gibi) veya kısa bir 880 Hz bip çalar. Ses çalmayı yalnızca yöneticiler başlatabilir. Sunucu `A|seq|sound|ad|ses` ya da `A|seq|tone|hertz|ses` gönderir; ses seviyesi **Hoparlör sesi** ayarından gelir. Ayar 0 ise ya da güç modunda ses kapalıysa sunucu hiçbir şey göndermez. Robot ses seviyesini yalnızca değiştiğinde ayarlar. `cyberpi.audio.play(ad)` ya da `cyberpi.audio.play_tone(hertz, 0.2)` çağrısını döngü adımı başına bir çağrı olarak yapar ve yalnızca tekerlekler dururken çalar. Bekleyen bir sesin yerini daha yeni bir ses alır. Makeblock, `play_until` çağrısının ses bitene kadar beklediğini yazar; buradan `play` çağrısının beklemediği anlaşılır. `play_tone` çağrısının bekleyip beklemediği belirtilmemiştir. Adında boşluk olan hazır sesler listeye alınmadı. Kullanıcı seslerin 24. sürümle robotta çaldığını doğruladı.

### Sesli iletişim

RobOS'un kendi CyberPi yazılımı [RobOS Rasta v1](../firmware/cyberpi-native/README.md) ile **Sürüş** ve **Sensörler** sayfalarında pilotlar ve yöneticiler için **Sesli iletişim** kartı vardır. **Robotu dinle** robotun mikrofonunu tarayıcıda çalar; aynı anda birkaç kişi dinleyebilir. **Mikrofonum** sesinizi **Hoparlör sesi** seviyesinde robotun hoparlöründen verir; aynı anda bir kişi konuşabilir. İkisi de sürüş sırasında çalışır ve siz açana kadar kapalıdır. Sürerken **Mikrofonum** ve **Robotun mikrofonu** her sayfada sürüş kontrollerinin yanındadır; kumandanın tuşlarına da atanabilir (**Gamepad → Tuş atamaları**). Sürmezken bu sayfalardan ayrılınca, panel kapanınca veya bağlantı kesilince kapanır; hiçbir ses kaydedilmez. Mikrofon açıkken robotun ekranında `Microphone on` yazar; robot durdurulmuş veya reddedilmişse o durum gösterilir.

- Tarayıcılar mikrofonu yalnızca HTTPS ile veya sunucunun kendisinde (`localhost`) açılan sayfaya verir. Düz `http://192.168…` adresinde kart bunu belirtir.
- Robot konuşurken kendi mikrofonu susar, böylece kendi sesinizi duymazsınız. Sessizliğiniz gönderilmez.
- CyberOS üzerindeki `robot.py` bunu yapamaz.
- Rasta v1 ile sesiniz cızırtılı çıkar. Rasta v2 sekiz bitlik hoparlör çıkışının gürültüsünü azaltır ve ağdaki boşluklarda sesi yumuşatır. Robotta henüz dinlenmedi.

Ses kendi bağlantısını kullanır, sürüş komutlarının kanalından geçmez. Robotla sunucu arasındaki ses, bağlantının geri kalanı gibi başta doğrulanır ama şifrelenmez: yerel ağınızdaki trafiği yakalayabilen biri dinleyebilir. Mesaj biçimi yukarıdaki İngilizce bölümdedir.

## Hız

**Genel bakış** ve kamera görüntüsü, robot programının 28. sürümünden itibaren mBot2'nin hızını iki teker enkoderinden gösterir. Tekerlekler dönerken ve durduktan sonraki 0,8 saniyede robotun okuduğu her iki değerden biri bir tekerin hızıdır; böylece ek çağrı yapılmadan her tekere yaklaşık saniyede bir sıra gelir. Sunucu iki tekerin ortalamasını alır, yönü motor gücünden belirler; olduğu yerde dönüşte hız 0 m/s'dir. Dönüşüm, lastik çapını 64 mm ve `EM_get_speed` değerini dakikadaki devir sayar. Makeblock belgesi ikisini de doğrulamıyor; bu yüzden değeri bir kez ölçülmüş bir metreyle karşılaştırın. Eski programlar her tekeri yaklaşık altı saniyede bir okur; gösterge o zaman motor gücünü yüzde olarak gösterir.

## Pil ve şarj

Robot programının 29. sürümünden itibaren robot, pilin voltajını ve şarj durumunu her algılayıcı turunda bir kez `B|sıra|volt|durum` mesajıyla gönderir. Sunucu yüzdeyi voltajdan, yaygın bir lityum iyon eğrisiyle hesaplar; bu yüzden değer yaklaşıktır. CyberOS'un kendi yüzdesi kullanılmaz: pilin neredeyse boş olduğu 3,51 V'a %30 der. Yalnızca bu yüzdeyi gönderen eski programlarda sunucu her basamağı karşılık geldiği voltaj aralığının ortasına çevirir. Tekerlekler dönerken voltaj düşer; ölçümler, durduktan üç saniye sonra yeniden sayılır. Şarj sırasında ise yükselir: yüzde olduğundan fazla görünebilir ve ancak şarj devresi pilin dolduğunu bildirince %100 olur. %1 ve altında, yani yaklaşık 3,34 V'ta sürüş kapanır.

Durum (0 şarj olmuyor, 1 şarj oluyor, 2 doldu, 3 hata), firmware'in mBot2 Shield modülündeki `power_get_charge_state` çağrısından gelir. Makeblock bunu belgelemiyor; anlamlar 44.01.011 firmware'indeki adlara dayanır ve şarj kablosuyla henüz doğrulanmadı. USB konsolu her değişimde `RobOS power volts=… charge=…` yazar. Eski programlarda şarj durumu görünmez.

## Bekleme

**Güç yönetimi → Bekleme**, robot boşta beklerken içindir. CyberPi'de RobOS Rasta v4, kamerada Rasta Cam v5 ister; eski yazılım yalnızca ışıkları, sesi ve ekranı kapatır ve panel USB ile güncellemenizi söyler. **Yalnızca bilgisayarda denendi; robotta ne kadar tasarruf ettiği ölçülmedi.**

| | Beklemede |
| --- | --- |
| Kamera | Sensörü sıfırlamada tutulur, LED ve SD karta kayıt kapanır. Bağlı kalır, Wi-Fi'si sinyaller arasında uyur |
| Mesafe ve çizgi sensörü | Ölçümü durdurması söylenir, gözler ve alt ışık söner |
| Jiroskop, mikrofon, hoparlör, ışık sensörü | Kapalı ya da okunmaz |
| Ekran ve LED'ler | Kapalı. A düğmesi robotu yine durdurur ve bunu kırmızıyla gösterir |
| CyberPi | Wi-Fi sinyaller arasında uyur, 10 saniyede bir rapor verir |
| Açık kalan | Shield, 5 V beslemesi ve sensörlerin kendi elektroniği; yazılım bunları kapatamaz. Pil okunmaya devam eder |

Başka bir güç modu robotu hemen, kamerayı birkaç saniye içinde uyandırır. Beklemede hiçbir şey robotu süremez; robot da sürüş komutlarını kendisi reddeder. Güç kesilip gelirse iki kart da uyanık başlar ve sunucu onlara yeniden bildirir.

**Rasta v3 beklemede sürekli yeniden başlar**; kullanıcı bunu 27 Aralık 2026'da bildirdi. İşlemciyi yavaşlatıyordu, bu da açık Wi-Fi'nin kullandığı saati durduruyor. Rasta v4 hıza dokunmaz; sunucu da v3'lü robotu artık bu beklemeye almaz.

- Rasta Cam v4 Wi-Fi'sini de kapatıp 30 saniyede bir soruyordu, bu yüzden dönmesi yarım dakikayı buluyordu. Kullanıcı bunu çok yavaş buldu. v5 buna karşılık biraz daha çok güç kullanır; ne kadar olduğu ölçülmedi. S3 servo portunun 5 V'unu yazılım kapatamaz, bu yüzden kameranın gücü doğrudan kesilemez.
- Bilgisayarın USB portundayken kamera uyanık kalır, yoksa port kaybolurdu.
- Beklemenin ne tükettiğini görmek için robotu şarj edin, bir saat beklemede bırakın ve **Telemetri** sayfasında o kaydın piline bakın. Yüzde voltajdan hesaplanır ve eşit hızla düşmez. Uzun süre kullanmayacaksanız shield'in güç anahtarını kapatın; tüketimi tamamen yalnızca o bitirir.

## Program güncelleme

Yeni sürümler robota mBlock ile yüklenir: **Robot programını güncelle**'yi seçin, dosyayı Yükle (Upload) moduyla yükleyin. Eşleşme korunur. Yeni bir sürüm hazır olduğunda kart bunu gösterir.

Robot programının 22–26. sürümleri yeni sürümü Wi-Fi üzerinden de alabiliyordu. Bu, CyberPi'de hiç çalışmadı: 23. ve 25. sürümler robotu sürekli yeniden başlattı, 26. sürüm de yüklenen programın yerine geçemedi. 27. sürüm bu özelliği kaldırır ve robotta bıraktığı dosyaları siler.

## Wi-Fi şifresi nasıl saklanır

Sunucu ağ bilgisini SQLite veritabanında AES-256-GCM ile şifreleyerek saklar. Anahtar, veri klasöründeki ayrı `secret.key` dosyasındadır ve onu yalnızca sunucunun kullanıcısı okuyabilir. Veritabanının tek başına bir kopyası şifreyi vermez; veri klasörünün tamamında ikisi de vardır, bu yüzden yedekleri koruyun. Şifreyi yalnızca yöneticiler geri okuyabilir, panel de bunu yalnızca program oluştururken ister. Şifre, kaydederken ve program oluştururken ağdan geçer: ağa güvenmiyorsanız paneli HTTPS ile ya da doğrudan sunucuda açın. `secret.key` kaybolursa ağ bilgisini yeniden girin.

## Bağlantı nasıl korunur

CyberPi'deki MicroPython 1.11 TLS sertifikalarını doğrulayamadığı için bağlantı TLS'e güvenmez. Bunun yerine iki taraf da 256 bitlik ortak anahtarı taze rastgele değerlerle kanıtlar. Bu kanıt bağlantı açılırken HMAC-SHA256 ile bir kez yapılır. Sonraki mesajlar bir sıra numarası taşır ama imzalanmaz; tekrar gönderilen veya sırası bozulan mesaj bağlantıyı kapatır. Bağlantı 1'e kadar her mesaj imzalanıyordu, ancak CyberPi'de tek bir HMAC-SHA256 her döngü adımının büyük kısmını aldığı için robot sürüşe yetişemiyordu. Bağlantı 2'den beri oturum kimliği doğrulanmış TCP bağlantısına dayanır: aynı ağda bu bağlantıya müdahale edebilen bir cihaz komut veya sahte ölçüm gönderebilir. Robotun kendi durdurmaları geçerliliğini korur. Davet kodu ağdan hiç geçmez; robot yalnızca özetini bildiğini kanıtlar. Trafik ağda okunabilir olduğundan bağlantıyı güvenilir bir özel ağda tutun.

Wi-Fi ile eşleştirmede davet yoktur; iki taraf anahtarı X25519 ile oluşturur. Altı haneli kod iki açık anahtardan hesaplanır ve robot kendi anahtarının özetini önceden gönderir. Bu yüzden araya giren biri aynı kodu ancak milyonda bir olasılıkla tutturabilir. Kodları karşılaştırmak bu korumanın parçasıdır.

Kamera aynı portu kendi bağlantısıyla ve kendi anahtarıyla kullanır; bu yüzden robotu süremez. Kimliği başta aynı şekilde doğrulanır. **Görüntüler kamera ile sunucu arasında şifrelenmez**: ağınızdaki trafiği yakalayabilen biri onları görebilir. Mesaj biçimi yukarıdaki İngilizce bölümdedir.

## Sorun giderme

| Robot ekranı, LED'ler veya USB konsolu                        | Anlamı                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Turuncu LED, USB konsolunda `RobOS offline wifi`              | Wi-Fi adı veya şifresi yanlış ya da ağ yalnızca 5 GHz. CyberPi 2.4 GHz ister.                                                                                                                                                                             |
| Turuncu LED, zaman aşımı veya `Errno` ile `RobOS offline`     | Sunucu adresi veya portu yanlış, sunucu çalışmıyor ya da güvenlik duvarı 4110'u engelliyor.                                                                                                                                                               |
| `Not paired` ve `denied`                                      | Davetin süresi doldu veya kullanıldı ya da eşleşme kaldırıldı. Yeni program oluşturun.                                                                                                                                                                    |
| Kırmızı LED'ler                                               | A tuşuna basıldı. B'ye basın.                                                                                                                                                                                                                             |
| Mesafe sensörünün yalnızca bir gözü yanıyor                   | Robotta 15. sürümden eski bir program var. **Robot programını güncelle**'yi seçin.                                                                                                                                                                        |
| CyberPi LED'leri yeşil kalıyor                                | Robotta, LED rengini almayan 16. sürümden eski bir program var. **Robot programını güncelle**'yi seçin.                                                                                                                                                   |
| Robotun altındaki ışık yanmıyor                               | Robotta 24. sürümden eski bir program var ya da dörtlü RGB sensörün kablosu gevşek. USB konsolunda `RobOS line` satırına bakın.                                                                                                                           |
| Wi-Fi güncellemesinden sonra CyberPi sürekli yeniden başlıyor | 27. ya da daha yeni bir sürümü mBlock ile yükleyin. 22–26. sürümler yeni sürümü Wi-Fi ile kurabiliyordu ve bu sürüm çöküyordu.                                                                                                                            |
| Gidiş dönüş süresi 400 ms'nin üstünde kalıyor                 | Wi-Fi zayıf ya da robotun döngüsü yavaş. Robotu erişim noktasına yaklaştırın, robota ICMP ping atıp karşılaştırın ve **Robot döngüsü**'ndeki `gap` değerine bakın.                                                                                        |
| Her ileri komutta **Engel algılandı**                         | Sürüş videosundaki mesafe **Sürüş** sayfasındaki **Durma mesafesi** ayarının (varsayılan 20 cm) ya da robotun kendi 12 cm sınırının altında. Sensörü boş alana çevirin. Program başlarken sensörün mavi gözleri yanar; yanmıyorsa kablosunu kontrol edin. |

**Robot bağlantısı** sayfasındaki mBot2 kartı **Yerel IP** satırında robotun yerel ağdaki adresini (çevrimdışıyken son bilineni) gösterir, örneğin ping atmak için. **Robot döngüsü** satırı robotun yaklaşık son beş saniyeye ait notunu gösterir: `up` (programın başlamasından bu yana geçen saniye; kopmadan sonra küçük bir değer robotun yeniden başladığını gösterir), `boot` (Rasta v4'ten itibaren son açılışın nedeni; 1 güç, 3 yeniden başlatma, 4 çökme, 5-7 bekçi, 9 düşük voltaj), `last` (robotun önceki oturumu neden kapattığı), `n` (döngü adımı sayısı), `sh` (en güçlü sarsıntı; darbe eşiğini ayarlamak için), `gap` (en uzun döngü adımı), `win` (pencerenin uzunluğu), ardından bağlantıyı okumaya (`rx`), göndermeye (`tx`), CyberPi çağrılarına (`io`, en yavaşı `max`) ve motor çağrılarına (`mo`) harcanan toplam süre. Süreler milisaniyedir. `win`'in geri kalanı programın kendi işine ya da başka iş parçacıklarına gitmiştir. Program aynı notu USB konsoluna da yazar. Başlangıçta ayrıca tek bir `RobOS check` satırı yazar: saat hızı, boş bellek, boş bir döngünün yarım saniyede kaybettiği milisaniye ve tur sayısı (`spin`, yorumlayıcının hızı) ve bir SHA-256'nın, bir HMAC'in ve yorumlayıcı kilidinin bir kez el değiştirmesinin mikrosaniye cinsinden süresi. **Son kopma** sunucunun nedenini verir: `silent` (rapor zamanında gelmedi), `rejected …` (bir mesaj doğrulanamadı), `closed` (robot bağlantıyı kapattı) veya `unpaired`. Robot, panelin verdiğinden eski bir program çalıştırıyorsa kart bunu belirtir; **Robot programını güncelle**'yi seçin.

Program Upload modunda çalışırken her CyberPi çağrısı onlarca ila yüzlerce milisaniye sürebilir. Bu yüzden robot bir döngü adımında en fazla bir çağrı yapar ve bağlantıyı, beklemeden, her iki çağrı arasında okur. Çağrı, süresinin en çok gerisinde kalan işe gider: butonlar (150 ms), öndeki mesafe (ileri giderken 100 ms, diğer durumlarda 300 ms) ya da sensör taramasındaki sıradaki tek değer (ilk önce pil). Döngü yavaşlasa da her iş payını alır. Panel basılı tutulan sürüş komutunu yaklaşık 60 ms'de bir yineler; robot bekleyen en yeni komutu okur okumaz uygular ve motorları yalnızca güç değişince çağırır. Sensörlerin tamamı birkaç saniyede bir yenilenir.

Robot kartındaki ve üst çubuktaki gidiş dönüş süresi son beş ölçümün ortancasıdır; tek bir takılma onu oynatmaz. Sunucu en fazla saniyede bir ve bir robot raporunun hemen ardından ölçer: ölçüm mesajı raporu da hemen onaylar. Robotun ağ yığını, son paketi onaylanana dek yenisini bekletir; böylece yanıtı gecikmeli bir onayı beklemeden gönderir. Süre; Wi-Fi'nin iki yönünü, robotun bir sonraki döngü adımını beklemeyi, o adımdaki CyberPi çağrısını ve yanıtı kapsar. CyberPi'nin ESP32'sinde yalnızca Wi-Fi birkaç ms ile yaklaşık 280 ms arasında gidip gelir, çünkü radyo erişim noktasının sinyalleri arasında uyur ve robota giden her paket onun uyanmasını bekler. Sunucudan atılan bir ICMP ping'i robot programına hiç ulaşmadığı için bu payı tek başına gösterir. Upload modunda bir döngü adımı 60 ila 100 ms, arada bir 300 ms kadar sürer; her gönderim de yaklaşık 25 ms. Bu yüzden Wi-Fi üzerinden MicroPython çalıştıran bir robota gidiş dönüş onlarca ile birkaç yüz milisaniye arasındadır, hiçbir zaman 1–2 ms olmaz. Sürüş komutu yanıt beklemez: tek yönlü Wi-Fi'ye ve bir sonraki döngü adımına ihtiyaç duyar, yani tekerlere gidiş dönüş süresinin düşündürdüğünden önce ulaşır. 20. sürüm, sensör okumalarının döngüyü yavaşlatmadığını ve MicroPython 1.11'in küçük paketleri bekletmeyi kapatamadığını gösterdi. 21. sürüm başlangıçta `RobOS radio network=… wlan=… wifi=… board=…` yazar: firmware'in Wi-Fi için sunduğu adlar; radyoyu uyanık tutacak bir anahtar bunların arasından seçilebilir. Yalnızca listeler. Erişim noktasında, ayar varsa 2.4 GHz ağın DTIM aralığını 1 yapmak robotun uykusunu kısaltır.

Robottaki 8. sürüm saniyede yalnızca üç döngü adımı kadar yapabildi. 150 ms'de bir sırası gelen butonlar her adımı aldığı için mesafe ve pil hiç okunmadı: panel mesafe göstermedi ve bilinmeyen pili boş saydı. 9. sürüm nedenini gösterdi: 3,6 sn'de 5 adım; bunun yalnızca 0,4 sn'si okumaya, göndermeye, CyberPi ve motor çağrılarına gitti. Program kendi iş parçacığında çalışırken firmware'in `>>>` istemi başka bir iş parçacığında USB girişini bekler. MicroPython 1.11 yorumlayıcı kilidini birkaç düzine komutta bir iş parçacıkları arasında devreder ve bekleyen istem kilidi 10 ms'lik tikler boyunca tutar. Bu yüzden 10. sürüm döngüsünü MicroPython'un, iş parçacığı değiştirmeyen zamanlayıcısıyla çalıştırdı. Döngü yine yavaş kaldı; yani zamanın çoğu başka yere gidiyor. Zamanlanmış döngü mBlock'un yeni programı yüklemesini de engellemiş olabilir. 12. sürüm yine doğrudan başlar ve başlangıçta zamanın nereye gittiğini ölçer. 14. sürüm her mesajı imzalamayı bıraktı ve sürüş akıcı hâle geldi. 15. sürüm iki gözü de yakar, ışıkları panelden ayarlar ve engel durmalarıyla darbeleri bildirir. 16. sürüm CyberPi LED'lerini de ayarlar ve dolgu ışığı çağrılarının iki adını da dener. 17. sürüm, her çizgi okuması ışığın kontrolünü yeniden aldığı için dolgu ışığı yanarken çizgi sensörünü okumaz ve ekranda panelden gelen durumu ya da metni gösterir. Dolgu ışığı, `set_led` hatasız dönmesine rağmen yine yanmadı. Makeblock'un [About Quad RGB Sensor](https://support.makeblock.com/hc/en-us/articles/12545566572695-About-Quad-RGB-Sensor) makalesi bu ışığı çizgi takibinin dolgu ışığı olarak tanımlar ve yalnızca kırmızı, yeşil ve mavi sunar (_sets fill light color of line-following to_ bloğu). Tek seferlik bir teşhis olan 18. sürüm bağlanmadan önce beş yol denedi: yalnız `set_led`, çizgi okumalarıyla `set_led_color`, sapma okumalarıyla `set_led_color`, renk okumaları ve gri okumalarla `set_led`. Sensör her okumaya yanıt verdi ama hiçbiri dolgu ışığını yakmadı. Bu yüzden 19. sürüm onu kapsam dışı bırakır, çizgi sensörünü yeniden her zaman okur ve `L|sıra|parlaklık|rrggbb` mesajını alır. 20. sürüm sensör okumalarının döngüyü ne kadar yavaşlattığını başlangıçta ölçtü (yavaşlatmıyor) ve ağ yığınının küçük paketleri bekletmesini kapatmayı denedi; firmware buna izin vermiyor. 21. sürüm iki denetimi de kaldırır ve yerine firmware'in Wi-Fi adlarını listeler. Dolgu ışığı, sensörün kablosu yuvasından çıktığı için yanmamıştı: kullanıcı kabloyu yeniden takınca ışık çalıştı ve 24. sürüm dolgu ışığını yeniden alır. Yüklemeden sonra USB konsolu veya Donanım kartı hâlâ eski sürümü gösteriyorsa robotu kapatın, USB'yi çıkarın, birkaç saniye bekleyip yeniden açın: firmware yüklenen programı yeniden başlarken devreye alır.
