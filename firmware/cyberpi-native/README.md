# RobOS Rasta: firmware for the CyberPi

[Türkçe](#türkçe)

This replaces CyberOS, Makeblock's own firmware, on the mBot2's CyberPi. It speaks the same [robot link](../../docs/robot-link.md) as `firmware/cyberpi/robot.py`, so driving needs no change in the panel; two-way sound and pairing over Wi-Fi need a panel from release 2026.12.2. The aim is a shorter round trip: the Wi-Fi radio stays awake, and commands are read and passed to the wheels by the firmware's own tasks, with no MicroPython in between.

**Status: RobOS Rasta v1, in use since 25 December 2026.** On the link it calls itself `robot31-rasta.1`. The user paired it and drove the mBot2 with it. From a computer on the same network, a ping took 12 ms in the median, against 65 ms under CyberOS. Rasta v1 was written to the robot through the panel's own USB code. It came back online with its pairing and reports plausible readings for the battery, distance, line, gyroscope, loudness and both wheel angles. The user has not yet reported on the screen, the lights, the speaker and two-way sound. Installing from scratch, restoring CyberOS and pairing over Wi-Fi with a code have only been tested with stand-ins for the chip and the robot, not on the real board. Rasta v2 (`robot31-rasta.2`, 26 December 2026) follows the user's report that a voice comes out as crackle; it came with release 2026.12.7. Rasta v3 (`robot32-rasta.3`) adds [standby](../../docs/robot-link.md#standby); it builds and passes its tests on a computer, but has not been on the robot. The link and safety code, built for a computer, also passes [an integration test](../../tests/integration/native.test.ts) against the real server with pretend wheels.

| Part                               | Notes                                                                                                                                                    |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Driving, wheel angles and speeds   | the shield regulates the speed                                                                                                                           |
| Battery and charging state         | the charging codes are those of CyberOS                                                                                                                  |
| Distance, ultrasonic sensor's eyes |                                                                                                                                                          |
| Line sensor and fill light         | the line is not read while a fill light colour is on, because the sensor then changes the light itself                                                   |
| Gyroscope                          | pitch is positive nose up, roll with the right side down, yaw when turning right; yaw drifts                                                             |
| Knocks while driving               | the threshold is a guess until tuned on the robot                                                                                                        |
| Light, loudness                    | percent of the converter's range, not lux or decibels, so values differ from CyberOS                                                                     |
| Screen                             | status, text or off; English letters only                                                                                                                |
| Speaker                            | tones, and synthesised effects under the panel's sound names; Makeblock's recordings are not included                                                    |
| Two-way sound                      | the microphone to the panel and a voice to the speaker, only while switched on in the panel; see [Two-way sound](../../docs/robot-link.md#two-way-sound) |
| Standby                            | sensors, microphone, screen and lights off, slower processor, sleeping Wi-Fi; the battery is still read                                                  |
| Buttons, CyberPi LEDs              |                                                                                                                                                          |

CyberOS is gone, and with it mBlock programs, Makeblock's app and the start menu, until it is restored.

## Safety

- Nothing moves at start. A wheel turns only on a drive command from an authenticated session.
- Without a new command the wheels stop after 300 ms. The panel's power limit of 60 % is applied again on the robot.
- The shield gets each speed for 150 ms only, so by design it stops the wheels itself if the firmware hangs. This still has to be shown on the robot.
- Driving forward needs a distance reading under 500 ms old and more than 12 cm.
- Button A stops the robot until button B is pressed.

## Install

The panel does all of this from Chrome or Edge, backup included: see [Pair the robot](../../docs/robot-link.md#2-pair-the-robot). The server image contains the built firmware. In a checkout, build it first with `uvx --python 3.12 platformio run`, or point `ROBOS_FIRMWARE` to a folder with the three `.bin` files.

The rest of this section is the same from a terminal. It needs [uv](https://docs.astral.sh/uv/) and the CyberPi on USB. Close mBlock and mLink; they hold the port. Lift the wheels off the ground. Replace `PORT` with the CyberPi's port, for example `/dev/cu.usbserial-110`.

```sh
cd firmware/cyberpi-native
uvx --python 3.12 platformio run
uv run flash.py --port PORT backup
uv run flash.py --port PORT install ~/robos-cyberpi-backup/FILE.bin
```

`backup` checks that the chip is not locked, copies its whole 8 MB flash and compares the copy with the chip. The file contains your Wi-Fi password, so keep it private. `install` refuses to erase anything without such a file.

If the robot was already paired, unpair it in the panel first: its key was erased with CyberOS. Then create the robot program in the panel under **Hardware → mBot2**, copy it and, within five minutes, run:

```sh
uv run flash.py --port PORT settings
uv run flash.py --port PORT watch
```

`settings` reads the program from the macOS clipboard, or from a file named after it, and sends only its six settings to the CyberPi. It shows none of them. The Wi-Fi password and the robot's key are stored unencrypted in the CyberPi's flash, as with robot.py.

After a change to the firmware, `update` writes the new build and keeps the network, the server and the pairing:

```sh
uv run flash.py --port PORT update
```

LEDs: blue while connecting, amber when offline, red when refused or held by button A, otherwise the panel's colour.

## Go back to CyberOS

```sh
uv run flash.py --port PORT restore ~/robos-cyberpi-backup/FILE.bin
```

The panel's **Makeblock backups** does the same. This writes the backup back byte for byte. The ESP32's USB loader is in read-only memory, so a failed write can be repeated. mBlock's own firmware update should also bring CyberOS back; that has not been tried here.

## Tests

```sh
uv run --with esptool==4.9.0 --with pyserial==3.5 python test_flash.py
pnpm exec vitest run tests/integration/native.test.ts   # from the repository root
```

The shield's frames, the display's setup and the microphone's follow the MIT-licensed OpenMBot; the frame layout comes from Makeblock's neuron-engine (MIT). Command numbers were checked against the table inside CyberOS 44.01.011. The display uses the Adafruit GFX library (BSD). The key agreement follows TweetNaCl, which is in the public domain.

## Türkçe

Rasta v4 [beklemeyi](../../docs/robot-link.md#bekleme) getirir; robotta henüz denenmedi.

**RobOS Rasta**, mBot2'nin CyberPi'sindeki Makeblock yazılımının (CyberOS) yerine geçer. Panelle `robot.py` ile aynı bağlantıyı kullanır; sürüş için panelde değişiklik gerekmez, sesli iletişim ve Wi-Fi ile eşleştirme 2026.12.2 sürümünden itibaren bir panel ister. Amaç gecikmeyi azaltmaktır.

**Durum: RobOS Rasta v1, 25 Aralık 2026'dan beri kullanılıyor.** Kullanıcı robotu eşleştirip sürdü. Aynı ağdaki bir bilgisayardan ping ortancası 12 ms; CyberOS ile 65 ms idi. Rasta v1 robota panelin kendi USB koduyla yazıldı, eşleşmesini koruyarak çevrimiçi oldu; pil, mesafe, çizgi, jiroskop, ses seviyesi ve iki tekerleğin açısı makul değerler veriyor. Ekran, ışıklar, hoparlör ve sesli iletişim için kullanıcının onayı bekleniyor. Sıfırdan kurulum, CyberOS'a dönüş ve Wi-Fi ile kodlu eşleştirme gerçek kartta değil, yalnızca test benzerleriyle denendi.

- **Var:** sürüş, tekerlek açısı ve hızı, pil ve şarj durumu, mesafe, sensör gözleri, çizgi sensörü, alt ışık, jiroskop, çarpma algılama, ışık ve ses seviyesi, ekran, hoparlör, [sesli iletişim](../../docs/robot-link.md#sesli-iletişim), düğmeler, CyberPi LED'leri.
- **Farklar:** sesler Makeblock'un kayıtları değil, benzer kısa efektlerdir. Alt ışık yanarken çizgi okunmaz. Işık ve ses seviyesi CyberOS'taki değerlerle birebir aynı değildir.
- **CyberOS ile gider:** mBlock programları ve Makeblock uygulaması. CyberOS geri yüklenince döner.

Kurulumu, yedekleme dahil, panel Chrome veya Edge'den yapar: [Robotu eşleştirin](../../docs/robot-link.md#2-robotu-eşleştirin). Aşağıdakiler aynı işin terminalden yapılışıdır: mBlock ve mLink'i kapatın, CyberPi'yi USB ile bağlayın, tekerlekleri havaya kaldırın. `PORT` yerine CyberPi'nin bağlantı noktasını yazın.

```sh
cd firmware/cyberpi-native
uvx --python 3.12 platformio run
uv run flash.py --port PORT backup
uv run flash.py --port PORT install ~/robos-cyberpi-backup/DOSYA.bin
```

Robot daha önce eşleştiyse önce panelde eşleştirmeyi kaldırın; anahtarı CyberOS ile silindi. Sonra panelde **Donanım → mBot2** altında robot programını oluşturup kopyalayın ve beş dakika içinde şunu çalıştırın:

```sh
uv run flash.py --port PORT settings
```

Yeni bir sürümü, ağ ve eşleşme bilgilerini koruyarak yüklemek için:

```sh
uv run flash.py --port PORT update
```

CyberOS'a dönmek için:

```sh
uv run flash.py --port PORT restore ~/robos-cyberpi-backup/DOSYA.bin
```

Yedek dosyası Wi-Fi şifrenizi içerir, kimseyle paylaşmayın.
