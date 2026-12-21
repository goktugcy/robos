import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
const strings = `
overview|Overview|Genel bakış
pilot|Pilot|Sürüş
camera|Camera|Kamera
recordings|Recordings|Kayıtlar
assistant|AI Assistant|YZ Asistanı
automations|Automations|Otomasyonlar
sensors|Sensors|Sensörler
lighting|Lighting|Aydınlatma
audio|Audio|Ses
display|Display|Ekran
hardware|Hardware|Donanım
power|Power management|Güç yönetimi
diagnostics|Diagnostics|Tanılama
settings|Settings|Ayarlar
workspace|Workspace|Çalışma alanı
robot|Robot|Robot
system|System|Sistem
admin|Administrator|Yönetici
viewer|Viewer|İzleyici
simulation|Simulation|Simülasyon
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
eco|Eco|Ekonomi
standby|Standby|Bekleme
cameraOnly|Camera only|Yalnızca kamera
independent|Independent camera|Bağımsız kamera
enterPilot|Start pilot|Sürüşü başlat
take|Take control|Kontrolü al
leave|Release control|Kontrolü bırak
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
camOffline|Camera disconnected|Kamera bağlantısı kesildi
motors|Motors|Motorlar
idle|Idle|Boşta
moving|Moving|Hareketli
ready|Connected|Bağlı
disabled|Disabled|Kapalı
enabled|Enabled|Açık
aiService|AI service|YZ hizmeti
battery|Battery|Pil
runtime|Estimated runtime|Tahmini süre
speed|Speed|Hız
distance|Distance|Mesafe
latency|Latency|Gecikme
signal|Wi-Fi signal|Wi-Fi sinyali
light|Ambient light|Ortam ışığı
telemetry|Live telemetry|Canlı telemetri
activity|Recent activity|Son etkinlikler
all|View all|Tümünü gör
events|Activity log|Etkinlik günlüğü
notifications|Notifications|Bildirimler
started|Simulator started|Simülatör başlatıldı
acquired|Pilot session started|Sürüş oturumu başladı
released|Pilot session ended|Sürüş oturumu bitti
connectionLost|Control connection lost|Kontrol bağlantısı kesildi
expired|Command expired|Komut zaman aşımına uğradı
blocked|Obstacle detected|Engel algılandı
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
reconnecting|Connecting to simulator…|Simülatöre bağlanıyor…
menu|Toggle sidebar|Kenar çubuğunu aç veya kapat
close|Close|Kapat
locale|Language|Dil
save|Save|Kaydet
cancel|Cancel|İptal
delete|Delete|Sil
confirmDelete|Permanently delete this clip?|Bu kayıt kalıcı olarak silinsin mi?
download|Download|İndir
noClips|No recordings for this selection|Bu seçim için kayıt yok
allDates|All dates|Tüm tarihler
testFeed|Fixed test scene · Live simulator clock and heading|Sabit test sahnesi · Canlı simülatör saati ve yönü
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
stick|Joystick|Kumanda kolu
keys|Buttons|Düğmeler
gamepad|Gamepad|Oyun kumandası
releasePad|Release drive button|Sürüş düğmesini bırakın
padHint|Connect a controller and press a button.|Bir kumanda bağlayıp düğmeye basın.
padInstructions|Hold the drive button to steer with the left stick. Right trigger controls speed.|Sol kolla yön vermek için sürüş düğmesini basılı tutun. Sağ tetik hızı ayarlar.
dead|Dead zone|Ölü bölge
sensitivity|Sensitivity|Hassasiyet
invert|Invert steering|Yönü ters çevir
button|Drive button index|Sürüş düğmesi numarası
latched|Release controls and start a new session to drive.|Sürüş için düğmeleri bırakıp yeni bir oturum başlatın.
simControls|Simulator controls|Simülatör kontrolleri
simulate|Fault injection|Hata benzetimi
obstacle|Obstacle|Engel
fault|Camera failure|Kamera arızası
disconnect|Disconnect CyberPi|CyberPi bağlantısını kes
threshold|Stop distance|Durma mesafesi
warning|Battery warning|Pil uyarısı
history|History|Geçmiş
current|Current|Anlık
devices|Devices|Cihazlar
local|Local server|Yerel sunucu
unverified|Physical hardware has not been validated. Pairing and motor output are disabled.|Fiziksel donanım doğrulanmadı. Eşleştirme ve motor çıkışı kapalı.
lightsOff|Lights off|Işıkları kapat
lights|CyberPi LEDs|CyberPi LED'leri
color|Color|Renk
volume|Speaker volume|Hoparlör sesi
tone|Play test tone in browser|Tarayıcıda test sesi çal
clear|Clear screen|Ekranı temizle
text|Screen text|Ekran metni
quiet|Drive, lights, display and sound are disabled in this mode.|Bu modda sürüş, ışıklar, ekran ve ses kapalı.
offHelp|The simulator disconnects CyberPi. Physical devices cannot be remotely powered on.|Simülatör CyberPi bağlantısını keser. Fiziksel cihazlar uzaktan açılamaz.
users|Local users|Yerel kullanıcılar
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
cooldown|Cooldown (s)|Yeniden çalıştırma süresi (sn)
delay|Delay (s)|Gecikme (sn)
notify|Notify|Bildirim gönder
vision|Camera analysis|Kamera analizi
motion|Motion detected|Hareket algılandı
person|Person detected|İnsan algılandı
visionError|Camera analysis unavailable|Kamera analizi kullanılamıyor
aiOff|AI unavailable or disabled|YZ kullanılamıyor veya kapalı
aiOn|AI online|YZ çevrimiçi
aiQuery|Assistant consulted|Asistana soruldu
aiAction|AI action confirmed|YZ eylemi onaylandı
aiHelp|Set OLLAMA_URL and OLLAMA_MODEL on the server to enable local assistance.|Yerel yardım için sunucuda OLLAMA_URL ve OLLAMA_MODEL ayarlayın.
ask|Ask about simulated telemetry|Simülasyon verilerini sorun
send|Send|Gönder
confirm|Confirm|Onayla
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
