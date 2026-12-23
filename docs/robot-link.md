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

1. Sign in as administrator and open **Hardware → mBot2 remote driving**.
2. Enter the Wi-Fi name and password. Pick the server address. The panel lists the server's LAN addresses.
3. Select **Create robot program** and download `robot.py`. The program is filled in by your browser. The Wi-Fi password is never sent to the server, but it is in the file: keep the file private and delete it afterwards.
4. In mBlock choose the CyberPi, **Python** and **Upload** mode. Replace the code with `robot.py` and upload it within five minutes. This replaces the program on the CyberPi, such as `sensors.py`.
5. The robot screen shows `Wi-Fi`, `Connecting` and then `RobOS online`. The panel shows **Online** with the firmware and round trip time.

The invitation is single-use. The robot stores its link key in `/flash/robos_link.txt` and reconnects on every boot. For a new program version choose **Update robot program**: it keeps the robot's identity, so the stored key stays valid and no pairing is needed. From version 22 the robot takes later versions over Wi-Fi with **Install over Wi-Fi**, see [Program updates over Wi-Fi](#program-updates-over-wi-fi). To pair again from scratch, unpair it in the panel and upload a new program.

Redrawing the CyberPi console can take seconds and holds up the other CyberPi calls, so during a session the screen changes only as described under [Screen](#screen). The LEDs show the state: blue while connecting, then the colour chosen under **Lighting → CyberPi LEDs** once online (green until the server sends it), red after button A until button B, amber after a disconnect.

## 3. First drive: wheels lifted

1. Put the robot on a stand so that the wheels turn freely. Keep a hand near the power switch.
2. Open **Pilot**. Under **Drive target** select **mBot2**. Only administrators can switch. Every server start returns to the simulator.
3. Select **Take control** and press **W** briefly. Both wheels must turn forward.
4. If a wheel turns backwards, change `LEFT_SIGN` or `RIGHT_SIGN` at the top of `robot.py` and upload again. The default follows the Makeblock documentation, where a positive power turns each shaft counterclockwise. It has not been confirmed on this robot yet.
5. Check that releasing the key stops the wheels, and that button **A** on the CyberPi stops the robot and **B** releases it.

Only then drive on the floor, starting at a low speed.

## Safety

| Where  | Stop condition                                                                                                                                                                           |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Robot  | No drive command for 300 ms, no frame from the server for 3 s, link closed, obstacle within 12 cm ahead, button A (B releases). No motion at boot. Power capped at 60 %.                 |
| Server | Pilot lease and heartbeat, command expiry, emergency stop, suspended power modes, the obstacle threshold, battery at or below 5 %, stale telemetry (3.5 s), switching target, unpairing. |

Any requested motion starts at 15 % motor power, below which the mBot2's wheels do not move the robot, and rises to the power profile's speed limit, used as a percentage and capped at 60 %. A full stick at half speed in precision mode thus still moves the robot slowly. The limit is not a calibrated speed in cm/s.

## Lights and impacts

Both eyes of the ultrasonic sensor light up when the program starts. Each eye has four blue LEDs: Makeblock's API sets only their brightness, not their colour. **Lighting → mBot2 lights** sets their brightness and **Lighting → CyberPi LEDs** the colour of the CyberPi's five LEDs. The server sends the saved choice whenever the robot connects and again when it changes, in the frame `L|seq|brightness|rrggbb|fill`. Power modes without lighting, such as Eco and Standby, turn them off. From version 24, **Lighting → mBot2 lights** also sets the fill light under the robot, on the quad RGB line sensor: off, red, green or blue, the colours Makeblock documents for it. The robot calls `set_led(colour, 1)` or `off_led(1)`, or the older names `set_led_color` and `close_led`, and prints the call on the USB console. Because each line reading takes the light over again, the robot does not read the line sensor while the fill light is on. Versions 19 to 23 take `L|seq|brightness|rrggbb` without it. Versions 15 to 18 took a fill light field before the colour, which the server sends as `off`; version 15 takes no colour, and earlier programs get no light frames, which they would refuse.

When the robot stops in front of an obstacle while driving forward, or feels a knock, the driver's controller vibrates: harder and longer the faster the robot went and the harder the knock. The server records the stops at its own obstacle threshold. The robot reports its own 12 cm stops and its knocks in the frame `H|seq|kind|power|shake`, where `kind` is `obstacle` or `bump`. While the wheels turn and for 0.8 s after, it reads the CyberPi's shake strength (0 to 100) every 120 ms and reports 30 or more as a knock, at most every 0.4 s. A stop or knock right after another counts only if it is harder. **Pilot → Gamepad → Vibrate on impacts** turns the vibration off and **Test vibration** tries it. Whether a controller can vibrate depends on the browser: the card's **Vibration support** shows what the browser reports.

## Screen

**Display → The screen shows** chooses what the CyberPi's screen shows during a session, from robot program version 17: **Connection and battery** (`RobOS online`, the battery rounded to 5 %, the power mode and the button help), **Text** (the screen text, up to 80 characters in lines of 16) or **Nothing**. The server sends the lines in the frame `W|seq|mode|line~line`. The link carries printable ASCII only, so Turkish letters lose their accents (`dünya` becomes `dunya`). Because a redraw can hold up the robot for seconds, the robot draws only while the wheels stand still, two seconds after they last turned, and the server sends a change of the status lines, such as the battery, at most once a minute. A change of mode or text goes at once. In status mode the robot shows `RobOS offline` and the reason when the link drops. Power modes without screen brightness leave the screen blank. Each redraw prints `RobOS screen <mode> <ms> ms` on the USB console.

## Sound

From robot program version 23 the robot plays sounds on the CyberPi's speaker. The **mBot2 speaker** card on **Audio** plays one of Makeblock's preset sounds, such as `hello`, `wow` or `level-up`, or a short 880 Hz beep. Only administrators can play sounds. The server sends `A|seq|sound|name|volume` or `A|seq|tone|hertz|volume`, with **Speaker volume** as the volume. The server sends nothing while that volume is 0 or the power mode has no sound. The robot sets the volume only when it changes. It calls `cyberpi.audio.play(name)` or `cyberpi.audio.play_tone(hertz, 0.2)`, one call per loop turn, and only while the wheels stand still. A newer sound replaces one still waiting. Makeblock documents that `play_until` waits for the sound to end, which implies `play` does not; it does not say whether `play_tone` waits. Preset names that contain a space are left out. Playing sounds has not yet been tried on the CyberPi.

## Program updates over Wi-Fi

From robot program version 22 the panel installs newer versions without mBlock. Upload version 22 or later once with mBlock as in [step 2](#2-pair-the-robot). After that, whenever the server has a newer `robot.py`, for example after a RobOS upgrade, the robot card shows **Install over Wi-Fi**. Only an administrator can start it.

1. The server sends its own `firmware/cyberpi/robot.py` with all six settings empty. The robot keeps the Wi-Fi name and password, the server address and its pairing from the program uploaded with mBlock. So neither the Wi-Fi password nor the invitation ever passes through the server. The panel cannot send any other file.
2. The update takes the robot off the drive: the lease ends and the drive target goes back to the simulator. The robot stops its wheels and keeps them still until the update ends.
3. The server first sends the version, size and SHA-256 of the file in `U|seq|version|size|sha256|mac`. Here `mac` is HMAC-SHA256 with the link key over `update|version|size|sha256|` followed by the nonces of this session's handshake. The robot refuses an update that is not signed with its key, is not newer than the robot's own version, is larger than 64 KB or has a malformed digest. Because the nonces change with every connection, a recorded update cannot be replayed later.
4. The file follows in parts of 576 bytes, `F|seq|offset|base64`. The robot acknowledges each part with `U|seq|got|bytes`, and the server sends at most four parts ahead. The robot writes the parts to `/flash/robos_app.new`. When the file is complete and its SHA-256 matches, the robot replaces `/flash/robos_app.py`, records the version, digest, state and start count in `/flash/robos_app.txt`, answers `U|seq|done|version` and restarts. If anything else happens, it answers `U|seq|failed|reason`.
5. At start the program uploaded with mBlock runs first. If the installed version is newer, it counts the start and runs that file with its own settings. Otherwise it runs itself. On the card, **Program update** shows the progress, then **Installed** once the robot is back with the new version.

If an update goes wrong, the robot keeps running a working program:

- A refused or damaged update leaves the current file untouched.
- The installed version is marked bad, and the program uploaded with mBlock runs instead, if the new version:
  - fails to start (reason `error`),
  - does not reach the server within 90 seconds of its first start (`offline`), or
  - has started three times without one session that stayed online for two minutes (`crashed`). This also covers a fault that restarts the CyberPi, which no program can catch.

The program uploaded with mBlock then names the reason in its first note, such as `last=app25-crashed`, and the card shows **Failed** with it. This can come after the card showed **Installed**, when the new version later kept restarting the robot. A program uploaded with mBlock that is as new as the installed one, or newer, takes precedence over it.

Versions 22 and 23 marked a version good for good once it reached the server. On the CyberPi, an installed version 23 then restarted the robot over and over after coming online; the cause is not known, as no console output was captured. Version 24 counts the starts instead. To leave such a loop, upload version 24 or later with mBlock: it ignores the older installed version.

Programs before version 22 cannot take updates over the link. For these, the card asks you to upload the new version once with mBlock (**Update robot program**).

Hardware validation: on the CyberPi, version 22 installed version 23 over Wi-Fi. The first try, with USB connected, fell back to version 22. The second, without USB, installed version 23, which then restarted the robot over and over. The start count of version 24 has run only on CPython, with fake hardware, in the tests.

## How the link is protected

MicroPython 1.11 on the CyberPi cannot verify TLS certificates, so the link does not rely on TLS. Instead both sides prove a shared 256-bit key with HMAC-SHA256 and fresh random nonces when the connection opens. Later frames carry a sequence number but no signature, and a repeated or reordered frame closes the connection. Up to link 1 every frame was signed, but on the CyberPi one HMAC-SHA256 took a large part of each loop turn, so the robot could not keep up with driving. Since link 2 the session relies on the authenticated TCP connection: a device on the same network that can tamper with that connection could send commands or fake readings. The robot's own stops still apply. The server also closes a session that sends no report within 5 s of the handshake or then stays silent for 3 s; the robot stops its motors after 3 s without a frame from the server. The invitation token never crosses the network: the robot proves knowledge of its hash. Traffic is readable on the network, so keep the link on a trusted private LAN.

Wire format: [apps/api/src/link.ts](../apps/api/src/link.ts) and [firmware/cyberpi/robot.py](../firmware/cyberpi/robot.py).

## Troubleshooting

| Robot screen, LEDs or USB console                               | Meaning                                                                                                                                                                                                                                          |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Amber LEDs, USB console `RobOS offline wifi`                    | Wrong Wi-Fi name or password, or a 5 GHz-only network. The CyberPi needs 2.4 GHz.                                                                                                                                                                |
| Amber LEDs, `RobOS offline` with a timeout or `Errno`           | The server address or port is wrong, the server is not running or a firewall blocks 4110.                                                                                                                                                        |
| `Not paired` and `denied`                                       | The invitation expired or was used, or the robot was unpaired. Create a new program.                                                                                                                                                             |
| Red LEDs                                                        | Button A was pressed. Press B.                                                                                                                                                                                                                   |
| Only one eye of the distance sensor lights                      | The robot runs a program from before version 15. Choose **Update robot program**.                                                                                                                                                                |
| The CyberPi LEDs stay green                                     | The robot runs a program from before version 16, which takes no LED colour. Choose **Update robot program**.                                                                                                                                     |
| The fill light under the robot stays dark                       | The robot runs a program from before version 24, or the quad RGB sensor's cable is loose. Check the USB console for `RobOS line`.                                                                                                                |
| The CyberPi restarts over and over after **Install over Wi-Fi** | The installed version crashes. Version 24 and later give way to the mBlock program after three starts. A robot that installed version 23 needs version 24 or later uploaded once with mBlock. If you can, copy the USB console output first.     |
| The round trip stays above 400 ms                               | Weak Wi-Fi or a slow robot loop. Bring the robot nearer the access point, compare with an ICMP ping to the robot and check `gap` in **Robot loop**.                                                                                              |
| **Obstacle detected** on every forward command                  | The distance on the Pilot video is below the **Stop distance** setting (20 cm by default) or the robot's own 12 cm. Point the sensor at open space. The sensor's blue eyes light up when the program starts; if they stay dark, check its cable. |

The robot card on **Hardware** shows **Local IP**, the robot's address on the LAN (the last known one while it is offline), for example to ping it, and **Robot loop**, the robot's own note for about the last five seconds: `up` (seconds since the program started; a small value after a disconnect means the robot restarted), `last` (why the robot ended its previous session), `n` (loop turns), `sh` (strongest shake strength, to tune the knock threshold), `gap` (longest loop turn), `win` (length of the window), then the total time spent reading the link (`rx`), sending (`tx`), in CyberPi calls (`io`, with the slowest in `max`) and in motor calls (`mo`). Times are in milliseconds. Whatever remains of `win` went to the program's own work or to other threads. The program prints the same note on the USB console. At start it also prints one `RobOS check` line: the clock, free memory, the milliseconds a busy loop lost in half a second and its turns (`spin`, how fast the interpreter runs), and the microseconds of one SHA-256, one HMAC and one hand-off of the interpreter lock. **Last disconnect** gives the server's reason: `silent` (no report in time), `rejected …` (a frame failed its check), `closed` (the robot closed the link) or `unpaired`. When the robot runs an older program than the panel hands out, the card says so; choose **Update robot program**.

While a program runs in Upload mode, each CyberPi call can take tens to hundreds of milliseconds. The robot therefore makes at most one call per loop turn and reads the link between any two of them, without waiting for it. The call goes to the task furthest behind its period: the buttons (150 ms), the range ahead (100 ms while driving forward, 300 ms otherwise) or the next single value of the sensor sweep, the battery first. On a slow loop each still gets its share. The panel repeats a held drive command about every 60 ms; the robot applies the newest waiting command as soon as it is read and calls the motors only when the power changes. A full sweep of the sensors takes a few seconds.

The round trip on the robot card and in the header is the median of the last five pings, so a single stall does not swing it. The server pings at most once a second and right after a robot report: the ping then also acknowledges the report at once, and the robot's network stack, which holds a new packet back until its last one is acknowledged, sends the reply without waiting for a delayed acknowledgement. The figure covers the Wi-Fi hop both ways, the wait for the robot's next loop turn, the CyberPi call made in that turn and the reply. On the CyberPi's ESP32 the Wi-Fi hop alone swings between a few and about 280 ms, as the radio sleeps between the access point's beacons and each packet to the robot waits for it to wake; an ICMP ping from the server shows this part on its own, since it never reaches the robot program. A loop turn in Upload mode takes 60 to 100 ms, now and then about 300 ms, and each send about 25 ms. Over Wi-Fi to a MicroPython robot the round trip is therefore tens to a few hundred milliseconds, never 1–2 ms. A drive command waits for no reply: it needs the Wi-Fi hop one way and the next loop turn, so it reaches the wheels sooner than the round trip suggests. Version 20 showed that reading the sensors does not slow the loop and that MicroPython 1.11 cannot switch off the holding back of small packets. At start, version 21 prints `RobOS radio network=… wlan=… wifi=… board=…`: the names the firmware offers for Wi-Fi, from which a switch to keep the radio awake could be chosen. It only lists them. On the access point, a DTIM interval of 1 on the 2.4 GHz network, where the setting exists, shortens the robot's sleep.

Version 8 on the robot made only about three loop turns a second, The buttons, due every 150 ms, took every turn, so the range and the battery were never read: the panel showed no distance and treated the unknown battery as empty. Version 9 showed why: 5 turns in 3.6 s, of which only 0.4 s went to reading, sending and CyberPi or motor calls. The program runs in its own thread while the firmware's `>>>` prompt waits for USB input in another. MicroPython 1.11 hands the interpreter lock between threads every few dozen bytecodes, and the waiting prompt keeps it for whole 10 ms ticks. Version 10 therefore ran its loop through MicroPython's scheduler, which never switches threads. The loop stayed as slow, so most of the time goes elsewhere, and the scheduled loop may have kept mBlock from uploading the next program. Version 12 starts directly again and measures at start where the time goes. Version 14 stopped signing every frame, which made driving smooth. Version 15 lights both eyes, sets the lights from the panel and reports obstacle stops and knocks. Version 16 also sets the CyberPi's LEDs and tries both names of the fill light calls. Version 17 stops reading the line sensor while the fill light is on, since each line reading took the light over again, and shows the status or a text from the panel on the screen. The fill light still stayed dark, although `set_led` returned without error. Makeblock's article [About Quad RGB Sensor](https://support.makeblock.com/hc/en-us/articles/12545566572695-About-Quad-RGB-Sensor) calls it the fill light of line following and offers only red, green and blue (block _sets fill light color of line-following to_). Version 18, a one-off diagnosis, tried five ways before connecting: `set_led` alone, `set_led_color` with line readings, `set_led_color` with deviation readings, colour readings and `set_led` with grey readings. The sensor answered every reading, yet none lit the fill light, so version 19 leaves it out, reads the line sensor again at all times and takes `L|seq|brightness|rrggbb`. Version 20 measured at start how much the sensor readings slow its loop (they do not) and tried to switch off the network stack's holding back of small packets, which the firmware does not offer. Version 21 drops both checks and lists the firmware's Wi-Fi names instead. The fill light had stayed dark because the sensor's cable had come loose from its socket: once the user plugged it back in, the light worked, and version 24 takes the fill light again. After an upload, if the USB console or the Hardware card still shows the old version, switch the robot off, unplug USB, wait a few seconds and switch it on again: the firmware puts an uploaded program in place when it restarts.

---

# mBot2'yi uzaktan sürmek

[English](#remote-driving-the-mbot2)

Gerçek mBot2 **robot bağlantısı** üzerinden sürülür. CyberPi Wi-Fi ağınıza katılır ve RobOS panelini sunan bilgisayara kendisi bağlanır. Bu bilgisayar aynı ağdaki sürekli açık herhangi bir makine olabilir: geliştirme yaptığınız Mac, bir Raspberry Pi veya küçük bir sunucu. Robot dışarıdan bağlantı kabul etmez.

## 1. Sunucuyu hazırlayın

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

1. Yönetici olarak girin ve **Donanım → mBot2 uzaktan sürüş** kartını açın.
2. Wi-Fi adını ve şifresini girin, sunucu adresini seçin. Panel sunucunun yerel ağ adreslerini listeler.
3. **Robot programını oluştur**'a basın ve `robot.py` dosyasını indirin. Program tarayıcınızda doldurulur. Wi-Fi şifresi sunucuya gönderilmez ama dosyanın içindedir: dosyayı kimseyle paylaşmayın ve işiniz bitince silin.
4. mBlock'ta CyberPi, **Python** ve **Yükle (Upload)** modunu seçin. Kodu `robot.py` ile değiştirip beş dakika içinde yükleyin. Bu, CyberPi'deki `sensors.py` gibi mevcut programın yerini alır.
5. Robot ekranında sırasıyla `Wi-Fi`, `Connecting` ve `RobOS online` görünür. Panelde yazılım sürümü ve gidiş dönüş süresiyle **Çevrimiçi** görünür.

Davet tek kullanımlıktır. Robot bağlantı anahtarını `/flash/robos_link.txt` dosyasında saklar ve her açılışta yeniden bağlanır. Programın yeni sürümü için **Robot programını güncelle**'yi kullanın: robotun kimliği korunur, kayıtlı anahtar geçerli kalır ve yeniden eşleştirme gerekmez. 22. sürümden itibaren robot sonraki sürümleri **Wi-Fi ile yükle** düğmesiyle Wi-Fi üzerinden alır, bkz. [Wi-Fi ile program güncelleme](#wi-fi-ile-program-güncelleme). Sıfırdan eşleştirmek için paneldeki eşleşmeyi kaldırıp yeni program yükleyin.

CyberPi konsolunu yeniden çizmek saniyeler sürebilir ve diğer CyberPi çağrılarını bekletir; bu yüzden oturum sırasında ekran yalnızca [Ekran](#ekran) bölümünde anlatıldığı gibi değişir. Durumu LED'ler gösterir: bağlanırken mavi; çevrimiçiyken **Aydınlatma → CyberPi LED'leri**'nde seçilen renk (sunucu gönderene kadar yeşil); A tuşundan sonra B'ye basılana kadar kırmızı; kopmadan sonra turuncu.

## 3. İlk sürüş: tekerlekler havada

1. Robotu tekerlekleri serbestçe dönecek şekilde bir desteğe koyun. Eliniz güç anahtarının yakınında olsun.
2. **Sürüş** sayfasında **Sürüş hedefi** olarak **mBot2**'yi seçin. Yalnızca yöneticiler değiştirebilir. Sunucu her başladığında simülatöre döner.
3. **Kontrolü al**'a basın ve **W** tuşuna kısa basın. İki teker de ileri dönmelidir.
4. Bir teker geri dönüyorsa `robot.py` dosyasının başındaki `LEFT_SIGN` veya `RIGHT_SIGN` değerini değiştirip yeniden yükleyin. Varsayılan değer, pozitif gücün mili saat yönünün tersine çevirdiğini söyleyen Makeblock belgesine dayanır ve bu robotta henüz doğrulanmadı.
5. Tuşu bırakınca tekerlerin durduğunu, CyberPi'deki **A** tuşunun robotu durdurduğunu ve **B**'nin kilidi açtığını kontrol edin.

Ancak bundan sonra robotu yere koyup düşük hızla başlayın.

## Güvenlik

| Nerede | Durdurma koşulu                                                                                                                                                                          |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Robot  | 300 ms sürüş komutu gelmemesi, 3 sn sunucudan mesaj gelmemesi, bağlantının kopması, önde 12 cm içinde engel, A tuşu (B açar). Açılışta hareket yok. Güç en fazla %60.                    |
| Sunucu | Sürüş kirası ve canlılık sinyali, komut süresi, acil durdurma, askıya alan güç modları, engel eşiği, %5 ve altı pil, 3,5 sn'den eski telemetri, hedef değişimi, eşleşmenin kaldırılması. |

İstenen her hareket %15 motor gücünden başlar; bunun altında mBot2'nin tekerleri robotu yürütmez. Güç, güç profilindeki hız sınırına kadar çıkar; bu sınır yüzde olarak kullanılır ve en fazla %60'tır. Böylece hassas modda, yarım hızda tam itilen çubuk robotu yine yavaşça yürütür. Sınır, kalibre edilmiş bir cm/sn hızı değildir.

## Işıklar ve çarpmalar

Program başlarken mesafe sensörünün iki gözü de yanar. Her gözde dört mavi LED vardır; Makeblock'un API'si yalnızca parlaklıklarını ayarlar, renklerini değil. **Aydınlatma → mBot2 ışıkları** gözlerin parlaklığını, **Aydınlatma → CyberPi LED'leri** CyberPi'nin beş LED'inin rengini ayarlar. Sunucu kayıtlı seçimi robot her bağlandığında ve seçim değiştiğinde `L|sıra|parlaklık|rrggbb|alt` mesajıyla gönderir. Eko ve Bekleme gibi aydınlatmanın kapalı olduğu güç modları bunları söndürür. 24. sürümden itibaren **Aydınlatma → mBot2 ışıkları** robotun altındaki, dörtlü RGB çizgi sensöründeki dolgu ışığını da ayarlar: kapalı, kırmızı, yeşil ya da mavi; Makeblock bu ışık için bu renkleri belgeler. Robot `set_led(renk, 1)` ya da `off_led(1)` çağrısını, yoksa eski adlarla `set_led_color` ve `close_led` çağrısını yapar ve çağrıyı USB konsoluna yazar. Her çizgi okuması ışığın kontrolünü yeniden aldığı için robot, dolgu ışığı yanarken çizgi sensörünü okumaz. 19–23. sürümler bu alan olmadan `L|sıra|parlaklık|rrggbb` alır. 15–18. sürümler renkten önce bir dolgu ışığı alanı alıyordu; sunucu bunu `off` olarak gönderir. 15. sürüm renk almaz; daha eski programlar, reddedecekleri ışık mesajlarını hiç almaz.

Robot ileri giderken bir engelin önünde durduğunda ya da bir darbe hissettiğinde sürücünün kumandası titrer: robot ne kadar hızlı gidiyorsa ve darbe ne kadar sertse titreşim o kadar güçlü ve uzun olur. Sunucu kendi engel eşiğindeki durmaları kaydeder. Robot kendi 12 cm durmalarını ve darbeleri `H|sıra|tür|güç|sarsıntı` mesajıyla bildirir; `tür` `obstacle` veya `bump` olur. Tekerler dönerken ve durduktan sonraki 0,8 sn boyunca CyberPi'nin sarsıntı gücünü (0–100) 120 ms'de bir okur, 30 ve üzerini en fazla 0,4 sn'de bir darbe olarak bildirir. Hemen ardından gelen bir durma veya darbe ancak daha sertse sayılır. **Sürüş → Oyun kumandası → Çarpmalarda titret** titreşimi kapatır, **Titreşimi dene** dener. Kumandanın titreyip titreyemeyeceği tarayıcıya bağlıdır: karttaki **Titreşim desteği** tarayıcının bildirdiğini gösterir.

## Ekran

**Ekran → Ekranda gösterilen**, robot programının 17. sürümünden itibaren CyberPi ekranında oturum boyunca ne görüneceğini seçer: **Bağlantı ve şarj** (`RobOS online`, 5'in katına yuvarlanmış pil, güç modu ve düğme yardımı), **Metin** (ekran metni; en fazla 80 karakter, 16 karakterlik satırlarla) veya **Hiçbir şey**. Sunucu satırları `W|sıra|mod|satır~satır` mesajıyla gönderir. Bağlantı yalnızca yazdırılabilir ASCII taşır; bu yüzden Türkçe harfler aksansız gösterilir (`dünya` → `dunya`). Yeniden çizim robotu saniyelerce bekletebildiği için robot yalnızca tekerler dururken, son hareketten iki saniye sonra çizer. Sunucu da pil gibi durum satırlarındaki değişiklikleri en fazla dakikada bir gönderir. Mod veya metin değişikliği hemen gider. Durum modunda bağlantı koparsa robot `RobOS offline` ve nedenini gösterir. Ekran parlaklığı olmayan güç modları ekranı boş bırakır. Her çizim USB konsoluna `RobOS screen <mod> <ms> ms` yazar.

## Ses

Robot programının 23. sürümünden itibaren robot CyberPi'nin hoparlöründen ses çalar. **Ses** sayfasındaki **mBot2 hoparlörü** kartı Makeblock'un hazır seslerinden birini (`hello`, `wow` ya da `level-up` gibi) veya kısa bir 880 Hz bip çalar. Ses çalmayı yalnızca yöneticiler başlatabilir. Sunucu `A|seq|sound|ad|ses` ya da `A|seq|tone|hertz|ses` gönderir; ses seviyesi **Hoparlör sesi** ayarından gelir. Ayar 0 ise ya da güç modunda ses kapalıysa sunucu hiçbir şey göndermez. Robot ses seviyesini yalnızca değiştiğinde ayarlar. `cyberpi.audio.play(ad)` ya da `cyberpi.audio.play_tone(hertz, 0.2)` çağrısını döngü adımı başına bir çağrı olarak yapar ve yalnızca tekerlekler dururken çalar. Bekleyen bir sesin yerini daha yeni bir ses alır. Makeblock, `play_until` çağrısının ses bitene kadar beklediğini yazar; buradan `play` çağrısının beklemediği anlaşılır. `play_tone` çağrısının bekleyip beklemediği belirtilmemiştir. Adında boşluk olan hazır sesler listeye alınmadı. Ses çalma henüz CyberPi'de denenmedi.

## Wi-Fi ile program güncelleme

Robot programının 22. sürümünden itibaren panel yeni sürümleri mBlock olmadan yükler. 22. ya da daha yeni bir sürümü [2. adımdaki](#2-robotu-eşleştirin) gibi bir kez mBlock ile yükleyin. Bundan sonra sunucuda daha yeni bir `robot.py` olduğunda, örneğin RobOS güncellemesinden sonra, robot kartında **Wi-Fi ile yükle** düğmesi görünür. Güncellemeyi yalnızca yönetici başlatabilir.

1. Sunucu kendi `firmware/cyberpi/robot.py` dosyasını altı ayarı boş olarak gönderir. Robot, Wi-Fi adı ve şifresini, sunucu adresini ve eşleşmesini mBlock ile yüklenen programdan alır. Bu nedenle ne Wi-Fi şifresi ne de davet sunucudan geçer. Panel başka bir dosya gönderemez.
2. Güncelleme robotu sürüşten çıkarır: sürüş yetkisi biter ve sürüş hedefi simülatöre döner. Robot tekerlekleri durdurur ve güncelleme bitene kadar hareket ettirmez.
3. Sunucu önce dosyanın sürümünü, boyutunu ve SHA-256 özetini `U|seq|sürüm|boyut|sha256|mac` ile gönderir. Buradaki `mac`, bağlantı anahtarıyla `update|sürüm|boyut|sha256|` ve bu oturumun el sıkışmasındaki rastgele değerler üzerinden hesaplanan HMAC-SHA256'dır. Robot şu güncellemeleri reddeder: kendi anahtarıyla imzalanmamış, kendi sürümünden yeni olmayan, 64 KB'tan büyük ya da özeti bozuk olan. Rastgele değerler her bağlantıda değiştiği için kaydedilmiş bir güncelleme daha sonra yeniden gönderilemez.
4. Dosya 576 baytlık parçalar hâlinde `F|seq|konum|base64` ile gelir. Robot her parçayı `U|seq|got|bayt` ile onaylar; sunucu en fazla dört parça önden gönderir. Robot parçaları `/flash/robos_app.new` dosyasına yazar. Dosya tamamlanıp SHA-256 özeti tuttuğunda robot `/flash/robos_app.py` dosyasını değiştirir, sürümü, özeti, durumu ve açılış sayısını `/flash/robos_app.txt` dosyasına kaydeder, `U|seq|done|sürüm` yanıtını verir ve yeniden başlar. Başka bir durumda `U|seq|failed|neden` yanıtını verir.
5. Açılışta önce mBlock ile yüklenen program çalışır. Yüklü sürüm daha yeniyse açılışı sayar ve o dosyayı kendi ayarlarıyla çalıştırır, değilse kendisi çalışır. Kartta **Program güncellemesi** satırı önce ilerlemeyi gösterir, robot yeni sürümle geri gelince **Yüklendi** yazar.

Güncelleme ters giderse robot çalışan bir programda kalır:

- Reddedilen ya da bozuk gelen güncelleme mevcut dosyaya dokunmaz.
- Yeni sürüm aşağıdaki durumlardan birinde kötü olarak işaretlenir ve yerine mBlock ile yüklenen program çalışır:
  - başlamazsa (neden `error`),
  - ilk açılışından sonraki 90 saniye içinde sunucuya ulaşamazsa (`offline`),
  - iki dakika çevrimiçi kalan bir oturum olmadan üç kez açılmışsa (`crashed`). Bu, hiçbir programın yakalayamadığı, CyberPi'yi yeniden başlatan hataları da kapsar.

mBlock ile yüklenen program bu durumda nedeni ilk notunda bildirir (örneğin `last=app25-crashed`) ve kart nedeniyle birlikte **Başarısız** gösterir. Yeni sürüm sonradan robotu sürekli yeniden başlatırsa bu, kart **Yüklendi** gösterdikten sonra da olabilir. mBlock ile yüklenen program, yüklü sürüm kadar ya da daha yeniyse ondan önce gelir.

22. ve 23. sürümler, sunucuya ulaşan bir sürümü kalıcı olarak iyi sayıyordu. CyberPi'de Wi-Fi ile yüklenen 23. sürüm çevrimiçi olduktan sonra robotu sürekli yeniden başlattı; konsol çıktısı alınamadığı için nedeni bilinmiyor. 24. sürüm bunun yerine açılışları sayar. Böyle bir döngüden çıkmak için 24. ya da daha yeni bir sürümü mBlock ile yükleyin: yüklü eski sürümü yok sayar.

23. sürümden önceki programlar bağlantı üzerinden güncelleme alamaz. Bu programlar için kart yeni sürümü bir kez mBlock ile yüklemenizi (**Robot programını güncelle**) ister.

Donanım doğrulaması: CyberPi'de 22. sürüm, 23. sürümü Wi-Fi ile yükledi. USB takılıyken yapılan ilk deneme 22. sürüme geri döndü. USB'siz ikinci deneme 23. sürümü yükledi; bu sürüm ardından robotu sürekli yeniden başlattı. 24. sürümün açılış sayacı yalnızca testlerde, CPython üzerinde sahte donanımla çalıştı.

## Bağlantı nasıl korunur

CyberPi'deki MicroPython 1.11 TLS sertifikalarını doğrulayamadığı için bağlantı TLS'e güvenmez. Bunun yerine iki taraf da 256 bitlik ortak anahtarı taze rastgele değerlerle kanıtlar. Bu kanıt bağlantı açılırken HMAC-SHA256 ile bir kez yapılır. Sonraki mesajlar bir sıra numarası taşır ama imzalanmaz; tekrar gönderilen veya sırası bozulan mesaj bağlantıyı kapatır. Bağlantı 1'e kadar her mesaj imzalanıyordu, ancak CyberPi'de tek bir HMAC-SHA256 her döngü adımının büyük kısmını aldığı için robot sürüşe yetişemiyordu. Bağlantı 2'den beri oturum kimliği doğrulanmış TCP bağlantısına dayanır: aynı ağda bu bağlantıya müdahale edebilen bir cihaz komut veya sahte ölçüm gönderebilir. Robotun kendi durdurmaları geçerliliğini korur. Davet kodu ağdan hiç geçmez; robot yalnızca özetini bildiğini kanıtlar. Trafik ağda okunabilir olduğundan bağlantıyı güvenilir bir özel ağda tutun.

## Sorun giderme

| Robot ekranı, LED'ler veya USB konsolu                         | Anlamı                                                                                                                                                                                                                                    |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Turuncu LED, USB konsolunda `RobOS offline wifi`               | Wi-Fi adı veya şifresi yanlış ya da ağ yalnızca 5 GHz. CyberPi 2.4 GHz ister.                                                                                                                                                             |
| Turuncu LED, zaman aşımı veya `Errno` ile `RobOS offline`      | Sunucu adresi veya portu yanlış, sunucu çalışmıyor ya da güvenlik duvarı 4110'u engelliyor.                                                                                                                                               |
| `Not paired` ve `denied`                                       | Davetin süresi doldu veya kullanıldı ya da eşleşme kaldırıldı. Yeni program oluşturun.                                                                                                                                                    |
| Kırmızı LED'ler                                                | A tuşuna basıldı. B'ye basın.                                                                                                                                                                                                             |
| Mesafe sensörünün yalnızca bir gözü yanıyor                    | Robotta 15. sürümden eski bir program var. **Robot programını güncelle**'yi seçin.                                                                                                                                                        |
| CyberPi LED'leri yeşil kalıyor                                 | Robotta, LED rengini almayan 16. sürümden eski bir program var. **Robot programını güncelle**'yi seçin.                                                                                                                                   |
| Robotun altındaki ışık yanmıyor                                | Robotta 24. sürümden eski bir program var ya da dörtlü RGB sensörün kablosu gevşek. USB konsolunda `RobOS line` satırına bakın.                                                                                                           |
| **Wi-Fi ile yükle**'den sonra CyberPi sürekli yeniden başlıyor | Yüklü sürüm çöküyor. 24. ve daha yeni sürümler üç açılıştan sonra mBlock programına geri döner. 23. sürümü yüklemiş bir robota 24. ya da daha yeni bir sürümü bir kez mBlock ile yükleyin. Mümkünse önce USB konsol çıktısını kopyalayın. |
| Gidiş dönüş süresi 400 ms'nin üstünde kalıyor                  | Wi-Fi zayıf ya da robotun döngüsü yavaş. Robotu erişim noktasına yaklaştırın, robota ICMP ping atıp karşılaştırın ve **Robot döngüsü**'ndeki `gap` değerine bakın.                                                                        |
| Her ileri komutta **Engel algılandı**                          | Sürüş videosundaki mesafe **Durma mesafesi** ayarının (varsayılan 20 cm) ya da robotun kendi 12 cm sınırının altında. Sensörü boş alana çevirin. Program başlarken sensörün mavi gözleri yanar; yanmıyorsa kablosunu kontrol edin.        |

**Donanım** sayfasındaki robot kartı **Yerel IP** satırında robotun yerel ağdaki adresini (çevrimdışıyken son bilineni) gösterir, örneğin ping atmak için. **Robot döngüsü** satırı robotun yaklaşık son beş saniyeye ait notunu gösterir: `up` (programın başlamasından bu yana geçen saniye; kopmadan sonra küçük bir değer robotun yeniden başladığını gösterir), `last` (robotun önceki oturumu neden kapattığı), `n` (döngü adımı sayısı), `sh` (en güçlü sarsıntı; darbe eşiğini ayarlamak için), `gap` (en uzun döngü adımı), `win` (pencerenin uzunluğu), ardından bağlantıyı okumaya (`rx`), göndermeye (`tx`), CyberPi çağrılarına (`io`, en yavaşı `max`) ve motor çağrılarına (`mo`) harcanan toplam süre. Süreler milisaniyedir. `win`'in geri kalanı programın kendi işine ya da başka iş parçacıklarına gitmiştir. Program aynı notu USB konsoluna da yazar. Başlangıçta ayrıca tek bir `RobOS check` satırı yazar: saat hızı, boş bellek, boş bir döngünün yarım saniyede kaybettiği milisaniye ve tur sayısı (`spin`, yorumlayıcının hızı) ve bir SHA-256'nın, bir HMAC'in ve yorumlayıcı kilidinin bir kez el değiştirmesinin mikrosaniye cinsinden süresi. **Son kopma** sunucunun nedenini verir: `silent` (rapor zamanında gelmedi), `rejected …` (bir mesaj doğrulanamadı), `closed` (robot bağlantıyı kapattı) veya `unpaired`. Robot, panelin verdiğinden eski bir program çalıştırıyorsa kart bunu belirtir; **Robot programını güncelle**'yi seçin.

Program Upload modunda çalışırken her CyberPi çağrısı onlarca ila yüzlerce milisaniye sürebilir. Bu yüzden robot bir döngü adımında en fazla bir çağrı yapar ve bağlantıyı, beklemeden, her iki çağrı arasında okur. Çağrı, süresinin en çok gerisinde kalan işe gider: butonlar (150 ms), öndeki mesafe (ileri giderken 100 ms, diğer durumlarda 300 ms) ya da sensör taramasındaki sıradaki tek değer (ilk önce pil). Döngü yavaşlasa da her iş payını alır. Panel basılı tutulan sürüş komutunu yaklaşık 60 ms'de bir yineler; robot bekleyen en yeni komutu okur okumaz uygular ve motorları yalnızca güç değişince çağırır. Sensörlerin tamamı birkaç saniyede bir yenilenir.

Robot kartındaki ve üst çubuktaki gidiş dönüş süresi son beş ölçümün ortancasıdır; tek bir takılma onu oynatmaz. Sunucu en fazla saniyede bir ve bir robot raporunun hemen ardından ölçer: ölçüm mesajı raporu da hemen onaylar. Robotun ağ yığını, son paketi onaylanana dek yenisini bekletir; böylece yanıtı gecikmeli bir onayı beklemeden gönderir. Süre; Wi-Fi'nin iki yönünü, robotun bir sonraki döngü adımını beklemeyi, o adımdaki CyberPi çağrısını ve yanıtı kapsar. CyberPi'nin ESP32'sinde yalnızca Wi-Fi birkaç ms ile yaklaşık 280 ms arasında gidip gelir, çünkü radyo erişim noktasının sinyalleri arasında uyur ve robota giden her paket onun uyanmasını bekler. Sunucudan atılan bir ICMP ping'i robot programına hiç ulaşmadığı için bu payı tek başına gösterir. Upload modunda bir döngü adımı 60 ila 100 ms, arada bir 300 ms kadar sürer; her gönderim de yaklaşık 25 ms. Bu yüzden Wi-Fi üzerinden MicroPython çalıştıran bir robota gidiş dönüş onlarca ile birkaç yüz milisaniye arasındadır, hiçbir zaman 1–2 ms olmaz. Sürüş komutu yanıt beklemez: tek yönlü Wi-Fi'ye ve bir sonraki döngü adımına ihtiyaç duyar, yani tekerlere gidiş dönüş süresinin düşündürdüğünden önce ulaşır. 20. sürüm, sensör okumalarının döngüyü yavaşlatmadığını ve MicroPython 1.11'in küçük paketleri bekletmeyi kapatamadığını gösterdi. 21. sürüm başlangıçta `RobOS radio network=… wlan=… wifi=… board=…` yazar: firmware'in Wi-Fi için sunduğu adlar; radyoyu uyanık tutacak bir anahtar bunların arasından seçilebilir. Yalnızca listeler. Erişim noktasında, ayar varsa 2.4 GHz ağın DTIM aralığını 1 yapmak robotun uykusunu kısaltır.

Robottaki 8. sürüm saniyede yalnızca üç döngü adımı kadar yapabildi. 150 ms'de bir sırası gelen butonlar her adımı aldığı için mesafe ve pil hiç okunmadı: panel mesafe göstermedi ve bilinmeyen pili boş saydı. 9. sürüm nedenini gösterdi: 3,6 sn'de 5 adım; bunun yalnızca 0,4 sn'si okumaya, göndermeye, CyberPi ve motor çağrılarına gitti. Program kendi iş parçacığında çalışırken firmware'in `>>>` istemi başka bir iş parçacığında USB girişini bekler. MicroPython 1.11 yorumlayıcı kilidini birkaç düzine komutta bir iş parçacıkları arasında devreder ve bekleyen istem kilidi 10 ms'lik tikler boyunca tutar. Bu yüzden 10. sürüm döngüsünü MicroPython'un, iş parçacığı değiştirmeyen zamanlayıcısıyla çalıştırdı. Döngü yine yavaş kaldı; yani zamanın çoğu başka yere gidiyor. Zamanlanmış döngü mBlock'un yeni programı yüklemesini de engellemiş olabilir. 12. sürüm yine doğrudan başlar ve başlangıçta zamanın nereye gittiğini ölçer. 14. sürüm her mesajı imzalamayı bıraktı ve sürüş akıcı hâle geldi. 15. sürüm iki gözü de yakar, ışıkları panelden ayarlar ve engel durmalarıyla darbeleri bildirir. 16. sürüm CyberPi LED'lerini de ayarlar ve dolgu ışığı çağrılarının iki adını da dener. 17. sürüm, her çizgi okuması ışığın kontrolünü yeniden aldığı için dolgu ışığı yanarken çizgi sensörünü okumaz ve ekranda panelden gelen durumu ya da metni gösterir. Dolgu ışığı, `set_led` hatasız dönmesine rağmen yine yanmadı. Makeblock'un [About Quad RGB Sensor](https://support.makeblock.com/hc/en-us/articles/12545566572695-About-Quad-RGB-Sensor) makalesi bu ışığı çizgi takibinin dolgu ışığı olarak tanımlar ve yalnızca kırmızı, yeşil ve mavi sunar (_sets fill light color of line-following to_ bloğu). Tek seferlik bir teşhis olan 18. sürüm bağlanmadan önce beş yol denedi: yalnız `set_led`, çizgi okumalarıyla `set_led_color`, sapma okumalarıyla `set_led_color`, renk okumaları ve gri okumalarla `set_led`. Sensör her okumaya yanıt verdi ama hiçbiri dolgu ışığını yakmadı. Bu yüzden 19. sürüm onu kapsam dışı bırakır, çizgi sensörünü yeniden her zaman okur ve `L|sıra|parlaklık|rrggbb` mesajını alır. 20. sürüm sensör okumalarının döngüyü ne kadar yavaşlattığını başlangıçta ölçtü (yavaşlatmıyor) ve ağ yığınının küçük paketleri bekletmesini kapatmayı denedi; firmware buna izin vermiyor. 21. sürüm iki denetimi de kaldırır ve yerine firmware'in Wi-Fi adlarını listeler. Dolgu ışığı, sensörün kablosu yuvasından çıktığı için yanmamıştı: kullanıcı kabloyu yeniden takınca ışık çalıştı ve 24. sürüm dolgu ışığını yeniden alır. Yüklemeden sonra USB konsolu veya Donanım kartı hâlâ eski sürümü gösteriyorsa robotu kapatın, USB'yi çıkarın, birkaç saniye bekleyip yeniden açın: firmware yüklenen programı yeniden başlarken devreye alır.
