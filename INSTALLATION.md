# Installation

[Türkçe](#kurulum)

From an empty Raspberry Pi to the first drive. Steps 1 to 4 are enough to drive; the camera, the camera analysis and the assistant are optional and can follow later.

1. [What you need](#what-you-need)
2. [Install the server](#1-install-the-server)
3. [Open the panel](#2-open-the-panel)
4. [Connect the robot](#3-connect-the-robot)
5. [First drive](#4-first-drive)
6. [Connect the camera](#5-connect-the-camera-optional)
7. [Switch on the extras](#6-switch-on-the-extras-optional)
8. [Upgrade](#upgrade), [back up](#back-up) and [remove](#remove)
9. [If something does not work](#if-something-does-not-work)

## What you need

| Part | Notes |
| --- | --- |
| Makeblock mBot2 with its CyberPi | The only robot RobOS drives |
| A computer that stays on, in the robot's network | 64-bit Linux such as Raspberry Pi OS, Debian or Ubuntu. The project runs on a Raspberry Pi 5 with 8 GB. A Mac, or Windows with WSL 2, needs Docker Desktop and has not been tried on real ones yet |
| Wi-Fi with 2.4 GHz | The CyberPi and the camera know no other band |
| A computer with Chrome or Edge, and a USB data cable | Once, to install the robot's firmware. Phones and Safari cannot reach the USB port |
| A [Tailscale](https://tailscale.com) account | For HTTPS and access from your own devices. You can do without it, but then the panel opens on the server only |
| Optional: M5Stack Unit CamS3-5MP (U174-B) | The front camera, with two male-to-female jumper wires for its power |
| Optional: a game controller | For example a DualSense, connected to the computer or phone with the browser |

Before you start, give the server a fixed address in your router (a DHCP reservation). The robot stores this address.

## 1. Install the server

### Raspberry Pi, Debian or Ubuntu

```sh
curl -fsSL https://github.com/goktugcy/robos/releases/latest/download/install.sh | sudo bash
```

The [installer](scripts/install.sh) does the following and can be read first:

1. It installs Docker and Tailscale if they are missing. For Tailscale it shows a link with which you sign the server in.
2. It downloads the release to `/opt/robos` and pulls the images. If that fails, it builds them on the host, which takes 10 to 30 minutes on a Raspberry Pi 5.
3. It starts the panel, the camera analysis and the way to assistants on this computer.
4. It publishes the panel over HTTPS inside your own Tailscale network. Nothing is reachable from the internet.

For step 4, switch on **MagicDNS** and **HTTPS Certificates** in the [Tailscale admin console](https://login.tailscale.com/admin/dns).

At the end it prints three things. Keep them:

- **Panel**: the address you open in the browser, such as `https://….ts.net`
- **Robot link**: the server's address and port in your network, which the robot dials
- **Setup key**: needed once, for the first administrator

Other services on the server keep their ports: a new installation takes the first free one from 8080, and the first free Tailscale port of 443, 8443 and 10000.

### Mac, or Windows with WSL 2

Start Docker Desktop. On Windows also switch on its WSL integration and use the WSL terminal. Then run it without `sudo`:

```sh
curl -fsSL https://github.com/goktugcy/robos/releases/latest/download/install.sh | bash
```

It installs into `~/robos` and leaves Tailscale out unless `ROBOS_TAILSCALE=1` is set. This way has not been tried on a real Mac or Windows computer yet.

### Settings

Put them before `bash`, for example `| sudo ROBOS_TAILSCALE=0 bash`. The installer remembers the ports, the way of publishing and `ROBOS_AI`.

| Setting | Meaning |
| --- | --- |
| `ROBOS_TAILSCALE=0` | No Tailscale: the panel opens on the server only, at `http://127.0.0.1:8080` |
| `ROBOS_VERSION=2026.12.8` | A certain release instead of the latest |
| `ROBOS_LAN_IP=192.168.1.20` | The server's address for the robot, if the detected one is wrong |
| `ROBOS_PORT`, `ROBOS_HTTPS_PORT` | Ports of your choice |
| `ROBOS_AI=0` | Without the camera analysis |
| `ROBOS_DIR` | Another directory |
| `ROBOS_BUILD=1` | Build the images on the host instead of pulling them |

### From the source code

See [Development](README.md#development) for a run without Docker, and [operations](docs/operations.md) for Compose in a checkout and all environment variables.

## 2. Open the panel

1. Install Tailscale on the computer or phone you drive from and sign in with the same account.
2. Open the panel's address. Choose the language at the top.
3. Create the administrator with a username of 2 to 32 characters, a password of at least 12 and the setup key. There is no default password.

More accounts can be added under **Settings**: pilots can drive, viewers can only watch.

## 3. Connect the robot

**RobOS Rasta**, the project's own firmware, replaces Makeblock's. The panel first makes a complete copy of the original, so you can go back. mBlock and Makeblock's app do not work with RobOS Rasta. If you want to keep Makeblock's firmware, use [robot.py with mBlock](docs/robot-link.md#robotpy-on-cyberos-with-mblock) instead, without two-way sound.

1. In the panel open **Robot connection**. Enter your network's name and password under **Robot Wi-Fi** and select **Save**. The server keeps them encrypted.
2. Put the robot on a stand so that its wheels turn freely. Connect the CyberPi by USB to the computer with Chrome or Edge, and close mBlock and mLink.
3. Under **Set up over USB** check the server address, select **Connect the CyberPi** and choose the port in the browser's list.
4. Select **Back up and install RobOS**. The copy takes about seven minutes. Nothing is erased before the server has it. Keep the page open and the cable in.
5. The CyberPi restarts, and the panel shows **Online**. Unplug the cable.

## 4. First drive

**These are real motors.** Leave the robot on its stand for the first try and keep a hand near its power switch.

1. Select **Start driving** and press **W** briefly. Both wheels must turn forward. **S** goes back, **A** and **D** turn.
2. Release the key: the wheels must stop.
3. Press button **A** on the CyberPi: the robot stops and stays stopped until button **B**.
4. Try **Emergency stop** in the panel. Only an administrator can reset it.

Now put it on the floor and begin at a low speed. **The robot does not see stairs or edges.** With a game controller, press a button once so that the browser finds it; R2 is gas, L2 reverse and the left stick steers.

## 5. Connect the camera (optional)

Only for the M5Stack Unit CamS3-5MP (U174-B). It joins the Wi-Fi by itself and takes only its power from the robot.

### Install its firmware

Keep the camera off the robot's supply during these steps.

1. With the camera unplugged, join its pins **G0** and **GND** with a jumper wire. This is needed for the first installation only.
2. Plug it into the computer over USB-C. Under **Robot connection → Camera** select **Install the camera firmware** and choose the port.
3. Unplug it, remove the jumper wire, plug it in again and select **Pair the camera**. The picture appears on **Overview**.

### Power it from the robot

Switch the robot off and connect servo port **S3** with the camera's back by two wires:

| Servo port S3 | Camera's back |
| --- | --- |
| 5 V | Right strip, lowest hole, marked **5V** |
| GND | Left strip, lowest hole, marked **G** |
| Signal | Stays empty |

- **Measure first.** Swapped wires can destroy the camera. On the project's own robot the middle pin of S3 has 5 V; which outer pin is GND depends on the side you look from.
- **Never connect USB and S3 at the same time**, and never put 5 V into **G43**.

The [camera guide](docs/robot-link.md#connect-the-camera) has the details, the picture sizes and the SD card.

## 6. Switch on the extras (optional)

- **Recognise people and things**: under **AI Assistant → Camera analysis** tick **Camera analysis** and save. **Balanced** knows 80 kinds of things. For 365 kinds open **Wide model**, read and accept its terms, download it, choose **Wide** under **Model** and save. Its training data is for [academic use only](NOTICE.md#the-wide-model).
- **Map the home**: under **Home map** select **Start mapping**, switch the lights on and drive slowly through every room and back to the start.
- **An assistant**: with Hermes Agent, Ollama or a similar program on the server, choose it under **AI Assistant**. For Hermes select **Connect Hermes** and run the command shown. It drives only while you open **Let the assistant drive** for 1, 5 or 15 minutes. See [operations](docs/operations.md#assistant).

## Upgrade

Run the installer again, the same way as the first time. Data, accounts, settings and ports stay. [Back up](#back-up) first.

- The robot and the camera do not get their firmware by themselves. If **Robot connection** offers a newer one, connect the board by USB and select **Install this version** or, for the camera, **Update over USB**. The network and the pairing stay.
- After new assistant tools, run `hermes gateway restart` once as the user who runs Hermes.

The [changelog](CHANGELOG.md) says what is new.

## Back up

These commands are for an installation in `/opt/robos`. This shortcut lasts until you close the terminal:

```sh
robos() { sudo docker compose -f /opt/robos/current/docker-compose.yml --env-file /opt/robos/.env "$@"; }
```

End driving and recording, then copy with the server stopped:

```sh
mkdir -m 700 robos-backup && cd robos-backup
robos stop
robos cp robos:/storage/server ./server
robos cp robos:/media/robos ./clips
sudo cp /opt/robos/.env ./env
robos start
```

The copy holds accounts, keys and the saved Wi-Fi network: keep it private and encrypted. [Operations](docs/operations.md#backup-restore-and-upgrade) explains how to check and restore it.

## Remove

This stops RobOS and keeps its data. It uses the shortcut from [Back up](#back-up):

```sh
robos --profile ai --profile assistant down
```

To take the panel off your Tailscale network, use the port of its address, 443 if it shows none: `sudo tailscale serve --https=443 off`.

`robos --profile ai --profile assistant down -v` also deletes the accounts, map, recordings and **the copy of Makeblock's firmware**, for good. If you want to go back to Makeblock's firmware, first use **Robot connection → Makeblock backups → Restore**, or download the copy. After that you can delete `/opt/robos`.

## If something does not work

| What you see | What to do |
| --- | --- |
| The installer stops at `tailscale serve` | Switch on MagicDNS and HTTPS certificates in the Tailscale admin console and run it again |
| The panel does not open | Check that Tailscale is on, on the server and on your device. On the server: `robos ps` and `robos logs --tail 100 robos` |
| "Setup key" is asked for and lost | `robos exec robos cat /storage/server/setup-key` |
| The browser lists no USB port | Use Chrome or Edge over HTTPS or on the server itself, a cable that carries data, and close mBlock and mLink |
| The robot stays offline | Check the network's name and password, that it has 2.4 GHz, and that the server still has the address from the installation |
| The camera shows no picture | **Camera → Camera status** names the reason |
| The controller is not found | Open the panel over HTTPS, click into the page and press a button |
| Driving is sluggish with the camera on | Choose 640 × 480 under **Camera**, or a lower rate |

`robos` is the shortcut from [Back up](#back-up). More under [remote driving](docs/robot-link.md#troubleshooting) and [operations](docs/operations.md#troubleshooting). Before you post logs in an issue, remove addresses, names and keys.

---

# Kurulum

[English](#installation)

Boş bir Raspberry Pi'den ilk sürüşe kadar. Sürmek için 1–4. adımlar yeterli; kamera, kamera analizi ve asistan isteğe bağlıdır, sonra da eklenebilir.

1. [Gerekenler](#gerekenler)
2. [Sunucuyu kurun](#1-sunucuyu-kurun)
3. [Paneli açın](#2-paneli-açın)
4. [Robotu bağlayın](#3-robotu-bağlayın)
5. [İlk sürüş](#4-ilk-sürüş)
6. [Kamerayı bağlayın](#5-kamerayı-bağlayın-isteğe-bağlı)
7. [Ek özellikleri açın](#6-ek-özellikleri-açın-isteğe-bağlı)
8. [Yükseltme](#yükseltme), [yedekleme](#yedekleme) ve [kaldırma](#kaldırma)
9. [Bir şey çalışmazsa](#bir-şey-çalışmazsa)

## Gerekenler

| Parça | Not |
| --- | --- |
| CyberPi'li Makeblock mBot2 | RobOS'un sürdüğü tek robot |
| Robotla aynı ağda, sürekli açık bir bilgisayar | Raspberry Pi OS, Debian veya Ubuntu gibi 64 bit Linux. Proje 8 GB'lık bir Raspberry Pi 5'te çalışıyor. Mac ve WSL 2'li Windows için Docker Desktop gerekir; bu yol gerçek bir Mac'te ya da Windows'ta henüz denenmedi |
| 2.4 GHz Wi-Fi | CyberPi ve kamera başka bant tanımaz |
| Chrome veya Edge olan bir bilgisayar ve veri taşıyan USB kablo | Robotun yazılımını kurmak için bir kez. Telefonlar ve Safari USB portuna erişemez |
| [Tailscale](https://tailscale.com) hesabı | HTTPS ve kendi cihazlarınızdan erişim için. Onsuz da olur, ama panel o zaman yalnızca sunucuda açılır |
| İsteğe bağlı: M5Stack Unit CamS3-5MP (U174-B) | Ön kamera; beslemesi için iki erkek-dişi jumper kablo |
| İsteğe bağlı: oyun kolu | Örneğin DualSense; tarayıcının açık olduğu bilgisayara veya telefona bağlanır |

Başlamadan önce modeminizde sunucuya sabit adres verin (DHCP rezervasyonu). Robot bu adresi saklar.

## 1. Sunucuyu kurun

### Raspberry Pi, Debian veya Ubuntu

```sh
curl -fsSL https://github.com/goktugcy/robos/releases/latest/download/install.sh | sudo bash
```

[Kurulum betiği](scripts/install.sh) şunları yapar; isterseniz önce okuyun:

1. Eksikse Docker'ı ve Tailscale'i kurar. Tailscale için sunucuyu hesabınıza bağlayacağınız bir bağlantı gösterir.
2. Sürümü `/opt/robos` altına indirir ve imajları çeker. Çekemezse sunucuda derler; bu, Raspberry Pi 5'te 10–30 dakika sürer.
3. Paneli, kamera analizini ve bu bilgisayardaki asistanlara giden bağlantıyı başlatır.
4. Paneli kendi Tailscale ağınız içinde HTTPS ile yayınlar. İnternetten hiçbir şeye erişilemez.

4. madde için [Tailscale yönetim panelinde](https://login.tailscale.com/admin/dns) **MagicDNS** ve **HTTPS Certificates** seçeneklerini açın.

Sonunda üç bilgi yazar, saklayın:

- **Panel**: tarayıcıda açacağınız adres, `https://….ts.net` gibi
- **Robot link**: sunucunun ağınızdaki adresi ve portu; robot buraya bağlanır
- **Setup key**: kurulum anahtarı; yalnızca ilk yönetici için bir kez gerekir

Sunucudaki diğer hizmetlerin portlarına dokunulmaz: yeni kurulum 8080'den başlayarak ilk boş portu, Tailscale'de de 443, 8443 ve 10000'den ilk boş olanı alır.

### Mac veya WSL 2'li Windows

Docker Desktop'ı açın. Windows'ta WSL entegrasyonunu da açıp WSL terminalini kullanın. Sonra `sudo` olmadan çalıştırın:

```sh
curl -fsSL https://github.com/goktugcy/robos/releases/latest/download/install.sh | bash
```

`~/robos` altına kurulur ve `ROBOS_TAILSCALE=1` verilmedikçe Tailscale'i atlar. Bu yol gerçek bir Mac'te ya da Windows'ta henüz denenmedi.

### Ayarlar

`bash`'ten önce yazın, örneğin `| sudo ROBOS_TAILSCALE=0 bash`. Betik portları, yayınlama biçimini ve `ROBOS_AI` seçimini hatırlar.

| Ayar | Anlamı |
| --- | --- |
| `ROBOS_TAILSCALE=0` | Tailscale yok: panel yalnızca sunucuda, `http://127.0.0.1:8080` adresinde açılır |
| `ROBOS_VERSION=2026.12.8` | En yeni yerine belirli bir sürüm |
| `ROBOS_LAN_IP=192.168.1.20` | Bulunan adres yanlışsa, robotun bağlanacağı sunucu adresi |
| `ROBOS_PORT`, `ROBOS_HTTPS_PORT` | Kendi seçtiğiniz portlar |
| `ROBOS_AI=0` | Kamera analizi olmadan |
| `ROBOS_DIR` | Başka bir klasör |
| `ROBOS_BUILD=1` | İmajları çekmek yerine sunucuda derler |

### Kaynak koddan

Docker'sız çalıştırmak için [Development](README.md#development) bölümüne, depodan Compose ile kurmak ve bütün ortam değişkenleri için [operations](docs/operations.md) belgesine bakın.

## 2. Paneli açın

1. Sürüş yapacağınız bilgisayara veya telefona da Tailscale kurup aynı hesapla girin.
2. Panelin adresini açın. Dili yukarıdan seçin.
3. 2–32 karakterlik bir kullanıcı adı, en az 12 karakterlik bir şifre ve kurulum anahtarıyla yöneticiyi oluşturun. Hazır bir şifre yoktur.

**Ayarlar** sayfasından başka hesaplar ekleyebilirsiniz: pilotlar sürebilir, izleyiciler yalnızca izler.

## 3. Robotu bağlayın

Projenin kendi yazılımı **RobOS Rasta**, Makeblock yazılımının yerine geçer. Panel önce orijinalin tam kopyasını alır, yani geri dönebilirsiniz. RobOS Rasta yüklüyken mBlock ve Makeblock uygulaması çalışmaz. Makeblock yazılımı kalsın istiyorsanız bunun yerine [mBlock ile robot.py](docs/robot-link.md#cyberos-üzerinde-robotpy-mblock-ile) kullanın; onda sesli iletişim yoktur.

1. Panelde **Robot bağlantısı** sayfasını açın. **Robotun Wi-Fi ağı** kartına ağınızın adını ve şifresini girip **Kaydet**'e basın. Sunucu bunları şifreli saklar.
2. Robotu tekerlekleri serbest dönecek şekilde bir desteğe koyun. CyberPi'yi Chrome veya Edge olan bilgisayara USB ile bağlayın, mBlock ve mLink'i kapatın.
3. **USB ile kur** kartında sunucu adresini kontrol edin, **CyberPi'yi bağla**'ya basın ve tarayıcının listesinden portu seçin.
4. **Yedekle ve RobOS'u kur**'a basın. Kopyalama yaklaşık yedi dakika sürer. Kopya sunucuya ulaşmadan hiçbir şey silinmez. Sayfayı kapatmayın, kabloyu çıkarmayın.
5. CyberPi yeniden başlar ve panelde **Çevrimiçi** görünür. Kabloyu çıkarın.

## 4. İlk sürüş

**Bunlar gerçek motorlar.** İlk denemede robot destekte kalsın, eliniz güç anahtarının yakınında olsun.

1. **Sürüşü başlat**'a basın ve **W** tuşuna kısa basın. İki teker de ileri dönmelidir. **S** geri gider, **A** ve **D** döndürür.
2. Tuşu bırakın: tekerlekler durmalıdır.
3. CyberPi'deki **A** tuşuna basın: robot durur ve **B**'ye basılana kadar durur.
4. Panelde **Acil durdur**'u deneyin. Kilidi yalnızca yönetici kaldırabilir.

Şimdi robotu yere koyup düşük hızla başlayın. **Robot merdiveni ve kenarları görmez.** Oyun kolu kullanıyorsanız tarayıcının onu bulması için bir tuşa basın; R2 gaz, L2 geri, sol çubuk direksiyondur.

## 5. Kamerayı bağlayın (isteğe bağlı)

Yalnızca M5Stack Unit CamS3-5MP (U174-B) içindir. Wi-Fi'a kendisi bağlanır, robottan yalnızca güç alır.

### Yazılımını kurun

Bu adımlarda kamera robotun beslemesine bağlı olmasın.

1. Kamera takılı değilken **G0** ve **GND** pinlerini bir jumper kabloyla birleştirin. Bu yalnızca ilk kurulumda gerekir.
2. Kamerayı USB-C ile bilgisayara takın. **Robot bağlantısı → Kamera** kartında **Kamera yazılımını kur**'a basıp portu seçin.
3. Kamerayı çıkarın, jumper kabloyu sökün, yeniden takın ve **Kamerayı eşleştir**'e basın. Görüntü **Genel bakış** sayfasında belirir.

### Robottan besleyin

Robotu kapatın ve **S3** servo portunu kameranın arkasına iki kabloyla bağlayın:

| Servo portu S3 | Kameranın arkası |
| --- | --- |
| 5 V | Sağ sıra, en alt delik, **5V** yazan |
| GND | Sol sıra, en alt delik, **G** yazan |
| Sinyal | Boş kalır |

- **Önce ölçün.** Ters kablo kamerayı bozabilir. Projenin robotunda S3'ün orta pini 5 V'tur; hangi dış pinin GND olduğu baktığınız yöne göre değişir.
- **USB ile S3'ü asla aynı anda bağlamayın** ve **G43** deliğine asla 5 V takmayın.

Ayrıntılar, görüntü boyutları ve SD kart için [kamera rehberine](docs/robot-link.md#kamerayı-bağlayın) bakın.

## 6. Ek özellikleri açın (isteğe bağlı)

- **İnsan ve cisim tanıma**: **YZ Asistanı → Kamera analizi** bölümünde **Kamera analizi**'ni işaretleyip kaydedin. **Dengeli** 80 cisim türü bilir. 365 tür için **Geniş model** bölümünü açın, şartlarını okuyup kabul edin, indirin, **Model** alanında **Geniş**'i seçip kaydedin. Eğitildiği veri seti [yalnızca akademik kullanıma](NOTICE.md#the-wide-model) açıktır.
- **Evin haritası**: **Ev haritası** sayfasında **Haritalamayı başlat**'a basın, ışıkları açın, bütün odaları yavaşça gezip başladığınız yere dönün.
- **Asistan**: Sunucuda Hermes Agent, Ollama veya benzeri bir program varsa **YZ Asistanı** sayfasında seçin. Hermes için **Hermes'i bağla**'ya basıp gösterilen komutu çalıştırın. Asistan yalnızca siz **YZ sürüş izni**'ni 1, 5 veya 15 dakika için açtığınızda sürer. Bkz. [operations](docs/operations.md#assistant).

## Yükseltme

Kurulum komutunu ilk seferki gibi yeniden çalıştırın. Veriler, hesaplar, ayarlar ve portlar korunur. Önce [yedek alın](#yedekleme).

- Robotun ve kameranın yazılımı kendiliğinden yükselmez. **Robot bağlantısı** sayfası daha yenisini gösteriyorsa kartı USB ile bağlayıp **Bu sürümü yükle**'ye, kamerada **USB ile güncelle**'ye basın. Ağ ve eşleşme korunur.
- Asistana yeni araçlar geldiyse Hermes'i çalıştıran kullanıcıyla bir kez `hermes gateway restart` çalıştırın.

Yenilikler [değişiklik listesinde](CHANGELOG.md).

## Yedekleme

Komutlar `/opt/robos` altındaki kurulum içindir. Bu kısayol terminali kapatana kadar geçerlidir:

```sh
robos() { sudo docker compose -f /opt/robos/current/docker-compose.yml --env-file /opt/robos/.env "$@"; }
```

Sürüşü ve kaydı bitirin, sonra sunucu dururken kopyalayın:

```sh
mkdir -m 700 robos-backup && cd robos-backup
robos stop
robos cp robos:/storage/server ./server
robos cp robos:/media/robos ./clips
sudo cp /opt/robos/.env ./env
robos start
```

Kopyada hesaplar, anahtarlar ve kayıtlı Wi-Fi ağı vardır: gizli ve şifreli saklayın. Kopyayı doğrulama ve geri yükleme [operations](docs/operations.md#backup-restore-and-upgrade) belgesindedir.

## Kaldırma

Bu komut RobOS'u durdurur, verilerini korur. [Yedekleme](#yedekleme) bölümündeki kısayolu kullanır:

```sh
robos --profile ai --profile assistant down
```

Paneli Tailscale ağınızdan kaldırmak için adresindeki portu, port yazmıyorsa 443'ü kullanın: `sudo tailscale serve --https=443 off`.

`robos --profile ai --profile assistant down -v` hesapları, haritayı, kayıtları ve **Makeblock yazılımının kopyasını** da kalıcı olarak siler. Makeblock yazılımına dönmek istiyorsanız önce **Robot bağlantısı → Makeblock yedekleri → Geri yükle**'yi kullanın ya da kopyayı indirin. Ardından `/opt/robos` klasörünü silebilirsiniz.

## Bir şey çalışmazsa

| Gördüğünüz | Yapılacak |
| --- | --- |
| Kurulum `tailscale serve` adımında duruyor | Tailscale yönetim panelinde MagicDNS'i ve HTTPS sertifikalarını açıp yeniden çalıştırın |
| Panel açılmıyor | Tailscale hem sunucuda hem cihazınızda açık mı bakın. Sunucuda: `robos ps` ve `robos logs --tail 100 robos` |
| Kurulum anahtarı isteniyor ama kayıp | `robos exec robos cat /storage/server/setup-key` |
| Tarayıcı USB portu göstermiyor | Paneli HTTPS ile ya da sunucunun kendisinde, Chrome veya Edge'de açın; veri taşıyan kablo kullanın; mBlock ve mLink'i kapatın |
| Robot çevrimdışı kalıyor | Ağın adını ve şifresini, 2.4 GHz olduğunu ve sunucunun hâlâ kurulumdaki adreste olduğunu kontrol edin |
| Kamerada görüntü yok | **Kamera** sayfasındaki kamera durumu nedenini yazar |
| Oyun kolu bulunmuyor | Paneli HTTPS ile açın, sayfaya tıklayıp bir tuşa basın |
| Kamera açıkken sürüş ağırlaşıyor | **Kamera** sayfasında 640 × 480'i veya daha düşük bir hızı seçin |

`robos`, [Yedekleme](#yedekleme) bölümündeki kısayoldur. Fazlası [uzaktan sürüş](docs/robot-link.md#sorun-giderme) ve [operations](docs/operations.md#troubleshooting) belgelerinde. GitHub'da sorun bildirirken günlüklerden adresleri, adları ve anahtarları silin.
