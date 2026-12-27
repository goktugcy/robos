// RobOS on the M5Stack Unit CamS3-5MP (U174-B). It joins the Wi-Fi, dials the RobOS server and
// sends pictures there. Nothing listens on the camera, and nothing goes anywhere else.
#include <Arduino.h>
#include <HWCDC.h>
#include <Preferences.h>
#include <SPI.h>
#include <WiFi.h>
#include <driver/gpio.h>
#include <esp_camera.h>
#include <esp_sleep.h>
#include <esp_timer.h>
#include <esp_vfs_fat.h>
#include <mbedtls/sha256.h>
#include <sd_diskio.h>
#include <sys/time.h>

#include "cam.h"

using namespace robos;

constexpr uint8_t LED = 14; // lights when low
static Shared shared;
static Preferences store;
static camera_fb_t *picture = nullptr;
static bool sensorReady = false;
static Recorder recorder;
// M5Stack's pins for the microSD slot.
constexpr uint8_t SD_CS = 9, SD_MOSI = 38, SD_CLK = 39, SD_MISO = 40;
static uint8_t drive = 0xff;
constexpr gpio_num_t SENSOR_RESET_PIN = GPIO_NUM_21;
// Standby. The chip sleeps for a while, joins the Wi-Fi to ask the server and sleeps again; the
// sensor stays held in reset all the time. Only the channel is kept, which makes joining quicker.
constexpr int ASK_MS = 8000;
static bool asking = false; // woken by the timer, and the server has not wanted a picture yet
static int napSeconds = 30;
RTC_DATA_ATTR static int channel = 0;

// The driver has no call for the sensor's clock divider, only these for any register.
constexpr uint16_t CLOCK_DIVIDER = 0x0200, SENSOR_RESET = 0x0102;
extern "C" int SCCB_Read16(uint8_t address, uint16_t reg);
extern "C" int SCCB_Write16(uint8_t address, uint16_t reg, uint8_t value);

