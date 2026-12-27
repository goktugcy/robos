import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
const strings = `
overview|Overview|Genel bakış
pilot|Pilot|Sürüş
camera|Camera|Kamera
recordings|Recordings|Kayıtlar
assistant|AI Assistant|YZ Asistanı
automations|Automations|Otomasyonlar
map|Home map|Ev haritası
mapEmpty|There is no map yet. Start mapping and drive the robot through the rooms.|Henüz harita yok. Haritalamayı başlatıp robotu odalarda gezdirin.
mapRecording|mapping|haritalanıyor
mapSearching|The robot does not know where on the map it is. Drive it to a place it has already seen, facing the same way as then.|Robot haritanın neresinde olduğunu bilmiyor. Daha önce gördüğü bir yere götürün ve aynı yöne baktırın.
mapBlind|No place is recognised now, so the map drifts. It needs the camera, the analysis service and a power mode with camera analysis.|Şu an yer tanıma çalışmıyor, bu yüzden harita kayar. Kamera, analiz servisi ve kamera analizine izin veren bir güç modu gerekir.
mapFull|The map is full. Erase it to begin a new one.|Harita doldu. Yenisine başlamak için silin.
mapLost|There is no map yet, or the robot does not know where on it it is.|Henüz harita yok ya da robot haritadaki yerini bilmiyor.
mapNoDrive|The robot cannot drive by itself now. Open the driving permission first, and wait until other tasks end.|Robot şu an kendi başına süremez. Önce YZ sürüş iznini açın ve varsa diğer görevin bitmesini bekleyin.
mapSpots|Spots|Nokta
mapRecognised|Places recognised again|Yeniden tanınan yer
mapMaking|Mapping|Haritalama
mapHow|The robot measures its way with its wheels and gyro and draws obstacles from the distance sensor. When the camera recognises a place, the map is set right. Drive slowly through every room with the lights on and return to where you began. Blurred walls and gaps are normal.|Robot yolunu tekerlekleri ve jiroskopuyla ölçer, engelleri mesafe sensöründen çizer. Kamera bir yeri yeniden tanıyınca harita düzelir. Işıklar açıkken her odayı yavaşça gezdirin ve başladığınız yere dönün. Duvarların dağınık ve boşluklu görünmesi normaldir.
mapStart|Start mapping|Haritalamayı başlat
mapGoOn|Continue mapping|Haritalamaya devam et
mapStop|Stop mapping|Haritalamayı durdur
mapRoam|Let it roam by itself|Kendi dolaşsın
mapRoamHow|Drive it yourself, or open the assistant's driving permission to let it roam by itself. It cannot see stairs or edges.|Kendiniz sürün ya da kendi dolaşması için YZ sürüş iznini açın. Robot merdiveni ve kenarları göremez.
mapPlaces|Rooms and places|Odalar ve yerler
mapName|Name, such as Kitchen|Ad, örneğin Mutfak
mapNameHere|Name this place|Buraya ad ver
mapNoPlaces|Drive the robot into a room and give it a name.|Robotu bir odaya götürüp ad verin.
mapRename|New name|Yeni ad
mapClear|Erase the map|Haritayı sil
mapClearConfirm|Erase the whole map with its places?|Tüm harita ve yerler silinsin mi?
mapCleared|Home map erased|Ev haritası silindi
tool_map_home|Home mapping|Ev haritalama
tool_name_place|Named a place|Yere ad verdi
sensors|Sensors|Sensörler
lighting|Lighting|Aydınlatma
audio|Audio|Ses
display|Display|Ekran
hardware|Robot connection|Robot bağlantısı
outputs|Lights, sound, screen|Işık, ses ve ekran
power|Power management|Güç yönetimi
diagnostics|Diagnostics|Tanılama
settings|Settings|Ayarlar
workspace|Workspace|Çalışma alanı
robot|Robot|Robot
system|System|Sistem
admin|Administrator|Yönetici
viewer|Viewer|İzleyici
online|Online|Çevrimiçi
offline|Robot disconnected|Robot bağlantısı kesildi
disconnected|Offline|Çevrimdışı
stopAll|Emergency stop|Acil durdur
resume|Reset emergency stop|Acil durdurmayı sıfırla
emergency|Emergency stop active|Acil durdurma etkin
reset|Emergency stop reset|Acil durdurma sıfırlandı
profile|Power mode|Güç modu
performance|Performance|Performans
balanced|Balanced|Dengeli
custom|Custom|Özel
customProfile|Custom profile|Özel profil
profileHistory|Profile history|Profil geçmişi
batteryHistory|Battery history|Pil geçmişi
noBattery|Battery data unavailable|Pil verisi alınamıyor
noProfileChanges|No profile changes yet.|Henüz profil değişikliği yok.
defaults|Defaults|Varsayılanlar
maxSpeedCm|Speed limit|Hız sınırı
brightness|Display brightness|Ekran parlaklığı
frameRate|Camera frame rate|Kamera kare hızı
sampleRate|Sensor interval|Sensör aralığı
sound|Sound|Ses
applyPower|Save and activate|Kaydet ve etkinleştir
powerBlocked|The active power profile disables this feature.|Etkin güç profili bu özelliği kapatıyor.
powerStops|Switching profiles ends the driving session. A recording goes on, except in standby.|Profil değiştiğinde sürüş oturumu sona erer. Bekleme dışında kayıt devam eder.
restShort|Everything off|Her şey kapalı
restHelp|Standby uses the least power: the camera, sensors, microphone, screen and lights are off, and recording stops, also to the SD card. The robot stays connected and reports its battery. It wakes at once, and the camera within seconds.|En az pil tüketen mod beklemedir: kamera, sensörler, mikrofon, ekran ve ışıklar kapanır, SD karta kayıt dahil kayıtlar durur. Robot bağlı kalır ve pilini bildirir. Robot hemen, kamera birkaç saniye içinde uyanır.
restOld|The robot or the camera has firmware that cannot switch off in standby yet. Update it over USB under Robot connection.|Robotun veya kameranın yazılımı beklemede kapanmayı henüz bilmiyor. Robot bağlantısı sayfasından USB ile güncelleyin.
restBanner|Standby: the sensors and the camera are off. Choose another power mode to wake the robot.|Bekleme: sensörler ve kamera kapalı. Robotu uyandırmak için başka bir güç modu seçin.
restSensors|The sensors are off in standby. Only the battery is still read.|Beklemede sensörler kapalıdır, yalnızca pil okunur.
camRest|Camera off in standby|Kamera beklemede kapalı
camRestHelp|It returns within seconds after you choose another power mode.|Başka bir güç modu seçince birkaç saniye içinde geri gelir.
camRestSlow|It returns within half a minute after you choose another power mode. Update the camera over USB under Robot connection to have it back within seconds.|Başka bir güç modu seçince yarım dakika içinde geri gelir. Birkaç saniyede gelmesi için kamerayı Robot bağlantısı sayfasından USB ile güncelleyin.
customHelp|The sensor interval affects nonessential readings. Obstacle checks remain active. Camera analysis also requires an enabled vision service.|Sensör aralığı yardımcı ölçümleri etkiler. Engel kontrolü çalışmaya devam eder. Kamera analizi için görüntü işleme hizmeti de açık olmalıdır.
showLess|Show less|Daha az göster
eco|Eco|Ekonomi
standby|Standby|Bekleme
cameraOnly|Camera only|Yalnızca kamera
independent|Independent camera|Bağımsız kamera
startDriving|Start driving|Sürüşü başlat
endDriving|End driving|Sürüşü bitir
driveDock|Show or hide the drive controls|Sürüş kontrollerini göster veya gizle
fullPilot|Open Pilot|Sürüş ekranını aç
owner|Control owner|Sürücü
free|Available|Uygun
you|You|Siz
front|Front camera|Ön kamera
live|LIVE|CANLI
snapshot|Snapshot|Anlık görüntü
record|Start recording|Kaydı başlat
finish|Stop recording|Kaydı durdur
recording|Recording|Kayıt
expand|Full screen|Tam ekran
unavailable|Unavailable|Kullanılamıyor
status|Robot status|Robot durumu
connected|CyberPi connected|CyberPi bağlandı
camConnected|Camera connected|Kamera bağlandı
camStatus|Camera status|Kamera durumu
camOffline|Camera not connected|Kamera bağlı değil
motors|Motors|Motorlar
idle|Idle|Boşta
moving|Moving|Hareketli
ready|Connected|Bağlı
disabled|Disabled|Kapalı
enabled|Enabled|Açık
aiService|AI service|YZ hizmeti
battery|Battery|Pil
speed|Speed|Hız
motorPower|Motor power|Motor gücü
distance|Distance|Mesafe
latency|Latency|Gecikme
signal|Wi-Fi signal|Wi-Fi sinyali
light|Ambient light|Ortam ışığı
telemetry|Telemetry|Telemetri
liveTelemetry|Live telemetry|Canlı telemetri
pastActivities|What the robot did|Robotun etkinlikleri
telemetryHelp|Readings are kept for {days} days, sorted by what the robot did. Drives are kept second by second; of charging, standby and idle time one reading a minute stays after a day. The live values are on the overview and under Sensors.|Ölçümler {days} gün saklanır ve robotun yaptığı işe göre ayrılır. Sürüşler saniye saniye saklanır; şarj, bekleme ve boşta geçen sürede bir günden sonra dakikada bir ölçüm kalır. Canlı değerler Genel bakış ve Sensörler sayfasındadır.
allActivities|All|Tümü
didDrive|Driving|Sürüş
didAi|Assistant's driving|Asistanın sürüşü
covered|Distance covered|Gidilen yol
topSpeed|Top speed|En yüksek hız
nearest|Closest obstacle|En yakın engel
impacts|Stops and knocks|Engel ve çarpma
noActivities|Nothing recorded yet. An activity appears here about a quarter of a minute after it began.|Henüz kayıt yok. Bir etkinlik, başladıktan kısa süre sonra burada görünür.
older|Show older ones|Daha eskileri göster
eraseAll|Delete everything|Tümünü sil
confirmActivity|Delete this activity with its readings?|Bu etkinlik ölçümleriyle birlikte silinsin mi?
confirmTelemetry|Delete all recorded telemetry, including the battery history of the last 24 hours? This cannot be undone.|Son 24 saatin pil geçmişi dahil, kaydedilmiş tüm telemetri silinsin mi? Bu işlem geri alınamaz.
activityDeleted|Telemetry of an activity deleted|Bir etkinliğin telemetrisi silindi
telemetryCleared|All telemetry deleted|Tüm telemetri silindi
missingActivity|This activity no longer exists|Bu etkinlik artık yok
activity|Recent activity|Son etkinlikler
all|View all|Tümünü gör
events|Activity log|Etkinlik günlüğü
notifications|Notifications|Bildirimler
started|Server started|Sunucu başlatıldı
acquired|Pilot session started|Sürüş oturumu başladı
released|Pilot session ended|Sürüş oturumu bitti
connectionLost|Control connection lost|Kontrol bağlantısı kesildi
expired|Command expired|Komut zaman aşımına uğradı
blocked|Obstacle detected|Engel algılandı
lease|The driving session ended. Start driving again.|Sürüş oturumu bitti. Sürüşü yeniden başlatın.
notReady|The robot is not ready to drive|Robot sürüşe hazır değil
refused|Command refused|Komut reddedildi
watchdog|Watchdog stopped movement|Güvenlik zamanlayıcısı hareketi durdurdu
mode|Power mode changed|Güç modu değişti
low|Low battery|Düşük pil
critical|Critical battery level|Kritik pil seviyesi
recordStart|Recording started|Kayıt başladı
recordEnd|Recording saved|Kayıt kaydedildi
deleted|Recording deleted|Kayıt silindi
recorderError|Recording unavailable|Kayıt kullanılamıyor
storage|Not enough storage|Depolama alanı yetersiz
interrupted|Recording interrupted|Kayıt kesildi
stale|Stale telemetry|Güncel olmayan telemetri
restored|Telemetry restored|Telemetri geri geldi
failed|Operation failed|İşlem başarısız
login|Sign in|Oturum aç
logout|Sign out|Oturumu kapat
create|Create administrator|Yönetici oluştur
first|Set up your local workspace|Yerel çalışma alanını kurun
welcome|Sign in to your workspace|Çalışma alanınıza giriş yapın
name|Username|Kullanıcı adı
password|Password|Parola
passwordHint|At least 12 characters|En az 12 karakter
setupKey|Setup key|Kurulum anahtarı
invalid|Check your details and try again.|Bilgilerinizi kontrol edip yeniden deneyin.
exists|Account already exists|Hesap zaten var
denied|Permission denied|İzin verilmedi
limited|Too many requests. Try again later.|Çok fazla istek. Sonra tekrar deneyin.
origin|Origin does not match server settings|Adres sunucu ayarlarıyla eşleşmiyor
busy|Control unavailable|Kontrol kullanılamıyor
reconnecting|Connecting to the server…|Sunucuya bağlanıyor…
menu|Toggle sidebar|Kenar çubuğunu aç veya kapat
close|Close|Kapat
locale|Language|Dil
save|Save|Kaydet
cancel|Cancel|İptal
delete|Delete|Sil
confirmDelete|Permanently delete this clip?|Bu kayıt kalıcı olarak silinsin mi?
download|Download|İndir
noClips|No recordings for this selection|Bu seçim için kayıt yok
allDates|Date|Tarih
clipFrom|From|Başlangıç
clipTo|To|Bitiş
clipEvent|Event|Olay
allEvents|All events|Tüm olaylar
manual|Manual|Manuel
unknownTrigger|Unknown event|Olay bilinmiyor
resetFilters|Clear filters|Filtreleri temizle
manualSettings|Manual recording|Manuel kayıt
browserSettings|Applies to new manual recordings for this source in this browser.|Bu tarayıcıda bu kaynak için başlatacağınız manuel kayıtlara uygulanır.
clipLimit|Stop after|Kayıt süresi
untilStopped|Until stopped|Durdurulana kadar
clipQuality|Video quality|Video kalitesi
compact|Small file|Küçük dosya
standard|Standard|Standart
high|High|Yüksek
showMore|Show more|Daha fazla göster
line|Line sensor|Çizgi sensörü
left|Left|Sol
right|Right|Sağ
forward|Forward|İleri
reverse|Reverse|Geri
stop|Stop motion|Hareketi durdur
heading|Heading|Yön
controls|Drive controls|Sürüş kontrolleri
keyboard|Hold WASD, arrows or a direction. Release to stop.|WASD, ok veya yön tuşlarını basılı tutun. Durmak için bırakın.
precision|Precision mode|Hassas mod
stick|Joystick|Çubuk
keys|Buttons|Düğmeler
gamepad|Gamepad|Oyun kumandası
releasePad|Release the triggers and the left stick|Tetikleri ve sol çubuğu bırakın
padHint|Connect via USB or Bluetooth and press a button while this tab is active. On a PS5 controller, try ×.|USB veya Bluetooth ile bağlayıp bu sekme açıkken bir tuşa basın. PS5 kolunda × tuşunu deneyin.
padWaiting|No controller detected|Kumanda algılanmadı
padConnected|Controller connected|Kumanda bağlandı
padDisconnected|Controller disconnected|Kumanda bağlantısı kesildi
padInsecure|Open RobOS over HTTPS or on localhost to use a controller.|Kumanda için RobOS’u HTTPS veya localhost üzerinden açın.
padUnsupported|This browser does not support gamepad input.|Bu tarayıcı oyun kumandasını desteklemiyor.
padBlocked|This browser has blocked gamepad access. Check site permissions.|Tarayıcı kumandaya erişimi engelledi. Site izinlerini kontrol edin.
padDrawing|Live gamepad inputs|Canlı kumanda görünümü
padPressed|Pressed buttons|Basılan tuşlar
padRaw|Nonstandard layout. Use button and axis numbers to check the mapping.|Standart dışı düzen. Eşlemeyi tuş ve eksen numaralarından kontrol edin.
padInstructions|R2 drives forward and L2 backward unless you assign other buttons: the harder you press, the faster, up to the speed limit. The left stick steers, and the further it leans, the tighter the turn. Without a trigger the stick turns the robot on the spot.|Başka tuş atamadıysanız R2 ileri, L2 geri sürer: ne kadar bastırırsanız hız sınırına kadar o kadar hızlanır. Sol çubuk yön verir; ne kadar yatırırsanız dönüş o kadar keskinleşir. Tetiğe basmadan çubuk robotu olduğu yerde döndürür.
dead|Dead zone|Ölü bölge
sensitivity|Sensitivity|Hassasiyet
invert|Invert steering|Yönü ters çevir
padConfig|Controller settings|Kumanda ayarları
padNoTriggers|This controller does not use the standard layout, so R2 and L2 may not be recognised. Assign its buttons by number below.|Bu kumanda standart düzeni kullanmıyor; R2 ve L2 tanınmayabilir. Tuşlarını aşağıda numaralarına göre atayın.
padVibrate|Vibrate on impacts|Çarpmalarda titret
padTestVibration|Test vibration|Titreşimi dene
padNoVibration|This controller reports no vibration.|Bu kumanda titreşim bildirmiyor.
padButtonValues|Live button values|Canlı tuş değerleri
padArmed|Ready to drive|Sürüşe hazır
padTouched|Touch only|Yalnızca dokunulan tuşlar
padInfo|Device information|Cihaz bilgileri
padSlot|Browser slot|Kumanda dizini
padMapping|Button layout|Tuş düzeni
padCustom|Nonstandard|Standart dışı
padAxes|Axes|Eksen sayısı
padButtons|Buttons|Tuş sayısı
padHaptics|Vibration support|Titreşim desteği
padDualRumble|Dual rumble|Çift titreşim
padTriggerRumble|Trigger rumble|Tetik titreşimi
padReported|Detected|Algılandı
padNotReported|Not reported|Bildirilmedi
padSeen|Time in this tab|Bu sekmedeki süre
padIdDetails|Technical details|Teknik ayrıntılar
padBrowserId|Browser device ID|Tarayıcıdaki cihaz kimliği
padVendor|Vendor ID|Üretici kodu
padProduct|Product ID|Ürün kodu
padPrivacy|The timer starts when this tab detects the controller. The Gamepad API does not report battery level or distinguish USB from Bluetooth. These details stay in this tab.|Süre, bu sekme kumandayı algıladığında başlar. Gamepad API pil seviyesini ve USB veya Bluetooth bağlantı türünü bildirmez. Bu bilgiler sekmede kalır.
threshold|Stop distance|Durma mesafesi
thresholdHelp|Forward driving stops this far from an obstacle. A change ends the driving session.|İleri sürüş engele bu kadar kala durur. Değiştirmek sürüş oturumunu bitirir.
warning|Battery warning|Pil uyarısı
history|History|Geçmiş
current|Current|Anlık
devices|Devices|Cihazlar
controller|Controller|Kontrolcü
readOnly|Monitoring only|Yalnızca izleme
separateDevices|Bench-01 groups one controller and one camera. Pairing never enables motors or automatic recording.|Bench-01 bir kontrolcü ve bir kamerayı birleştirir. Eşleştirme motorları veya otomatik kaydı etkinleştirmez.
unpaired|Not paired|Eşleşmedi
noRobot|No mBot2 is paired yet.|Henüz mBot2 eşleştirilmedi.
noDevice|No device is paired yet. Pair the mBot2 to see its sensors.|Henüz eşleşmiş cihaz yok. Sensörleri görmek için mBot2’yi eşleştirin.
allReadings|All|Tümü
noReadings|No readings to show yet.|Henüz gösterilecek ölçüm yok.
sourceType|Device type|Cihaz türü
testCamera|Test camera|Test kamerası
untested|Hardware untested|Donanımda denenmedi
camInfo|The main camera is set up under Robot connection. This slot takes a device of your own that sends JPEG pictures over HTTPS.|Ana kamera Robot bağlantısı sayfasından kurulur. Bu yuva, HTTPS ile JPEG gönderen kendi cihazınız içindir.
camProvision|Enter the code in your device's own setup. It exchanges the code for its credential as docs/api.md describes.|Kodu cihazınızın kendi kurulumunda kullanın. Cihaz bu kodu docs/api.md dosyasında anlatıldığı gibi kimlik bilgisiyle değiştirir.
bridgeHelp|Back up your current program and disconnect the motors. In mBlock Python, choose CyberPi and upload sensors.py in Upload mode. This replaces the selected program. Close mBlock to release USB.|Mevcut programı yedekleyin ve motorları ayırın. mBlock Python’da CyberPi’yi seçip Upload modunda sensors.py dosyasını yükleyin. Seçili programın üzerine yazılır. USB bağlantısını serbest bırakmak için mBlock’u kapatın.
copyProgram|Copy program|Programı kopyala
cyberCheck|In the project folder, run this USB check with uv and select the port. Create a code once readings appear.|Proje klasöründe uv ile USB kontrolünü çalıştırın ve portu seçin. Ölçümleri gördükten sonra kod oluşturun.
bridgeRun|Run this in the project folder. Select the USB port, wait for a sample and paste the code at the hidden prompt. Keep the terminal open.|Proje klasöründe çalıştırın. USB portunu seçin, ilk ölçümü bekleyin ve kodu gizli giriş alanına yapıştırın. Terminali açık tutun.
outOfRange|Out of range|Menzil dışı
realBatteryHelp|Worked out from the battery's voltage, so it is approximate. It is not updated while the wheels turn.|Pilin voltajından hesaplanır, bu yüzden yaklaşıktır. Tekerlekler dönerken güncellenmez.
chargingHelp|The voltage is higher while charging, so the percentage can read too high until the cable is unplugged.|Şarj sırasında voltaj yükselir; kablo çıkana kadar yüzde olduğundan yüksek görünebilir.
charging|Charging|Şarj oluyor
charged|Fully charged|Şarj doldu
chargeStopped|Charging stopped|Şarj durdu
chargeError|Charging fault|Şarj hatası
onBattery|Not charging|Şarj olmuyor
realSensorsHelp|Live readings from the paired CyberPi. Overview, battery, rules and history use them. This connection cannot drive.|Eşleşen CyberPi'den canlı ölçümler. Genel bakış, pil, kurallar ve geçmiş bunları kullanır. Bu bağlantı robotu süremez.
realSensorsOffline|The paired CyberPi stopped reporting. Values stay empty until the bridge reconnects or the device is unpaired.|Eşleşen CyberPi veri göndermiyor. Köprü yeniden bağlanana veya eşleştirme kaldırılana kadar değerler boş kalır.
loudness|Sound level|Ses seviyesi
orientation|Orientation|Yönelim
pitch|Pitch|Eğim
roll|Roll|Yatış
yaw|Relative yaw|Bağıl dönüş
acceleration|Acceleration|İvme
gyro|Angular speed|Açısal hız
encoderAngles|Encoder angle|Enkoder açısı
encoderSpeeds|Encoder speed|Enkoder hızı
inputs|Buttons and joystick|Düğmeler ve joystick
sensorActive|Active|Etkin
sensorInactive|Inactive|Pasif
sensorGroups|Reporting groups|Veri gelen gruplar
receivedRate|Received|Alım hızı
cyberTrend|Last 60 s · Gaps indicate missing or out-of-range readings.|Son 60 sn · Boşluklar eksik veya menzil dışı ölçümleri gösterir.
issueInvite|Create pairing code|Eşleştirme kodu oluştur
cancelInvite|Cancel code|Kodu iptal et
privateToken|Keep this single-use code private. You can only see it on this page until you leave.|Tek kullanımlık kodu gizli tutun. Sayfadan ayrıldıktan sonra kod tekrar gösterilmez.
pairCode|Pairing code|Eşleştirme kodu
inviteHidden|Waiting for registration. Cancel this code to create another.|Cihazın kaydolması bekleniyor. Yeni kod için mevcut kodu iptal edin.
copy|Copy|Kopyala
copied|Copied|Kopyalandı
hideKey|Hide code|Kodu gizle
revealKey|Show code|Kodu göster
unpair|Unpair device|Eşleştirmeyi kaldır
confirmUnpair|Revoke this device’s access now? Its stream and active recording will stop. Saved clips are kept.|Bu cihazın erişimi kaldırılsın mı? Yayın ve etkin kayıt durur. Kaydedilmiş videolar korunur.
pairHint|Codes expire after five minutes. Only administrators can access this group and its recordings.|Kodlar beş dakika geçerlidir. Bu gruba ve kayıtlarına yalnızca yöneticiler erişebilir.
pairIssued|Pairing code created|Eşleştirme kodu oluşturuldu
inviteCancelled|Pairing code cancelled|Eşleştirme kodu iptal edildi
devicePaired|Device paired|Cihaz eşleştirildi
deviceRevoked|Device access revoked|Cihaz erişimi kaldırıldı
firmware|Firmware|Cihaz yazılımı
missingDevice|The device is no longer registered.|Cihazın kaydı artık yok.
slotBusy|A device or active invitation already occupies this slot.|Bu yuva bir cihaz veya geçerli davet tarafından kullanılıyor.
benchArchive|Bench recordings|Cihaz kayıtları
pairedFeed|Paired camera|Eşleşmiş kamera
waitingFrames|Waiting for a fresh frame|Yeni görüntü bekleniyor
lightsOff|Lights off|Işıkları kapat
lights|CyberPi LEDs|CyberPi LED'leri
lightsHelp|The CyberPi's five LEDs take this colour while the mBot2 is connected. After a stop with button A they stay red until button B.|mBot2 bağlıyken CyberPi'nin beş LED'i bu renge döner. A düğmesiyle durdurulunca B'ye basılana kadar kırmızı kalır.
color|Color|Renk
robotLights|mBot2 lights|mBot2 ışıkları
robotLightsHelp|The eyes are blue LEDs: only their brightness changes. While the light under the robot is on, the line sensor is not read.|Gözler mavi LED’dir, yalnızca parlaklıkları değişir. Robotun altındaki ışık yanarken çizgi sensörü okunmaz.
lineLight|Light under the robot|Robotun altındaki ışık
lineOff|Off|Kapalı
lineRed|Red|Kırmızı
lineGreen|Green|Yeşil
lineBlue|Blue|Mavi
eyeLight|Distance sensor eyes|Mesafe sensörü gözleri
volume|Speaker volume|Hoparlör sesi
speaker|Speaker|Hoparlör
robotScreen|CyberPi screen|CyberPi ekranı
robotSpeakerHelp|Plays on the CyberPi at the volume above, once the wheels stand still.|Yukarıdaki ses seviyesiyle, tekerlekler durunca CyberPi’de çalar.
robotSound|Sound|Ses
playOnRobot|Play on mBot2|mBot2'de çal
toneOnRobot|Beep on mBot2|mBot2'de bip
soundNeedsProgram|The robot plays sounds from program version 23. Update it under Robot connection.|Robot 23. program sürümünden itibaren ses çalar. Robot bağlantısı sayfasından güncelleyin.
muted|Sound is off: raise the volume or choose a power mode with sound.|Ses kapalı: ses seviyesini artırın ya da sesli bir güç modu seçin.
soundUnsupported|This robot program cannot play sounds.|Bu robot programı ses çalamaz.
text|Screen text|Ekran metni
screenShows|The screen shows|Ekranda gösterilen
screenStatus|Connection and battery|Bağlantı ve şarj
screenText|Text|Metin
screenOff|Nothing|Hiçbir şey
screenHelp|The mBot2 redraws its screen only while the wheels stand still, and the status at most once a minute. Letters are shown without accents.|mBot2 ekranını yalnızca tekerlekler dururken, durumu da en fazla dakikada bir yeniler. Harfler aksansız gösterilir.
quiet|Drive, lights, display and sound are disabled in this mode.|Bu modda sürüş, ışıklar, ekran ve ses kapalı.
users|Local users|Yerel kullanıcılar
addUser|Add user|Kullanıcı ekle
role|Role|Yetki
loading|Loading…|Yükleniyor…
add|Add|Ekle
userCreated|Account created|Hesap oluşturuldu
rules|Automation rules updated|Otomasyon kuralları güncellendi
ruleRun|Automation executed|Otomasyon çalıştı
ruleFailed|Automation failed|Otomasyon başarısız
notification|Automation notification|Otomasyon bildirimi
when|When|Koşul
then|Then|Eylem
any|Any power mode|Herhangi bir güç modu
time|Server time|Sunucu saati
interval|Repeat every|Tekrarlama aralığı
intervalSeconds|Interval (s)|Aralık (sn)
intervalHelp|The first interval starts when enabled. A pending action or cooldown can skip a turn.|İlk süre kural açıldığında başlar. Bekleyen bir eylem veya yeniden çalıştırma süresi varsa o tur atlanabilir.
ruleSkipped|Expired actions skipped at startup|Başlangıçta süresi geçmiş eylemler atlandı
ruleNext|Next interval|Sonraki aralık
ruleDue|Action pending|Bekleyen eylem
ruleLast|Last attempt|Son deneme
ruleEdit|Edit rule|Kuralı düzenle
ruleNew|New rule|Yeni kural
ruleEmpty|No rules yet. Add a trigger and choose up to five actions.|Henüz kural yok. Bir tetikleyici ve en fazla beş eylem seçin.
ruleEmptyViewer|No rules configured.|Henüz kural yok.
ruleReplace|Changing this rule cancels its pending action and resets its timers.|Kuralı değiştirmek bekleyen eylemi iptal eder ve sayaçları sıfırlar.
ruleDelete|Delete this rule and cancel its pending action?|Bu kural silinsin ve bekleyen eylemi iptal edilsin mi?
ruleLimit|Choose up to five actions.|En fazla beş eylem seçin.
ruleMax|The limit is 50 rules.|En fazla 50 kural eklenebilir.
ruleLocal|Daily schedules use server time. Activity times use your browser’s time zone.|Günlük programlarda sunucu saati, işlem zamanlarında tarayıcının saat dilimi kullanılır.
savingRule|Saving…|Kaydediliyor…
cooldown|Cooldown (s)|Yeniden çalıştırma süresi (sn)
delay|Delay (s)|Gecikme (sn)
notify|Notify|Bildirim gönder
vision|Camera analysis|Kamera analizi
motion|Motion detected|Hareket algılandı
object|Object detected|Nesne algılandı
objectLabel|Object|Nesne
visionModel|Model|Model
model_fast|Fast|Hızlı
model_balanced|Balanced|Dengeli
model_accurate|Accurate|Hassas
model_wide|Wide (365 objects)|Geniş (365 cisim)
wideModel|Wide model: 365 kinds of objects|Geniş model: 365 cisim türü
wideHelp|Also knows cabinets, lamps, boxes, carpets, trash cans and more. It takes about two and a half times as long as Balanced. While the robot drives to something that Balanced knows, Balanced takes over.|Dolap, lamba, kutu, halı, çöp kutusu gibi cisimleri de tanır. Dengeli modelden yaklaşık iki buçuk kat uzun sürer. Robot, Dengeli modelin bildiği bir şeye giderken işi Dengeli model devralır.
wideTerms|RobOS does not include this model. The server downloads it from Hugging Face (42 MB). It was trained on Objects365, whose terms allow academic use only, so do not regard it as cleared for commercial use.|Bu model RobOS’un içinde gelmez. Sunucu onu Hugging Face’ten indirir (42 MB). Eğitildiği Objects365 veri seti yalnızca akademik kullanıma açıktır; bu yüzden modeli ticari kullanıma uygun saymayın.
wideAccept|I have read this and accept the terms|Okudum, şartları kabul ediyorum
wideSource|Model and terms|Model ve şartlar
wideGet|Download the model|Modeli indir
wideLoading|Downloading|İndiriliyor
wideReady|Wide model downloaded|Geniş model indirildi
wideChoose|Downloaded. Choose it above under Model and save.|İndirildi. Yukarıda Model alanından seçip kaydedin.
wideFailed|The wide model could not be downloaded|Geniş model indirilemedi
wideRemove|Delete the model|Modeli sil
wideMissing|Download the wide model first|Önce geniş modeli indirin
visionModelHelp|Accurate finds smaller and more distant things but takes several times as long. If the server cannot keep up with the rate, it analyses less often; driving goes first.|Hassas model daha küçük ve uzak şeyleri bulur ama kat kat uzun sürer. Sunucu seçilen hıza yetişemezse daha seyrek analiz eder; öncelik sürüştedir.
analysisRate|Analysis rate limit|Analiz hızı sınırı
confidence|Minimum confidence|Minimum güven
classFilter|Objects to report|Bildirilecek nesneler
allClasses|All objects|Tüm nesneler
filterHelp|Separate names with commas, for example person, cup. Leave blank for everything. This also applies to alerts and rules.|Adları virgülle ayırın, örneğin insan, bardak. Hepsi için boş bırakın. Uyarılar ve kurallar da buna uyar.
invalidClasses|Use up to 32 names of 60 characters each.|En fazla 32 ad kullanın. Her ad en çok 60 karakter olabilir.
saveVision|Save analysis settings|Analiz ayarlarını kaydet
savedVision|Saved|Kaydedildi
visionChanged|Analysis settings updated|Analiz ayarları güncellendi
detectionHistory|Detection history|Algılama geçmişi
noDetections|No detections for this selection.|Bu seçim için algılama yok.
historyCleared|Detection history cleared|Algılama geçmişi temizlendi
clearHistory|Clear detection history|Algılama geçmişini temizle
clearDetectionConfirm|Delete all detection history? Recordings and audit entries will remain.|Tüm algılama geçmişi silinsin mi? Video kayıtları ve işlem günlüğü korunur.
trackingHelp|Up to 500 events in 24 hours. Each code links boxes across nearby frames. No images are saved here.|Son 24 saatteki en fazla 500 olay gösterilir. Kodlar, yakın karelerdeki kutuları ilişkilendirir. Burada görüntü saklanmaz.
visionHelp|This server has no camera analysis service configured. See docs/operations.md.|Bu sunucuda kamera analizi hizmeti ayarlanmamış. docs/operations.md dosyasına bakın.
visionStopped|The analysis service is not running. On the server, run the RobOS installer again; it starts it.|Analiz hizmeti çalışmıyor. Sunucuda RobOS kurulum komutunu yeniden çalıştırın, hizmeti başlatır.
knownObjects|What it recognises|Tanıyabildikleri
motionOnly|Motion detection only. No object model is loaded.|Yalnızca hareket algılanıyor. Nesne modeli yüklenmedi.
waitingAnalysis|Waiting for a fresh analysis result.|Yeni analiz sonucu bekleniyor.
person|Person detected|İnsan algılandı
visionError|Camera analysis unavailable|Kamera analizi kullanılamıyor
aiOff|Assistant switched off|YZ asistanı kapatıldı
aiOn|Assistant switched on|YZ asistanı açıldı
aiQuery|Assistant consulted|Asistana soruldu
aiAction|AI assistant|YZ asistanı
padAssign|Button functions|Tuş atamaları
padAssignHelp|They work while you are driving, and are kept in this browser. Gas and reverse belong to one button each: choosing them elsewhere moves them.|Yalnızca siz sürerken çalışır ve bu tarayıcıda saklanır. Gaz ve geri birer tuşa aittir; başka tuşa atarsanız oraya taşınır.
padUnassigned|No button is assigned to:|Hiçbir tuşa atanmadı:
pad_none|Nothing|Boş
pad_gas|Gas (forward)|Gaz (ileri)
pad_reverse|Brake / reverse|Fren / geri
pad_stop|Stop the wheels|Dur
pad_end|End driving|Sürüşü bitir
pad_emergency|Emergency stop|Acil durdur
pad_horn|Horn|Korna
pad_photo|Take a photo|Fotoğraf çek
pad_record|Start / stop recording|Kaydı başlat / durdur
pad_precision|Precision mode|Hassas mod
pad_faster|Speed limit up|Hız sınırını artır
pad_slower|Speed limit down|Hız sınırını azalt
pad_lights|LEDs on or off|LED'leri aç / kapat
pad_eyes|Eyes on or off|Gözleri aç / kapat
pad_floor|Next floor light colour|Alt ışık rengini değiştir
pad_talk|My microphone on or off|Mikrofonumu aç / kapat
pad_listen|Robot's microphone on or off|Robotun mikrofonunu aç / kapat
photo|Photo|Fotoğraf
photos|Photos|Fotoğraflar
photoTake|Take a photo|Fotoğraf çek
photosEmpty|No photos yet. Take one here, with the controller or through the assistant.|Henüz fotoğraf yok. Buradan, kumandayla ya da asistana söyleyerek çekebilirsiniz.
photoDeleteConfirm|Delete this photo?|Bu fotoğraf silinsin mi?
noticeStop|Wheels stopped|Tekerlekler durduruldu
noticeNoLight|Saved, but the power mode keeps the lights off.|Kaydedildi ama güç modu ışıkları kapalı tutuyor.
photoTaken|Photo taken|Fotoğraf çekildi
photoDeleted|Photo deleted|Fotoğraf silindi
chat|Conversation|Sohbet
chatEmpty|Ask about the robot or tell it what to do, for example: "How is the battery?", "Dance", "Follow me", "Find a cup and take its photo".|Robotu sorun ya da ne yapacağını söyleyin. Örneğin: "Pil nasıl?", "Dans et", "Beni takip et", "Bir bardak bul ve fotoğrafını çek".
chatOff|Choose an assistant and switch it on.|Bir asistan seçip açın.
chatBusy|Working|Çalışıyor
chatStop|Stop|Durdur
chatClear|Clear the conversation|Sohbeti temizle
aiBusy|The assistant is still answering.|Asistan hâlâ yanıtlıyor.
aiStopped|Stopped.|Durduruldu.
aiSlow|No answer in time. Try a smaller model.|Zamanında yanıt gelmedi. Daha küçük bir model deneyin.
aiFailed|The assistant did not answer|Asistan yanıt vermedi
aiFound|Assistants on the server|Sunucudaki asistanlar
aiSearch|Search again|Yeniden ara
aiNone|None found. RobOS looks for Hermes Agent, Ollama, LM Studio, llama.cpp, vLLM and similar model servers on the computer it runs on. The server has to be running, not only installed.|Bulunamadı. RobOS, çalıştığı bilgisayarda Hermes Agent, Ollama, LM Studio, llama.cpp, vLLM ve benzeri model sunucularını arar. Sunucunun yalnızca kurulu değil, çalışıyor olması da gerekir.
aiForwards|may pass your messages on to a cloud|mesajlarınızı buluta iletebilir
aiNoModels|running, but without a model for conversations|çalışıyor ama içinde sohbet modeli yok
aiGone|Not reachable now:|Şu an ulaşılamıyor:
aiCloud|Cloud|Bulut
aiNoTools|cannot use tools, only talks|araç kullanamaz, yalnızca konuşur
aiEnabled|Assistant on|Asistan açık
aiCan|It may read the sensors and what the camera analysis recognises, change lights, sound, screen and power mode, take photos and record. Driving needs your permission each time.|Sensörleri ve kamera analizinin tanıdıklarını okuyabilir; ışık, ses, ekran ve güç modunu değiştirebilir, fotoğraf çekip kayıt yapabilir. Sürüş için her seferinde sizin izniniz gerekir.
aiPictures|May look at the camera picture|Kamera görüntüsüne bakabilsin
aiPicturesHelp|With a cloud model, and with Hermes if it uses one, the pictures then leave your home and go to that provider. Switched off, the assistant only gets the names of what the analysis recognises.|Bulut modelde (Hermes bulut model kullanıyorsa onda da) görüntüler evinizden çıkıp o sağlayıcıya gider. Kapalıyken asistan yalnızca analizin tanıdığı nesnelerin adını alır.
aiDrive|Let the assistant drive|YZ sürüş izni
aiDriveHelp|At up to half of the robot's speed. It drives without stopping while it explores, goes to something or follows it. The obstacle brake stays on, and touching any control ends the permission. The robot cannot see stairs or edges.|En fazla robotun yarı hızında sürer. Gezerken, bir hedefe giderken ya da takip ederken durmadan ilerler. Engel freni açık kalır; herhangi bir kontrole dokunmanız izni bitirir. Robot merdiveni ve kenarları göremez.
aiMayDrive|The assistant may drive|YZ sürebilir
aiDriving|The assistant is driving|YZ sürüyor
aiDriveEnd|End permission|İzni bitir
aiDriveHere|To let it drive, open the driving permission in the driving panel below.|Sürmesini istiyorsanız aşağıdaki sürüş panelinden YZ sürüş iznini açın.
aiDriveHow|To let it drive, press Start driving, then open the driving permission for 1, 5 or 15 minutes. Keep this tab visible.|Sürmesini istiyorsanız önce Sürüşü başlat'a basın, sonra 1, 5 ya da 15 dakikalık YZ sürüş iznini açın. Bu sekme görünür kalmalı.
aiTask_explore|The assistant is exploring|YZ dolaşıyor
aiTask_approach|The assistant is on its way|YZ hedefe gidiyor
aiTaskEnd|Finished|Bitti
tool_explore|Exploring|Dolaşma
tool_go_to|Going to|Hedefe gitme
tool_follow|Following|Takip
taskEnd_time|time is up|süre doldu
taskEnd_stuck|found no way on|çıkış yolu bulamadı
taskEnd_blind|no distance or camera analysis|mesafe ya da kamera analizi yok
taskEnd_stopped|stopped|durduruldu
taskEnd_reached|reached|ulaştı
taskEnd_lost|not found|bulamadı
aiDriveOn|Assistant may drive|YZ sürüş izni açıldı
aiDriveOff|Assistant's driving permission ended|YZ sürüş izni bitti
aiTool|Assistant|YZ asistanı
hermesPaired|Hermes Agent connected|Hermes Agent bağlandı
hermesRemoved|Hermes Agent disconnected|Hermes Agent bağlantısı kaldırıldı
hermesConnected|connected|bağlı
hermesApart|not connected|bağlı değil
hermesLocked|Found, but not connected yet. Connect it below.|Bulundu ama henüz bağlanmadı. Aşağıdan bağlayın.
hermesModel|uses its own model and memory|kendi modelini ve hafızasını kullanır
hermesIntro|Connected, Hermes answers here, and it can also use the robot from its terminal, Telegram and its other channels.|Bağlayınca Hermes burada yanıt verir; terminalden, Telegram'dan ve diğer kanallarından da robotu kullanabilir.
hermesHelp|Hermes can also use the robot from its terminal, Telegram and its other channels while the assistant is on here.|Asistan burada açıkken Hermes robotu terminalden, Telegram'dan ve diğer kanallarından da kullanabilir.
hermesRun|Run this command on the server, as the user who runs Hermes and without sudo. The code works once, for ten minutes.|Bu komutu sunucuda, Hermes'i çalıştıran kullanıcıyla ve sudo olmadan çalıştırın. Kod bir kez ve on dakika geçerlidir.
hermesConnect|Connect Hermes|Hermes'i bağla
hermesAgain|Connect again|Yeniden bağla
hermesNewCode|New code|Yeni kod
hermesRemove|Disconnect|Bağlantıyı kaldır
hermesRemoveConfirm|Disconnect Hermes? It loses access to the robot at once.|Hermes bağlantısı kaldırılsın mı? Robota erişimi hemen kesilir.
tool_look|Looked at the camera|Kameraya baktı
tool_move|Drove|Sürdü
tool_turn|Turned|Döndü
tool_set_lights|Lights|Işıklar
tool_play_sound|Sound|Ses
tool_show_text|Screen|Ekran
tool_take_photo|Took a photo|Fotoğraf çekti
tool_record_video|Recording|Kayıt
tool_set_power_mode|Power mode|Güç modu
toolStart|started|başladı
toolFinish|finished|bitti
back|back|geri
off|off|kapalı
red|red|kırmızı
green|green|yeşil
blue|blue|mavi
ask|Message to the assistant|Asistana mesaj
send|Send|Gönder
freeSpace|Free disk space|Boş disk alanı
memory|API memory|API belleği
uptime|Uptime|Çalışma süresi
rtt|Command round trip|Komut gidiş dönüşü
heartbeat|Last heartbeat|Son canlılık sinyali
export|Export report|Raporu dışa aktar
server|API server|API sunucusu
recorder|Recorder|Kaydedici
range|Ultrasonic sensor|Ultrasonik sensör
drive|Drive|Sürüş
hours|h|sa
minutes|min|dk
seconds|s|sn
robotLink|mBot2|mBot2
robotLinkHelp|For a CyberPi that keeps Makeblock's firmware. Create a program, upload it with mBlock, and the robot connects to this server and pairs itself. With RobOS on the CyberPi, use Set up over USB instead.|Makeblock yazılımını koruyan CyberPi içindir. Bir program oluşturup mBlock ile yükleyin; robot bu sunucuya bağlanıp kendini eşleştirir. CyberPi'de RobOS varsa bunun yerine USB ile kur bölümünü kullanın.
connection|Connection|Bağlantı
safety|Robot safety|Robot güvenliği
link_ok|Ready|Hazır
link_watchdog|Stopped by the watchdog|Güvenlik zamanlayıcısı durdurdu
link_obstacle|Obstacle stop|Engel nedeniyle durdu
link_latch|Stopped with button A. Press B on the robot.|A tuşuyla durduruldu. Robotta B'ye basın.
robotPending|Waiting for the robot|Robot bekleniyor
wifiName|Wi-Fi name|Wi-Fi adı
wifiPassword|Wi-Fi password|Wi-Fi şifresi
robotWifi|Robot Wi-Fi|Robotun Wi-Fi ağı
robotWifiHelp|The robot joins this network. The server keeps it encrypted and hands it over when a robot is set up.|Robot bu ağa bağlanır. Sunucu bilgileri şifreli saklar ve robot kurulurken ona aktarır.
noNetwork|Save the robot’s Wi-Fi network and check the server address first.|Önce robotun Wi-Fi ağını kaydedin ve sunucu adresini kontrol edin.
networkSaved|Robot Wi-Fi saved|Robotun Wi-Fi ağı kaydedildi
networkForgotten|Robot Wi-Fi forgotten|Robotun Wi-Fi ağı unutuldu
changeWifi|Change|Değiştir
forgetWifi|Forget|Unut
confirmForgetWifi|Forget the saved Wi-Fi network? The program already on the robot keeps it.|Kayıtlı Wi-Fi ağı unutulsun mu? Robottaki program bu ağı kullanmaya devam eder.
serverAddress|Server address|Sunucu adresi
serverAddressHelp|The LAN address of the computer serving this panel. The robot must reach it on this port.|Bu paneli sunan bilgisayarın yerel ağ adresi. Robot bu porta erişebilmelidir.
port|Port|Port
createProgram|Create robot program|Robot programını oluştur
programSteps|In mBlock choose CyberPi, Python and Upload mode. Replace the code with this program and upload it. The invitation inside works once and expires in 5 minutes.|mBlock'ta CyberPi, Python ve Yükle (Upload) modunu seçin. Kodu bu programla değiştirip yükleyin. İçindeki davet tek kullanımlıktır ve 5 dakikada geçersiz olur.
programPrivate|The program contains your Wi-Fi password. Keep it private.|Program Wi-Fi şifrenizi içerir. Kimseyle paylaşmayın.
linkDisabled|The robot link is off on this server (ROBOS_ROBOT_PORT=0).|Bu sunucuda robot bağlantısı kapalı (ROBOS_ROBOT_PORT=0).
unpairRobot|Unpair robot|Robot eşleşmesini kaldır
confirmUnpairRobot|Unpair the mBot2? It disconnects at once and needs a new program to pair again.|mBot2 eşleşmesi kaldırılsın mı? Bağlantı hemen kesilir, yeniden eşleşmek için yeni program gerekir.
realDriveWarning|Real motors. Test with the wheels lifted first. Button A on the robot stops it at any time.|Gerçek motorlar. Önce tekerlekler havadayken deneyin. Robottaki A tuşu her an durdurur.
robotOffline|The robot is not online.|Robot çevrimiçi değil.
robotSensorsHelp|Live readings from the paired mBot2. Overview, battery, rules and history use them.|Eşleşen mBot2'den canlı ölçümler. Genel bakış, pil, kurallar ve geçmiş bunları kullanır.
robotSensorsOffline|The paired mBot2 is not connected. Values stay empty until it reconnects or is unpaired.|Eşleşen mBot2 bağlı değil. Yeniden bağlanana veya eşleşme kaldırılana kadar değerler boş kalır.
robotInvited|Robot program created|Robot programı oluşturuldu
robotPaired|Robot paired|Robot eşleşti
robotOnline|Robot connected|Robot bağlandı
robotDisconnected|Robot disconnected|Robot bağlantısı kesildi
robotRejected|Robot frame rejected|Robot mesajı reddedildi
robotRevoked|Robot unpaired|Robot eşleşmesi kaldırıldı
target|Drive target changed|Sürüş hedefi değişti
targetChanged|Drive target changed|Sürüş hedefi değişti
robotTiming|Robot loop|Robot döngüsü
robotAddress|Local IP|Yerel IP
lastKnown|last known|son bilinen
lastDrop|Last disconnect|Son kopma
updateProgram|Update robot program|Robot programını güncelle
robotProgram|Robot program for mBlock|mBlock için robot programı
programOutdated|A newer version is ready.|Yeni sürüm hazır.
programCurrent|For a CyberPi with Makeblock's firmware: renew the program here, for example for another network. RobOS on the CyberPi is updated under Set up over USB.|Makeblock yazılımlı CyberPi için: programı buradan yenileyebilirsiniz, örneğin Wi-Fi ağı değiştiğinde. CyberPi'deki RobOS ise USB ile kur bölümünden güncellenir.
usbSetup|Set up over USB|USB ile kur
usbHelp|Connect the CyberPi to this computer with its USB cable. The panel can install RobOS, update it and pair the robot. Close mBlock and mLink first, and lift the wheels off the ground.|CyberPi'yi USB kablosuyla bu bilgisayara bağlayın. Panel RobOS'u kurabilir, güncelleyebilir ve robotu eşleştirebilir. Önce mBlock ve mLink'i kapatın, tekerlekleri havaya kaldırın.
usbUnsupported|USB setup needs Chrome or Edge on a computer, with the panel opened over HTTPS.|USB ile kurulum için paneli bilgisayarda Chrome veya Edge ile ve HTTPS adresinden açın.
noFirmware|This server does not include the CyberPi firmware. Install a released panel version.|Bu sunucuda CyberPi yazılımı yok. Panelin yayınlanmış bir sürümünü kurun.
usbConnect|Connect the CyberPi|CyberPi'yi bağla
usbOther|Connect again|Yeniden bağla
usbOnBoard|On the CyberPi|CyberPi'de
usbServer|The robot will connect to|Robotun bağlanacağı sunucu
usbNewest|This panel installs|Panelin kuracağı sürüm
board_robos|RobOS|RobOS
board_other|Makeblock or another firmware|Makeblock veya başka bir yazılım
board_empty|No firmware|Yazılım yok
installHelp|First the whole Makeblock firmware is saved on this server, which takes 6 to 12 minutes. Then it is erased and RobOS is installed and paired.|Önce Makeblock yazılımının tamamı bu sunucuya yedeklenir; bu 6-12 dakika sürer. Sonra silinir, RobOS kurulur ve eşleştirilir.
installSaved|A backup of this CyberPi is already saved, so only the installation is left. Back up again first if you have changed programs in mBlock since.|Bu CyberPi'nin yedeği zaten kayıtlı, yalnızca kurulum kaldı. O zamandan beri mBlock'ta program değiştirdiyseniz önce yeniden yedekleyin.
usbInstall|Back up and install RobOS|Yedekle ve RobOS'u kur
usbInstallOnly|Install RobOS|RobOS'u kur
usbReinstall|Install from scratch|Sıfırdan kur
usbBackup|Only back up|Yalnızca yedekle
usbUpdate|Install this version|Bu sürümü yükle
usbPair|Pair over USB|USB ile eşleştir
usbSend|Send network and server|Ağ ve sunucu bilgisini gönder
confirmInstall|Replace the firmware on the CyberPi with RobOS? mBlock programs and the Makeblock app stop working until you restore the backup.|CyberPi'deki yazılım silinip RobOS kurulsun mu? Yedeği geri yükleyene kadar mBlock programları ve Makeblock uygulaması çalışmaz.
confirmReinstall|Erase the CyberPi and install RobOS from scratch?|CyberPi silinip RobOS sıfırdan kurulsun mu?
confirmInstallPaired|The robot paired with this panel is unpaired and this CyberPi takes its place.|Bu panelle eşleşmiş robotun eşleşmesi kaldırılır, yerini bu CyberPi alır.
usbStay|Keep this tab visible and the cable connected until it is finished.|Bitene kadar bu sekmeyi açık ve görünür tutun, kabloyu çıkarmayın.
usb_connect|Connecting to the CyberPi|CyberPi'ye bağlanılıyor
usb_backup|Reading the current firmware|Mevcut yazılım okunuyor
usb_upload|Saving the backup on the server|Yedek sunucuya kaydediliyor
usb_download|Fetching the backup|Yedek sunucudan alınıyor
usb_erase|Erasing the CyberPi|CyberPi siliniyor
usb_write|Installing RobOS|RobOS yükleniyor
usb_restore|Restoring the backup|Yedek geri yükleniyor
usb_settings|Sending the network and the pairing|Ağ ve eşleşme bilgisi gönderiliyor
usbInstalled|RobOS is installed. The robot connects in a few seconds.|RobOS kuruldu. Robot birkaç saniye içinde bağlanır.
usbUpdated|The new version is on the robot. Its network and pairing stayed.|Yeni sürüm robotta. Ağ ve eşleşme bilgisi korundu.
usbPaired|Sent. The robot connects in a few seconds.|Gönderildi. Robot birkaç saniye içinde bağlanır.
usbBackedUp|The backup is saved.|Yedek kaydedildi.
usbRestored|The backup is back on the CyberPi. To use it with this panel again, install RobOS.|Yedek CyberPi'ye geri yüklendi. Bu panelle yeniden kullanmak için RobOS'u kurun.
usbBusy|The USB port is in use or was unplugged. Close mBlock and mLink, then try again.|USB bağlantı noktası kullanımda veya kablo çıkmış. mBlock ve mLink'i kapatıp yeniden deneyin.
usbSilent|The board does not answer. Check the cable and that the CyberPi is on.|Kart yanıt vermiyor. Kabloyu ve CyberPi'nin açık olduğunu kontrol edin.
usbLost|The USB connection dropped too often. Try another cable or port, then start again; the CyberPi can always be written again.|USB bağlantısı çok sık koptu. Başka bir kablo veya yuva ile yeniden başlatın; CyberPi'ye her zaman yeniden yazılabilir.
usbWrongBoard|This is not a CyberPi: an ESP32 with 8 MB of flash is expected.|Bu kart CyberPi değil: 8 MB belleği olan bir ESP32 bekleniyor.
usbLocked|This chip is locked and may refuse other firmware. Nothing was changed.|Bu çip kilitli, başka bir yazılımı kabul etmeyebilir. Hiçbir şey değiştirilmedi.
usbNoRobos|RobOS did not answer on the CyberPi. Connect it again and check which firmware it has.|CyberPi'deki RobOS yanıt vermedi. Yeniden bağlayıp hangi yazılımın olduğuna bakın.
backups|Makeblock backups|Makeblock yedekleri
backupsHelp|Copies of what was on a CyberPi before RobOS. They hold the Wi-Fi password stored there, so the server keeps them encrypted. Download one to have a copy of your own, and keep it private.|RobOS'tan önce CyberPi'de olan yazılımın kopyaları. İçlerinde oradaki Wi-Fi şifresi de bulunduğu için sunucu bunları şifreli saklar. Kendinizde de kalsın isterseniz indirin ve kimseyle paylaşmayın.
backupAdded|added from a file|dosyadan eklendi
restoreBackup|Restore|Geri yükle
restoreNeedsBoard|Connect the CyberPi above to restore a backup.|Yedeği geri yüklemek için önce yukarıdan CyberPi'yi bağlayın.
confirmRestore|Put this backup back on the CyberPi? RobOS is erased. Driving, sensors, sound and everything else in this panel stop working with the robot until you install RobOS again.|Bu yedek CyberPi'ye geri yüklensin mi? RobOS silinir. RobOS'u yeniden kurana kadar bu paneldeki sürüş, sensörler, ses ve diğer özellikler robotla çalışmaz.
confirmOtherBoard|This backup was read from another CyberPi.|Bu yedek başka bir CyberPi'den alınmış.
confirmDeleteBackup|Delete this backup from the server? Without a copy the Makeblock firmware cannot be restored from here.|Bu yedek sunucudan silinsin mi? Kopyası yoksa Makeblock yazılımı buradan geri yüklenemez.
addBackup|Add a backup file (.bin)|Yedek dosyası ekle (.bin)
badBackup|This is not a full 8 MB CyberPi backup.|Bu dosya 8 MB'lık tam bir CyberPi yedeği değil.
backupsFull|Five backups are saved already. Delete one first.|Zaten beş yedek kayıtlı. Önce birini silin.
missingBackup|The backup is gone or can no longer be read.|Yedek yok veya artık okunamıyor.
backupSaved|CyberPi backup saved|CyberPi yedeği kaydedildi
backupRead|CyberPi backup downloaded|CyberPi yedeği indirildi
backupDeleted|CyberPi backup deleted|CyberPi yedeği silindi
joinTitle|Pair over Wi-Fi|Wi-Fi ile eşleştir
joinWaiting|A robot with RobOS that is on your network and knows this server appears here by itself, for example after you unpaired it. A new robot learns the network over USB first.|Üzerinde RobOS olan, ağınıza bağlı ve bu sunucuyu bilen robot burada kendiliğinden görünür; örneğin eşleşmesini kaldırdıktan sonra. Yeni bir robot ağ bilgisini önce USB ile alır.
joinCompare|Does the robot's screen show the same code? Then press button B on the robot and confirm here.|Robotun ekranında aynı kod mu var? Öyleyse robotta B tuşuna basın ve burada onaylayın.
joinConfirmed|Confirmed on the robot. Confirm here too.|Robotta onaylandı. Burada da onaylayın.
joinWarning|If the codes differ, do not confirm: another device is asking.|Kodlar farklıysa onaylamayın: başka bir cihaz istiyor demektir.
joinApprove|The codes match, pair|Kodlar aynı, eşleştir
joinGone|This code is no longer valid. Compare the new one.|Bu kod artık geçerli değil. Yeni kodu karşılaştırın.
voice|Two-way sound|Sesli iletişim
listenRobot|Listen to the robot|Robotu dinle
robotMicrophone|Robot’s microphone|Robotun mikrofonu
myMicrophone|My microphone|Mikrofonum
voiceHelp|Your voice plays on the robot's speaker. The robot's microphone pauses while it plays, and its screen shows when somebody listens. Nothing is recorded.|Sesiniz robotun hoparlöründen çıkar. O sırada robotun mikrofonu susar; dinleme açıkken bu, robotun ekranında yazar. Hiçbir ses kaydedilmez.
voiceBusy|Speaking through the robot now:|Şu anda robottan konuşan:
voiceMuted|Speaker volume is 0. Raise it under Lights, sound, screen to talk. Listening works.|Hoparlör sesi 0. Konuşmak için Işık, ses ve ekran sayfasından yükseltin. Dinleme çalışır.
voicePower|The power mode turns the speaker off. Listening works.|Güç modu hoparlörü kapatıyor. Dinleme çalışır.
voiceNeedsHttps|The browser allows sound only over HTTPS or on the server itself. Open the panel at its HTTPS address.|Tarayıcı sese yalnızca HTTPS üzerinden veya sunucunun kendisinde izin verir. Paneli HTTPS adresinden açın.
voiceNeedsFirmware|This needs RobOS's own CyberPi firmware, version 31 or newer.|Bunun için CyberPi'de RobOS'un kendi yazılımı gerekir (sürüm 31 veya üstü).
voiceLost|The sound connection was lost. Switch it on again.|Ses bağlantısı kesildi. Yeniden açın.
microphoneDenied|The browser did not allow the microphone.|Tarayıcı mikrofona izin vermedi.
microphoneMissing|No microphone could be opened.|Mikrofon açılamadı.
voiceOn|Two-way sound on|Sesli iletişim açıldı
voiceOff|Two-way sound off|Sesli iletişim kapandı
camSettings|Picture|Görüntü ayarları
camSize|Picture size|Görüntü boyutu
camSizeHelp|1280 × 720 is the best choice for driving. 640 × 480 is the smoothest, up to 30 pictures a second in daylight. 1920 × 1080 is the sharpest, with a narrower view and at most 11 pictures a second. More light means a longer exposure and a lower rate. The power mode limits the rate as well. The size cannot change during a single recording.|Sürüş için en uygunu 1280 × 720'dir. En akıcısı 640 × 480'dir, gün ışığında saniyede 30 kareye çıkar. En neti 1920 × 1080'dir, ama daha dar bir alan gösterir ve saniyede en çok 11 kare verir. Karanlık ortam seçenekleri pozlamayı uzatır, kare hızı düşer. Güç modu da hızı sınırlar. Tek seferlik kayıt sırasında boyut değiştirilemez.
camLight|Light around the camera|Ortam ışığı
camLight_day|Daylight, smoothest|Gün ışığı, en akıcı
camLight_room|Indoors, about 17 FPS|Ev içi, yaklaşık 17 FPS
camLight_dim|Dim room, about 11 FPS|Loş oda, yaklaşık 11 FPS
camLight_dark|Dark, brightest, about 8 FPS|Karanlık, en aydınlık, yaklaşık 8 FPS
camFlip|Turn the picture upside down|Görüntüyü baş aşağı çevir
camPicture|Picture|Görüntü
camSignal|Wi-Fi signal|Wi-Fi sinyali
camLimit|Frame rate limit|Kare hızı sınırı
camSetup|Set up the camera|Kamerayı kur
camNoPicture|Connected, no picture|Bağlı, görüntü yok
camPending|Waiting for the camera|Kamera bekleniyor
camStep1|First installation only: with the camera unplugged, join its pins G0 and GND with a jumper wire. Then plug it into this computer with the USB-C adapter from its box.|Yalnızca ilk kurulumda: kamera takılı değilken G0 ve GND pinlerini jumper kabloyla birleştirin. Sonra kutusundan çıkan USB-C adaptörüyle bu bilgisayara takın.
camStep2|Press Install and choose the port, usually "USB JTAG/serial debug unit".|Yazılımı kur düğmesine basıp bağlantı noktasını seçin; adı genellikle "USB JTAG/serial debug unit" olur.
camStep3|Unplug the camera, remove the jumper wire, plug it in again and press Pair.|Kameranın USB kablosunu çıkarın, jumper kabloyu sökün, yeniden takın ve Eşleştir düğmesine basın.
camStep4|Unplug USB. On the robot the camera needs only 5 V and GND. Never connect USB and the robot's 5 V together.|USB'yi çıkarın. Kamera robotta yalnızca 5 V ve GND kullanır. USB ile robotun 5 V hattını asla aynı anda bağlamayın.
camInstall|Install the camera firmware|Kamera yazılımını kur
camUpdate|Update over USB|USB ile güncelle
camPair|Pair the camera|Kamerayı eşleştir
unpairCamera|Unpair camera|Kamera eşleşmesini kaldır
confirmUnpairCamera|Unpair the camera? It disconnects at once and needs USB to pair again.|Kamera eşleşmesi kaldırılsın mı? Bağlantı hemen kesilir, yeniden eşleştirmek için USB gerekir.
confirmCamInstall|Install RobOS on the camera? This replaces M5Stack's firmware, which this panel does not back up. M5Stack offers it in its M5Burner program.|Kameraya RobOS kurulsun mu? M5Stack yazılımının yerine geçer ve panel onu yedeklemez. M5Stack bu yazılımı M5Burner programında sunar.
confirmCamUpdate|Install this version on the camera? Its network and pairing stay.|Kameraya bu sürüm yüklensin mi? Ağ ve eşleşme bilgisi korunur.
noCameraFirmware|This server has no camera firmware to install.|Bu sunucuda kurulacak kamera yazılımı yok.
cam_connect|Connecting to the camera|Kameraya bağlanılıyor
cam_write|Installing RobOS on the camera|RobOS kameraya yükleniyor
cam_settings|Sending the network and the pairing|Ağ ve eşleşme bilgisi gönderiliyor
camInstalled|RobOS is on the camera. Unplug it, remove the jumper wire, plug it in again and press Pair.|RobOS kamerada. USB'yi çıkarın, jumper kabloyu sökün, yeniden takın ve Eşleştir düğmesine basın.
camUpdated|The new version is on the camera. Unplug it, remove the jumper wire if there is one, and power it again.|Yeni sürüm kamerada. USB'yi çıkarın, takılıysa jumper kabloyu sökün ve kameraya yeniden güç verin.
camSent|Sent. The camera connects in a few seconds.|Gönderildi. Kamera birkaç saniye içinde bağlanır.
camBusy|The USB port is in use or the camera was unplugged. Close other programs that use it, then try again.|USB bağlantı noktası kullanımda veya kamera çıkarılmış. Bu bağlantıyı kullanan diğer programları kapatıp yeniden deneyin.
camSilent|The camera does not answer. Unplug it, join G0 and GND, plug it in and try again.|Kamera yanıt vermiyor. USB'yi çıkarın, G0 ile GND'yi birleştirin, yeniden takıp deneyin.
camLost|The USB connection dropped too often. Try another cable or port and start again; the camera can always be written again.|USB bağlantısı çok sık koptu. Başka bir kablo veya yuva ile yeniden başlatın; kameraya her zaman yeniden yazılabilir.
camWrongBoard|This is not the Unit CamS3-5MP: an ESP32-S3 with 16 MB of flash is expected.|Bu kart Unit CamS3-5MP değil: 16 MB belleği olan bir ESP32-S3 bekleniyor.
camNoRobos|RobOS did not answer on the camera. Is the jumper wire off, and was the camera plugged in again after the installation?|Kameradaki RobOS yanıt vermedi. Jumper kablo söküldü mü, kurulumdan sonra kamera yeniden takıldı mı?
card|SD card|SD kart
cardState|State|Durum
cardRecord|Record to the SD card|SD karta kayıt yap
cardStopNow|Stop recording to the card|SD karta kaydı durdur
cardWhenFull|When the card is full|Kart dolunca
card_delete|Delete the oldest recording and go on|En eski kaydı sil, kayda devam et
card_stop|Stop recording|Kaydı durdur
cardRate|Pictures per second on the card|Karta saniyede kare
cardSpace|Free space|Boş alan
cardFiles|Recordings on the card|Karttaki kayıt sayısı
card_none|No card|Kart yok
card_unreadable|Card cannot be read|Kart okunamıyor
card_ready|Ready|Hazır
card_recording|Recording|Kaydediyor
card_full|Card full, stopped|Kart dolu, kayıt durdu
card_error|Card error|Kart hatası
cardWaiting|Sent when the camera connects|Kamera bağlanınca iletilir
cardHelp|Recording goes on while nobody drives, with the panel closed and without Wi-Fi, as long as the camera has power, and starts again by itself after a restart. Files are five minutes long. To watch them, stop the recording, take the card out and open the folder "robos" on a computer.|Kayıt; kimse sürmezken, panel kapalıyken ve Wi-Fi yokken de kamerada güç olduğu sürece devam eder, yeniden başlayınca kendiliğinden sürer. Dosyalar beşer dakikalıktır. İzlemek için kaydı durdurup kartı çıkarın ve bilgisayarda "robos" klasörünü açın.
cardFormatHelp|The camera reads FAT32 cards. Cards of 64 GB and more usually come as exFAT and must be formatted once.|Kamera FAT32 kartları okur. 64 GB ve üzeri kartlar genellikle exFAT gelir ve bir kez biçimlendirilmelidir.
cardFormatNow|Format the card|Kartı biçimlendir
confirmCardFormat|Format the card in the camera? Everything on it is deleted.|Kameradaki kart biçimlendirilsin mi? Üzerindeki her şey silinir.
cardNotUnreadable|Only a card that the camera cannot read can be formatted here.|Buradan yalnızca kameranın okuyamadığı kart biçimlendirilebilir.
serverRecording|Continuous recording on the server|Sunucuya sürekli kayıt
serverRecord|Record to the server|Sunucuya kayıt yap
serverStopNow|Stop recording to the server|Sunucuya kaydı durdur
serverWhenFull|When the storage is full|Alan dolunca
server_off|Off|Kapalı
server_recording|Recording|Kaydediyor
server_waiting|Waiting for the camera|Kamera bekleniyor
server_full|Storage full, stopped|Alan dolu, kayıt durdu
serverHelp|Recording goes on with the panel closed and starts again by itself when the camera returns. It appears below in files of ten minutes, which you can play and download. Deleting for room touches only continuous recordings. The red button on the picture makes a single recording; while this one runs, it stops it.|Kayıt, panel kapalıyken de sürer ve kamera geri gelince kendiliğinden devam eder. Onar dakikalık dosyalar aşağıdaki listeye düşer, oradan izleyip indirebilirsiniz. Yer açmak için yalnızca sürekli kayıtlar silinir. Görüntünün üstündeki kırmızı düğme tek seferlik kayıt yapar; sürekli kayıt açıkken onu durdurur.
continuous|Continuous|Sürekli kayıt
serverStart|Continuous recording switched on|Sunucuya sürekli kayıt açıldı
serverStop|Continuous recording switched off|Sunucuya sürekli kayıt kapatıldı
serverFull|Storage full, continuous recording stopped|Alan doldu, sürekli kayıt durdu
cardStart|Recording to the SD card switched on|SD karta kayıt açıldı
cardStop|Recording to the SD card switched off|SD karta kayıt kapatıldı
cardFull|SD card full, recording stopped|SD kart doldu, kayıt durdu
cardMissing|SD card recording is on, but the camera has no usable card|SD karta kayıt açık ama kamerada kullanılabilir kart yok
cardFormat|SD card is being formatted|SD kart biçimlendiriliyor
cameraInvited|Camera pairing started|Kamera eşleştirmesi başlatıldı
cameraPaired|Camera paired|Kamera eşleşti
cameraOnline|Camera connected|Kamera bağlandı
cameraDisconnected|Camera disconnected|Kamera bağlantısı kesildi
cameraRevoked|Camera unpaired|Kamera eşleşmesi kaldırıldı
recordingNow|Stop the recording first.|Önce kaydı durdurun.
updateSteps|This program keeps the robot's pairing. Upload it with mBlock in Upload mode, as before.|Bu program robotun eşleşmesini korur. Önceki gibi mBlock'ta Yükle (Upload) moduyla yükleyin.
`
  .trim()
  .split('\n')
  .map((line) => line.split('|'))
const dict = (index: number) => ({
  translation: Object.fromEntries(strings.map((row) => [row[0], row[index]])),
})
void i18n.use(initReactI18next).init({
  lng: localStorage.lang || 'en',
  fallbackLng: 'en',
  resources: { en: dict(1), tr: dict(2) },
  interpolation: { escapeValue: false },
})
i18n.on('languageChanged', (l) => {
  document.documentElement.lang = localStorage.lang = l
})
document.documentElement.lang = i18n.language
export const t = (key: string) => String(i18n.t(key))
export default i18n
