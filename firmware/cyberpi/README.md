# CyberPi and mBot2

There are two independent CyberPi programs. Upload one at a time.

- [robot.py](robot.py) drives the mBot2 from the RobOS panel over Wi-Fi. The panel fills in its settings. From version 22 it installs later versions sent over the link, so mBlock is needed only for the first upload. Version 24 is the first that gives way to the uploaded program when an installed version keeps restarting the CyberPi: see [program updates over Wi-Fi](../../docs/robot-link.md#program-updates-over-wi-fi). Setup, safety and troubleshooting: [remote driving](../../docs/robot-link.md). Offline tests: `python3 firmware/cyberpi/test_robot.py`.
- [sensors.py](sensors.py) and [bridge.py](bridge.py) monitor the sensors over USB without any motion. They are described below.

**robot.py status** — Written for the MicroPython 1.11 runtime of CyberOS 44.01.011 with the modules a read-only probe ([probe.py](probe.py)) found on the board: socket, select, hashlib, binascii, cyberpi.wifi and mbot2. Tests run it on CPython against fake hardware and the real link server. Driving has run on the board since version 14. On the board, version 22 installed version 23 over the link, which then restarted the CyberPi over and over; version 24's start count has not yet run on the board.

## Sensor monitor

[sensors.py](sensors.py) is a candidate **mBlock Python Upload** program for the stock CyberPi environment. [bridge.py](bridge.py) is its USB reader for a Mac or Linux host running Python 3.10+ with pySerial 3.5. The two files run on different machines. Only the host knows the RobOS pairing code. Neither program contains a motion command, a serial command receiver on the robot, or a Wi-Fi configuration.

**Hardware status** — The program passed a generic MicroPython syntax build. A mock CyberPi ran the script, and a simulated USB source and local gateway exercised the host code. On 22 December 2026 one board with CyberOS firmware 44.01.011 ran the uploaded program. The bridge decoded all eleven groups from its USB output on macOS. Whether each channel responds correctly to physical changes is not yet verified. Check the [evidence and limits](../../docs/hardware-compatibility.md) and [bench gates](../../tests/hardware/README.md) first.

## Türkçe · İlk deneme

1. Motorları ayırın. Yüklü programı yedekleyin. Köprü portu kartı yeniden başlatmadan açar. Başka seri araçlar kartı yeniden başlatabilir. Yönetici hesabıyla **Sensörler → Cihazları yönet → Kontrolcü → CyberPi · mBot2** seçeneğini açın. Aynı sayfaya **Donanım** üzerinden de ulaşabilirsiniz. Başka bir kontrolcü eşleşmişse önce onu inceleyin. Açık bir eşleştirmeyi uygulama kendiliğinden kaldırmaz.
2. **Programı kopyala** veya **sensors.py** düğmesini kullanın. Yükleme için izin verildiğinde [Makeblock’un mBlock kılavuzunu](https://support.makeblock.com/hc/en-us/articles/1500006184281-Program-mBot-Neo-with-mBlock-5) izleyin. Veri kablosu ile CyberPi’yi bağlayın. mBlock Python editöründe CyberPi’yi ve **Upload** modunu seçin. Kullanacağınız program yuvasını kontrol edin. Yalnızca sensors.py içeriğini **Upload** ile yükleyin. Çalıştır (run) düğmesi programı Mac'te çalıştırır ve `get_shield` hatası verebilir. Bu işlem seçili kullanıcı programını değiştirir. CyberOS’u değiştirmeyin. Blok editöründe mBot2 Shield, Ultrasonic Sensor 2 ve Quad RGB Sensor uzantılarını kontrol edebilirsiniz.
3. CyberPi’de programı başlatın. Ekranda **RobOS**, ışık, ses seviyesi, mesafe ve çizgi bilgileri görünmelidir. USB portunu bırakması için mBlock veya mLink bağlantısını kapatın. Proje kökünde aşağıdaki ilk komutu çalıştırın. Listeden CyberPi’ye ait portun tam adını girin. Kart yeniden başlarsa programı yeniden seçmeniz gerekebilir.
4. Geçerli bir ölçüm görürseniz panelde **Eşleştirme kodu oluştur** seçeneğini kullanın. Panelin gösterdiği sunucu adresiyle ikinci komutu çalıştırın. Portu seçip ilk örnekten sonra tek kullanımlık kodu gizli isteme girin. Terminal açık kalsın. Kodu komuta veya cihaz programına yazmayın.

```sh
uv run firmware/cyberpi/bridge.py
uv run firmware/cyberpi/bridge.py http://127.0.0.1:5173
```

Portu açıkça belirtmek için komutun sonuna örneğin `--port /dev/cu.usbserial-110` ekleyebilirsiniz. Port adı değişebilir. İlk komut sunucuya bağlanmaz. 25 saniyede veri gelmezse kartta doğru programın çalıştığını, portu ve mBlock seri monitöründe `ROBOS1|` ile başlayan satırların bulunup bulunmadığını kontrol edin. Monitörü kapatıp tekrar deneyin. Ekranda değer görmeniz USB aktarımının çalıştığını tek başına doğrulamaz.

**Ctrl+C** köprüyü kapatır. USB kesilirse veya program yeniden başlarsa eski eşleştirmeyi kaldırın ve yeni kodla tekrar eşleştirin. Eşleşme sonrasında CyberPi ölçümleri **Cihazlar** sayfasında ve ana ekranlarda görünür: genel bakış, Sensörler, pil görünümleri, sensör kuralları ve geçmiş. Hepsi *CyberPi* etiketini taşır. Köprü durursa bu ekranlar CyberPi'yi çevrimdışı ve boş gösterir. Sürüş simülatörde kalır.

## English · Setup

1. Disconnect actuators and back up the selected program. The bridge opens the port without restarting the controller. Other serial tools may restart it. As an administrator select **Sensors → Manage devices → Controller → CyberPi · mBot2**. Download or copy the program.
2. Once explicitly authorized, follow the [Makeblock guide](https://support.makeblock.com/hc/en-us/articles/1500006184281-Program-mBot-Neo-with-mBlock-5). Use a USB data cable, select CyberPi, check the Shield, Ultrasonic Sensor 2 and Quad RGB extensions, and use the [mBlock Python editor](https://python.mblock.cc/) in **Upload** mode. Check the destination slot before replacing its program with the contents of sensors.py. Use **Upload**: the run button executes the script on the computer instead, where it can fail with a `get_shield` error. Leave CyberOS in place. Start the program and check the display. Disconnect mBlock and mLink from the port.
3. Run the first command above in the repository root with uv. Select the exact serial device. Restart the program on the board if required. The USB check prints the first validated sample locally and exits. If nothing arrives in 25 seconds, check the selected port, program, and whether the installed runtime exposes plain `print()` output over USB at 115200 baud. Close any serial monitor before retrying.
4. After a successful check, create a CyberPi pairing code and run the second command using the origin shown in the panel. Enter the code at the hidden prompt within five minutes. The bridge accepts loopback HTTP or trusted HTTPS. Keep the terminal open. After Ctrl+C, serial loss or a program restart, revoke the old pairing and create a fresh one. Only gateway interruptions retry automatically. See [pairing](../../docs/device-pairing.md).

## Data path and diagnostics

- The program waits 250 ms between cycles plus sensor and display time. The display refreshes every fourth cycle. Each line carries a prefix, increasing counter, version, eleven fields in the order defined in bridge.py, and a rolling checksum of the preceding ASCII bytes. The checksum detects accidental corruption only. A trusted, physically isolated USB connection is required.
- Failed getters and invalid groups are omitted. A battery value of zero is ambiguous and omitted. Treat other battery values as the CyberPi API report until checked against this Shield. A 300 cm ultrasonic result is shown as out of range. The sensor cannot distinguish a clear path from all other causes of a missing echo. Audio is a level only. Yaw is relative. Verify line calibration, encoder direction and sensor response on the actual hardware.
- The first valid sample determines the advertised groups. Re-pair after adding modules. The host never sends serial data. Gateway credentials stay in process memory. It discards queued serial bytes after network delays, requests a new stream on reconnect and stops on a rejected key. Hardware identity and module presence cannot be proven from a plausible numeric response.
- Run `uv run --with pyserial==3.5 python firmware/cyberpi/test_bridge.py` for offline tests. The POSIX serial test opens a temporary pseudo-terminal. Hardware validation still requires an authorized upload, a visible change in each measured channel, and cable-loss testing.