namespace robos {
int64_t nowMs() { return esp_timer_get_time() / 1000; }
void randomBytes(uint8_t *out, size_t size) { esp_fill_random(out, size); }
void sha256(const uint8_t *data, size_t size, uint8_t out[32]) { mbedtls_sha256(data, size, out, 0); }
bool loadKey(std::string &id, uint8_t key[32]) {
  if (!store.isKey("robot") || store.getBytesLength("key") != 32) return false;
  id = store.getString("robot").c_str();
  return store.getBytes("key", key, 32) == 32;
}
void saveKey(const std::string &id, const uint8_t key[32]) {
  store.putBytes("key", key, 32);
  store.putString("robot", id.c_str());
}
void dropInvite() { store.remove("id"), store.remove("invite"); }
void wakeBus() {}
void say(const std::string &line) { Serial.println(("RobOS " + line).c_str()); }

// What the sensor has been told. A reset sets it back.
static Look current;
static struct { std::string size; int light = 0; bool flip = false; } told;

void show(const Look &look) {
  current = look;
  sensor_t *sensor = esp_camera_sensor_get();
  if (!sensor) return;
  // Never the JPEG quality: on the unit, writing it stopped the pictures, and no value changed them.
  if (look.flip != told.flip) {
    told.flip = look.flip;
    sensor->set_vflip(sensor, look.flip);
    sensor->set_hmirror(sensor, look.flip);
  }
  if (look.size != told.size) {
    told.size = look.size, told.light = 0;
    sensor->set_framesize(sensor, look.size == "fhd"  ? FRAMESIZE_FHD
                                  : look.size == "hd" ? FRAMESIZE_HD
                                                      : FRAMESIZE_VGA);
    // A new size sets the clock back, a moment later.
    vTaskDelay(pdMS_TO_TICKS(400));
  }
  // The sensor's own speed limits the exposure: indoors it leaves the picture dark and purple.
  for (int i = 0; i < 4 && look.light != told.light; i++) {
    SCCB_Write16(sensor->slv_addr, CLOCK_DIVIDER, look.light);
    vTaskDelay(pdMS_TO_TICKS(400));
    if (SCCB_Read16(sensor->slv_addr, CLOCK_DIVIDER) == look.light) told.light = look.light;
  }
}
// Brings back a sensor that answers but sends no pictures. Only for that: it stops a healthy one.
static void revive() {
  say("no pictures, resetting the sensor");
  sensor_t *sensor = esp_camera_sensor_get();
  if (!sensor) return;
  for (uint8_t value : {0, 1}) {
    SCCB_Write16(sensor->slv_addr, SENSOR_RESET, value);
    vTaskDelay(pdMS_TO_TICKS(1200));
  }
  sensor->set_pixformat(sensor, PIXFORMAT_JPEG);
  vTaskDelay(pdMS_TO_TICKS(300));
  told = {};
  show(Look(current));
}

bool grab(const uint8_t *&data, size_t &size) {
  picture = esp_camera_fb_get(); // waits for up to four seconds
  if (!picture) return revive(), false;
  data = picture->buf, size = picture->format == PIXFORMAT_JPEG ? picture->len : 0;
  return true;
}
void drop() {
  if (picture) esp_camera_fb_return(picture);
  picture = nullptr;
}
std::string note() {
  return format("rssi=%d up=%lld heap=%u psram=%u ", int(WiFi.RSSI()), (long long)(nowMs() / 1000),
                unsigned(ESP.getFreeHeap()), unsigned(ESP.getFreePsram())) +
         recorder.note();
}

// The plan is stored, so recording goes on after a restart, also without the server.
void keep(const CardPlan &plan, long long clock) {
  if (clock > 1700000000) {
    timeval now{time_t(clock), 0};
    settimeofday(&now, nullptr);
  }
  uint8_t bits = plan.on | plan.loop << 1 | plan.fps << 2;
  if (store.getUChar("card", 0) != bits) store.putUChar("card", bits);
  recorder.plan(plan);
}
static CardPlan stored() {
  uint8_t bits = store.getUChar("card", 0);
  CardPlan plan;
  if (bits) plan.on = bits & 1, plan.loop = bits & 2, plan.fps = std::max(1, bits >> 2);
  return plan;
}
void formatCard() { recorder.format(); }

bool doze(int seconds) {
  // Asleep it would vanish from the computer's list of ports.
  if (HWCDC::isPlugged()) return false;
  napSeconds = seconds;
  return true;
}

std::string cardRoot() { return "/sd"; }
CardMount cardMount(bool format) {
  drive = sdcard_init(SD_CS, &SPI, 20000000);
  if (drive == 0xff) return CardMount::none;
  if (sdcard_mount(drive, "/sd", 5, format)) return CardMount::ready;
  // An empty slot never gets past the first command, which leaves the type unknown.
  sdcard_type_t type = sdcard_type(drive);
  bool present = type != CARD_NONE && type != CARD_UNKNOWN;
  cardUnmount();
  return present ? CardMount::unreadable : CardMount::none;
}
void cardUnmount() {
  if (drive == 0xff) return;
  sdcard_unmount(drive);
  sdcard_uninit(drive);
  drive = 0xff;
}
bool cardAlive() {
  static uint8_t sector[512];
  return sd_read_raw(drive, sector, 0);
}
bool cardSpace(uint64_t &total, uint64_t &free) { return esp_vfs_fat_info("/sd", &total, &free) == ESP_OK; }
// A copy, so that a slow card never holds one of the camera's two buffers.
bool snap(const uint8_t *&data, size_t &size) {
  constexpr size_t room = 256 * 1024;
  static uint8_t *copy = static_cast<uint8_t *>(ps_malloc(room));
  camera_fb_t *fb = esp_camera_fb_get();
  if (!fb) return false;
  bool good = copy && fb->format == PIXFORMAT_JPEG && fb->len <= room;
  if (good) memcpy(copy, fb->buf, size = fb->len), data = copy;
  esp_camera_fb_return(fb);
  return good;
}
} // namespace robos

// Pins from M5Stack's table for the U174-B, the same as in the unit's schematic.
static esp_err_t startSensor() {
  camera_config_t c{};
  c.pin_pwdn = -1, c.pin_reset = SENSOR_RESET_PIN, c.pin_xclk = 11;
  c.pin_sccb_sda = 17, c.pin_sccb_scl = 41;
  c.pin_d0 = 6, c.pin_d1 = 15, c.pin_d2 = 16, c.pin_d3 = 7;
  c.pin_d4 = 5, c.pin_d5 = 10, c.pin_d6 = 4, c.pin_d7 = 13;
  c.pin_vsync = 42, c.pin_href = 18, c.pin_pclk = 12;
  c.ledc_timer = LEDC_TIMER_0, c.ledc_channel = LEDC_CHANNEL_0;
  // M5Stack uses 20 MHz. 24 gives a fifth more pictures; at 27 the sensor stops.
  c.xclk_freq_hz = 24000000;
  c.pixel_format = PIXFORMAT_JPEG;
  // The largest size in use, so that the buffers fit both. The driver allots them from it.
  c.frame_size = FRAMESIZE_FHD;
  c.jpeg_quality = 1;
  c.fb_location = CAMERA_FB_IN_PSRAM;
  // Two buffers, and always the newest picture: a slow network costs pictures, not time.
  c.fb_count = 2, c.grab_mode = CAMERA_GRAB_LATEST;
  return esp_camera_init(&c);
}

static Settings load() {
  Settings s;
  s.ssid = store.getString("ssid", "").c_str(), s.password = store.getString("pass", "").c_str();
  s.host = store.getString("host", "").c_str(), s.port = store.getInt("port", 4110);
  s.inviteId = store.getString("id", "").c_str(), s.invite = store.getString("invite", "").c_str();
  return s;
}

static void runRecorder(void *) {
  SPI.begin(SD_CLK, SD_MISO, SD_MOSI, SD_CS);
  while (true) vTaskDelay(std::max<TickType_t>(1, pdMS_TO_TICKS(recorder.step())));
}

void robos::awake() {
  if (sensorReady) return;
  if (asking) digitalWrite(LED, LOW);
  asking = false;
  gpio_hold_dis(SENSOR_RESET_PIN);
  for (esp_err_t error; !sensorReady;) {
    error = psramFound() ? startSensor() : ESP_ERR_NO_MEM;
    sensorReady = error == ESP_OK;
    if (sensorReady) break;
    say(format("no camera sensor, error 0x%x", unsigned(error)));
    esp_camera_deinit();
    vTaskDelay(pdMS_TO_TICKS(3000));
  }
  say(format("sensor 0x%x", unsigned(esp_camera_sensor_get()->id.PID)));
  show(Look{});
  // Recording needs neither Wi-Fi nor the server. It yields to the live picture.
  recorder.plan(stored());
  xTaskCreatePinnedToCore(runRecorder, "recorder", 8192, nullptr, 1, nullptr, 1);
}

// Everything off. The chip starts anew when the time is over.
static void sleepNow() {
  say(format("standby for %d s", napSeconds));
  // A moment for the connection's end to reach the server, and for the card's last file.
  vTaskDelay(pdMS_TO_TICKS(100));
  if (sensorReady) {
    for (int i = 0; i < 30 && !recorder.end(); i++) vTaskDelay(pdMS_TO_TICKS(100));
    esp_camera_deinit();
  }
  WiFi.disconnect(true);
  WiFi.mode(WIFI_OFF);
  digitalWrite(LED, HIGH);
  gpio_reset_pin(SENSOR_RESET_PIN);
  gpio_set_direction(SENSOR_RESET_PIN, GPIO_MODE_OUTPUT);
  gpio_set_level(SENSOR_RESET_PIN, 0);
  gpio_hold_en(SENSOR_RESET_PIN);
  esp_sleep_enable_timer_wakeup(napSeconds * 1000000ULL);
  esp_deep_sleep_start();
}

static void runCamera(void *) {
  asking = esp_reset_reason() == ESP_RST_DEEPSLEEP;
  if (!asking) awake();
  Settings settings = load();
  while (settings.ssid.empty() || settings.host.empty()) {
    say("needs settings: use Set up the camera over USB in the panel");
    vTaskDelay(pdMS_TO_TICKS(3000));
    settings = load();
  }
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.setSleep(false);
  WiFi.begin(settings.ssid.c_str(), settings.password.c_str(), asking ? channel : 0);
  int delay = 500;
  while (true) {
    try {
      for (int64_t end = nowMs() + (asking ? ASK_MS : 20000); WiFi.status() != WL_CONNECTED;) {
        if (nowMs() > end) {
          WiFi.disconnect();
          WiFi.begin(settings.ssid.c_str(), settings.password.c_str());
          throw Ended{"wifi"};
        }
        vTaskDelay(pdMS_TO_TICKS(asking ? 20 : 100));
      }
      channel = WiFi.channel();
      Camera camera(shared);
      camera.join(settings);
      say("online");
      if (!asking) digitalWrite(LED, LOW);
      delay = 500;
      camera.run();
    } catch (const Ended &end) {
      digitalWrite(LED, HIGH);
      say((end.refused ? "refused " : "offline ") + end.why);
      if (end.refused) delay = 10000;
      // Unpaired in the panel: nobody could stop the recording any more.
      if (end.why == "denied") keep(CardPlan(), 0);
      // Also when nobody answers: awake it would only empty the battery. Switching the robot off
      // and on starts it normally.
      if (end.why == "standby" || asking) sleepNow();
    }
    vTaskDelay(pdMS_TO_TICKS(delay));
    delay = std::min(delay * 2, 10000);
  }
}

// "SET <key> <hex>" stores one setting and "START" restarts with them, as on the CyberPi.
// Values are never shown.
static void console() {
  static std::string line;
  while (Serial.available()) {
    char c = Serial.read();
    if (c != '\n') {
      if (c != '\r' && line.size() < 300) line += c;
      continue;
    }
    size_t gap = line.find(' ', 4);
    if (line == "START") {
      say("restarting");
      delay(100);
      ESP.restart();
    } else if (line.rfind("SET ", 0) == 0 && gap != std::string::npos && gap > 4) {
      std::string key = line.substr(4, gap - 4), text = line.substr(gap + 1);
      Bytes value = unhex(text);
      bool valid = value.size() * 2 == text.size(), saved = false;
      if (valid && key == "port") saved = store.putInt("port", atoi(std::string(value.begin(), value.end()).c_str()));
      else if (valid && (key == "ssid" || key == "pass" || key == "host" || key == "id" || key == "invite")) {
        std::string plain(value.begin(), value.end());
        // An empty string also stores nothing, so the write is judged by reading it back.
        store.putString(key.c_str(), plain.c_str());
        saved = plain == store.getString(key.c_str(), "").c_str();
      }
      say((saved ? "saved " : "unknown ") + key);
    } else if (line.size()) {
      say("what?");
    }
    line.clear();
  }
}

void setup() {
  pinMode(LED, OUTPUT);
  digitalWrite(LED, HIGH);
  Serial.setRxBufferSize(1024);
  Serial.begin(115200);
  store.begin("robos", false);
  say(std::string("start ") + CAM_NAME + " " + CAM_FIRMWARE + " reset " + std::to_string(esp_reset_reason()));
  xTaskCreatePinnedToCore(runCamera, "camera", 12288, nullptr, 5, nullptr, 0);
}
void loop() {
  console();
  delay(10);
}
