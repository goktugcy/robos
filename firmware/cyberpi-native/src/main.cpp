// RobOS on the CyberPi without CyberOS. Three tasks share one small state:
//   bus   (highest priority) the mBot2 Shield and sensors, and the safety rules, every 2 ms
//   link  Wi-Fi and the connection to the RobOS server
//   loop  buttons, LEDs, screen, gyroscope, light sensor and the USB console
//   speaker, microphone  see audio.h
// Nothing moves at start: only a drive command from an authenticated session turns a wheel.
#include <Arduino.h>
#include <Preferences.h>
#include <WiFi.h>
#include <Wire.h>
#include <driver/uart.h>
#include <esp_task_wdt.h>
#include <mbedtls/sha256.h>

#include "audio.h"
#include "frames.h"
#include "link.h"
#include "screen.h"
#include "voice.h"

using namespace robos;

static Shared shared;
static TaskHandle_t busTask;
static Preferences store;
enum Shown { STARTING, CONNECTING, ONLINE, OFFLINE, REFUSED };
static volatile Shown shown = STARTING;

namespace robos {
int64_t nowMs() { return esp_timer_get_time() / 1000; }
int bootReason() { return esp_reset_reason(); }
void randomBytes(uint8_t *out, size_t size) { esp_fill_random(out, size); }
void sha256(const uint8_t *data, size_t size, uint8_t out[32]) { mbedtls_sha256_ret(data, size, out, 0); }
bool loadKey(std::string &robot, uint8_t key[32]) {
  if (!store.isKey("robot") || store.getBytesLength("key") != 32) return false;
  robot = store.getString("robot").c_str();
  return store.getBytes("key", key, 32) == 32;
}
void saveKey(const std::string &robot, const uint8_t key[32]) {
  store.putBytes("key", key, 32);
  store.putString("robot", robot.c_str());
}
void dropInvite() { store.remove("id"), store.remove("invite"); }
void wakeBus() {
  if (busTask) xTaskNotifyGive(busTask);
}
void say(const std::string &line) { Serial.println(("RobOS " + line).c_str()); }
} // namespace robos

// ---- mBot2 Shield and sensors ----------------------------------------------------------

constexpr uart_port_t BUS = UART_NUM_2;
constexpr int BUS_TX = 15, BUS_RX = 21, BUS_BAUD = 921600;
// The shield stops the wheels by itself when no frame came for this long, even if this
// program hangs. A new speed goes out at once, an unchanged one is repeated in between.
constexpr int WHEEL_MS = 150, REPEAT_MS = 60;
// Wheel speed at full power. The panel's limit is 60 %, so at most 120 rpm.
constexpr float RPM_PER_PERCENT = 2.0f;
constexpr int RANGE_EVERY_MS = 30;

constexpr int LINE_EVERY_MS = 100;
// In standby the sensors are told to be quiet this often: the bus confirms nothing.
constexpr int HUSH_EVERY_MS = 5000;

// The modules' places on the bus, 0 while unknown.
static uint8_t sonar = 0, liner = 0;

// "RAW" on the console shows the next frames as they came, to check a module's replies.
static std::atomic<int> rawWanted{0};
static std::vector<std::string> rawSeen; // under shared.lock

static bool put(const Frame &f) { return uart_write_bytes(BUS, f.data, f.size) == int(f.size); }

// Looks for the modules by asking at places 1 to 6; whatever answers is taken from the usual
// reading. One question at a time and never a wait, so a missing sensor holds nothing up.
// Modules start at place 0 and get a number each, which they keep until the power goes.
static void search(int64_t now) {
  static int step = 0;
  static int64_t next = 0;
  if (now < next) return;
  next = now + 120;
  if (step == 0) {
    if (!sonar && !liner) {
      static const uint8_t number[] = {0xf0, 0x00, 0x10, 0x02, 0x12, 0xf7};
      uart_write_bytes(BUS, number, sizeof number);
      next = now + 300;
    }
  } else if (step <= 6) {
    if (!sonar) put(rangeFrame(step));
    if (!liner) put(lineFrame(step));
  }
  if (++step > 7) step = 0, next = now + 3000;
}

static void runBus(void *) {
  uart_config_t config{};
  config.baud_rate = BUS_BAUD, config.data_bits = UART_DATA_8_BITS, config.parity = UART_PARITY_DISABLE;
  config.stop_bits = UART_STOP_BITS_1, config.flow_ctrl = UART_HW_FLOWCTRL_DISABLE, config.source_clk = UART_SCLK_APB;
  uart_param_config(BUS, &config);
  uart_set_pin(BUS, BUS_TX, BUS_RX, UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE);
  uart_driver_install(BUS, 2048, 0, 0, nullptr, 0);
  uart_set_rx_full_threshold(BUS, 8);
  uart_set_rx_timeout(BUS, 2);
  // If this task hangs, the board restarts and the shield's own limit stops the wheels.
  esp_task_wdt_init(3, true);
  esp_task_wdt_add(nullptr);
  put(stopFrame());

  Parser parser;
  int left = 0, right = 0, stops = 3, wheel = 0, eyes = -1;
  int64_t sent = 0, angleAt = 0, voltsAt = 0, chargeAt = 0, rangeAt = 0, pushAt = 0, eyesAt = 0;
  int64_t lineAt = 0, lineAsked = 0, fillAt = 0;
  int filled = -1;
  bool resting = false;
  int64_t hushAt = 0;
  while (true) {
    ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(resting ? 50 : 2));
    esp_task_wdt_reset();
    uint8_t chunk[128];
    int got;
    while ((got = uart_read_bytes(BUS, chunk, sizeof chunk, 0)) > 0)
      for (int i = 0; i < got; i++) {
        if (!parser.feed(chunk[i])) continue;
        int64_t now = nowMs();
        float value;
        if (rawWanted > 0) {
          rawWanted--;
          std::lock_guard<std::mutex> hold(shared.lock);
          rawSeen.push_back(hex(Bytes(parser.body, parser.body + parser.size)));
        }
        if (parser.is(ULTRASONIC, 1, 5) && realOf(parser.body + 4, value) && value >= 0 && value <= 400) {
          rangeAt = now;
          if (!sonar) {
            sonar = parser.body[0], eyes = -1;
            say(format("ultrasonic sensor at %d", sonar));
          }
          std::lock_guard<std::mutex> hold(shared.lock);
          if (!shared.rest) shared.motion.range(std::min(value, 300.0f), now);
        } else if (parser.is(SHIELD, 0x71, 5) && realOf(parser.body + 4, value)) {
          std::lock_guard<std::mutex> hold(shared.lock);
          shared.volts = value, shared.voltsAt = now;
        } else if (parser.is(SHIELD, 0x77, 1)) {
          std::lock_guard<std::mutex> hold(shared.lock);
          shared.charge = parser.body[4] <= 3 ? parser.body[4] : -1, shared.chargeAt = now;
        } else if (parser.is(LINE, 0x04, 4)) {
          lineAt = now;
          if (!liner) {
            liner = parser.body[0], filled = -1;
            say(format("line sensor at %d", liner));
          }
          // From the right: R2, R1, L1, L2. Zero is a line.
          std::lock_guard<std::mutex> hold(shared.lock);
          shared.line = 0, shared.lineAt = shared.rest ? 0 : now;
          for (int c = 0; c < 4; c++) shared.line |= (parser.body[4 + c] == 0) << c;
        } else if (parser.is(SHIELD, 0x1a, 6) && parser.body[4] <= 2 && angleOf(parser.body + 5, value)) {
          int w = wheelOf(parser.body[4]);
          std::lock_guard<std::mutex> hold(shared.lock);
          int64_t before = shared.angleAt[w];
          if (before && now > before) {
            float rpm = (value - shared.angle[w]) / 360 * 60000 / (now - before);
            // Smoothed a little: the angle comes in whole steps.
            shared.rpm[w] = fabsf(rpm) > 500 ? 0 : 0.5f * shared.rpm[w] + 0.5f * rpm;
          }
          shared.angle[w] = value, shared.angleAt[w] = now;
        }
      }

    int64_t now = nowMs();
    int l, r, bright, fill;
    bool rest;
    {
      std::lock_guard<std::mutex> hold(shared.lock);
      shared.motion.decide(now);
      rest = shared.rest;
      l = shared.motion.left, r = shared.motion.right, bright = shared.eyes;
      fill = shared.fill == "red" ? 2 : shared.fill == "green" ? 5 : shared.fill == "blue" ? 7 : 9;
    }
    if (l || r) {
      if (l != left || r != right || now - sent >= REPEAT_MS) {
        put(wheelsFrame(l * RPM_PER_PERCENT, r * RPM_PER_PERCENT, WHEEL_MS));
        sent = now, stops = 3;
      }
    } else if (stops && (left || right || now - sent >= 20)) {
      // The bus does not confirm a frame, so a stop goes out three times.
      put(stopFrame());
      sent = now, stops--;
    }
    left = l, right = r;

    if (rest != resting) {
      // Back from standby the sensors get a moment before they count as missing, and all their
      // settings again.
      resting = rest, hushAt = 0;
      rangeAt = lineAt = now, pushAt = lineAsked = 0, eyes = filled = -1;
    }
    if (resting && now - hushAt >= HUSH_EVERY_MS) {
      hushAt = now;
      if (sonar) put(rangeEveryFrame(sonar, 0)), put(eyesFrame(sonar, 0));
      if (liner) put(lineEveryFrame(liner, 0)), put(fillFrame(liner, 9));
    } else if (!resting && now - angleAt >= 25) {
      wheel = 1 - wheel, angleAt = now;
      put(angleFrame(wheel + 1));
    } else if (now - voltsAt >= 1000) {
      voltsAt = now;
      put(voltageFrame());
    } else if (resting) {
      if (now - chargeAt >= 2000) chargeAt = now, put(chargeFrame());
    } else if (sonar && now - rangeAt > 200 && now - pushAt >= 250) {
      // The sensor should report by itself. If it is silent, ask, and remind it.
      pushAt = now;
      put(rangeFrame(sonar));
      put(rangeEveryFrame(sonar, RANGE_EVERY_MS));
    } else if (sonar && (bright != eyes || now - eyesAt > 10000)) {
      eyes = bright, eyesAt = now;
      put(eyesFrame(sonar, bright));
    } else if (now - chargeAt >= 2000) {
      chargeAt = now;
      put(chargeFrame());
    } else if (liner && fill != filled) {
      // The sensor drives the light itself while it looks for the line, so with a colour
      // chosen in the panel the line is not read.
      filled = fill, fillAt = now, lineAsked = now;
      put(lineEveryFrame(liner, fill == 9 ? LINE_EVERY_MS : 0));
      put(fillFrame(liner, fill));
    } else if (liner && fill != 9 && now - fillAt > 5000) {
      // The bus confirms nothing, so the colour is repeated now and then.
      fillAt = now;
      put(fillFrame(liner, fill));
    } else if (liner && fill == 9 && now - lineAt > 400 && now - lineAsked >= 400) {
      lineAsked = now;
      put(lineFrame(liner));
      put(lineEveryFrame(liner, LINE_EVERY_MS));
    }
    if (resting) continue;
    // The chassis may be switched on later, or a sensor plugged in again.
    if (sonar && now - rangeAt > 3000) sonar = 0;
    if (liner && filled == 9 && now - std::max(lineAt, fillAt) > 3000) liner = 0;
    if (!sonar || !liner) search(now);
  }
}

// ---- Wi-Fi and server ------------------------------------------------------------------

static Settings load() {
  Settings s;
  s.ssid = store.getString("ssid", "").c_str(), s.password = store.getString("pass", "").c_str();
  s.host = store.getString("host", "").c_str(), s.port = store.getInt("port", 4110);
  s.inviteId = store.getString("id", "").c_str(), s.invite = store.getString("invite", "").c_str();
  return s;
}

static void runLink(void *) {
  std::string last = "none";
  Settings settings = load();
  while (settings.ssid.empty() || settings.host.empty()) {
    say("needs settings: use Set up over USB in the panel");
    vTaskDelay(pdMS_TO_TICKS(3000));
    settings = load();
  }
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  // The radio stays awake except in standby: CyberOS let it sleep between beacons, which held
  // commands up.
  WiFi.setSleep(false);
  WiFi.begin(settings.ssid.c_str(), settings.password.c_str());
  int delay = 500;
  while (true) {
    try {
      shown = CONNECTING;
      for (int64_t end = nowMs() + 20000; WiFi.status() != WL_CONNECTED;) {
        if (nowMs() > end) {
          WiFi.disconnect();
          WiFi.begin(settings.ssid.c_str(), settings.password.c_str());
          throw Ended{"wifi"};
        }
        vTaskDelay(pdMS_TO_TICKS(100));
      }
      visit(shared, settings, last, [] { shown = ONLINE; });
      delay = 500;
      continue;
    } catch (const Ended &end) {
      {
        std::lock_guard<std::mutex> hold(shared.lock);
        shared.lost();
      }
      wakeBus();
      if (shown == ONLINE) delay = 500;
      last = end.why;
      shown = end.refused ? REFUSED : OFFLINE;
      say((end.refused ? "refused " : "offline ") + end.why);
      // Without a valid key the robot asks to pair at once.
      if (end.refused) delay = last == "denied" || last == "unpaired" ? 500 : 10000;
    }
    vTaskDelay(pdMS_TO_TICKS(delay));
    std::lock_guard<std::mutex> hold(shared.lock);
    delay = std::min(delay * 2, shared.rest ? 30000 : 10000);
  }
}

static void runVoice(void *) {
  carryVoice(shared, load(), [](int ms) { vTaskDelay(pdMS_TO_TICKS(ms)); });
}

// ---- Buttons, LEDs and USB console -----------------------------------------------------

// Two AW9523B chips: 0x58 has the buttons and the LEDs' supply, 0x5B the 15 LED colours.
constexpr uint8_t RAIL = 0x58, SINK = 0x5b;

static bool writeReg(uint8_t chip, uint8_t reg, uint8_t value) {
  Wire.beginTransmission(chip);
  Wire.write(reg), Wire.write(value);
  return Wire.endTransmission() == 0;
}
static int readReg(uint8_t chip, uint8_t reg) {
  Wire.beginTransmission(chip);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0 || Wire.requestFrom(chip, uint8_t(1)) != 1) return -1;
  return Wire.read();
}

// Port 1 of the first chip: the display's lines and the amplifier. Only the board loop uses it.
static uint8_t port1 = 0;
static void setPort(uint8_t set, uint8_t clear) {
  uint8_t want = (port1 | set) & ~clear;
  if (want != port1) writeReg(RAIL, 0x03, port1 = want);
}
constexpr uint8_t AMPLIFIER = 1 << 3;

constexpr uint8_t IMU = 0x69, MICROPHONE = 0x10;
static bool imuReady = false;

static void startSensors() {
  int id = readReg(IMU, 0x75);
  // Awake; about 44 Hz of filtering at 100 samples a second; 500 degrees per second and 4 g.
  imuReady = id > 0 && id < 0xff && writeReg(IMU, 0x6b, 0x01) && writeReg(IMU, 0x6c, 0x00) && writeReg(IMU, 0x1a, 0x03) &&
             writeReg(IMU, 0x19, 9) && writeReg(IMU, 0x1b, 0x08) && writeReg(IMU, 0x1c, 0x08);
  say(format("gyroscope %s id=%02x", imuReady ? "ready" : "missing", id & 0xff));
  // The converter's start-up as in OpenMBot's audio.c (MIT).
  static const uint8_t setup[][2] = {{0x00, 0x3f}, {0x00, 0x00}, {0x01, 0x10}, {0x01, 0x00}, {0x01, 0x0f}, {0x02, 0x01},
                                     {0x03, 0x20}, {0x07, 0x0c}, {0x0d, 0x30}, {0x0e, 0x20}, {0x0f, 0x32}, {0x10, 0x18},
                                     {0x11, 0x00}, {0x14, 0xa0}, {0x18, 0x04}, {0x19, 0x04}, {0x08, 0x00}, {0x00, 0x80}};
  bool heard = true;
  for (auto &step : setup) heard = heard && writeReg(MICROPHONE, step[0], step[1]);
  if (!heard) say("microphone missing");
}

// Standby and back. The radio sleeps between beacons: a command then takes up to about a second.
// The processor keeps its 240 MHz: 80 needs another PLL frequency, and changing that switches the
// PLL off under the running Wi-Fi (see pm_impl.c in ESP-IDF 4.4). Rasta v3 did so.
static void setRest(bool rest) {
  say(rest ? "standby" : "awake");
  if (!rest) {
    WiFi.setSleep(false);
    startSensors();
    std::lock_guard<std::mutex> hold(shared.lock);
    shared.imu.at = 0;
    return;
  }
  writeReg(IMU, 0x6b, 0x40);
  // Held in reset, where its start-up begins too.
  writeReg(MICROPHONE, 0x00, 0x3f);
  imuReady = false;
  {
    std::lock_guard<std::mutex> hold(shared.lock);
    shared.light = -1;
  }
  WiFi.setSleep(WIFI_PS_MAX_MODEM);
}

// Byte by byte: this chip garbles longer reads.
static void readImu(bool still) {
  static int64_t next = 0;
  int64_t now = nowMs();
  if (!imuReady || now < next) return;
  next = now + 10;
  int16_t raw[7];
  for (int i = 0; i < 7; i++) {
    if (i == 3) continue; // its temperature
    int high = readReg(IMU, 0x3b + 2 * i), low = readReg(IMU, 0x3c + 2 * i);
    if (high < 0 || low < 0) return;
    raw[i] = int16_t(high << 8 | low);
  }
  std::lock_guard<std::mutex> hold(shared.lock);
  shared.imu.add(raw, raw + 4, still, now);
  shared.peak = std::max(shared.peak, shared.imu.shake);
  shared.motion.shaken(shared.imu.shake, now);
}

// 0 to 100 of the light sensor's full scale, averaged; not lux.
static void readLight() {
  static float mean = -1;
  float value = analogRead(33) * 100 / 4095.0f;
  mean = mean < 0 ? value : mean + (value - mean) * 0.05f;
  std::lock_guard<std::mutex> hold(shared.lock);
  shared.light = lroundf(mean);
}

static Screen screen;

// Redraws only on a change, and takes about 20 ms.
static void drawScreen(Shown now, bool latched, bool rest) {
  static uint32_t drawn = 0;
  static int before = -1;
  static std::string asked;
  std::string mode;
  std::vector<std::string> lines;
  std::string code;
  bool open, agreed;
  {
    std::lock_guard<std::mutex> hold(shared.lock);
    open = shared.listen, code = shared.code, agreed = shared.agreed;
    if (now * 4 + latched * 2 + open == before && !rest && shared.drawn == drawn && code + char('0' + agreed) == asked) return;
    drawn = shared.drawn, mode = shared.screen, lines = shared.lines;
  }
  if (rest && !latched && code.empty()) return before = -1, screen.sleep();
  before = now * 4 + latched * 2 + open, asked = code + char('0' + agreed);
  constexpr uint16_t BLUE = 0x011f, GREEN = 0x0460, AMBER = 0xb380, RED = 0xb000;
  if (latched) return screen.show("STOPPED", RED, {"Button A", "is holding", "the robot.", "B releases"}, true);
  if (!code.empty())
    return screen.show("Pair with the panel", BLUE,
                       agreed ? std::vector<std::string>{code.substr(0, 3) + " " + code.substr(3), "Now confirm it", "in the panel, too."}
                              : std::vector<std::string>{code.substr(0, 3) + " " + code.substr(3), "Same code in the", "panel? Then press B."},
                       true);
  // Whoever stands beside the robot can see that somebody listens, whatever the screen shows.
  if (now == ONLINE && open) return screen.show("Microphone on", AMBER, {"The panel", "listens."}, true);
  if (now == ONLINE) {
    if (mode == "off") return screen.sleep();
    if (mode == "text") return screen.show("RobOS", GREEN, lines, true);
    // The first status line repeats the title.
    if (!lines.empty()) lines.erase(lines.begin());
    lines.push_back(WiFi.localIP().toString().c_str());
    return screen.show("RobOS online", GREEN, lines, false);
  }
  if (now == REFUSED) return screen.show("Refused", RED, {"Unpair the robot in", "the panel, then pair", "it again."}, false);
  if (now == OFFLINE) return screen.show("Offline", AMBER, {"Trying again..."}, false);
  screen.show(NAME, BLUE, {now == CONNECTING ? "Connecting..." : "Waiting for settings"}, false);
}

static void startBoard() {
  Wire.begin(19, 18, 400000);
  writeReg(RAIL, 0x7f, 0), writeReg(SINK, 0x7f, 0);
  delay(10);
  // Buttons as inputs; the display's lines and the speaker's amplifier (muted) as
  // outputs at zero; the rest of the chip supplies the LEDs.
  writeReg(RAIL, 0x02, 0), writeReg(RAIL, 0x03, 0);
  writeReg(RAIL, 0x04, 0x7f), writeReg(RAIL, 0x05, 0x01);
  writeReg(RAIL, 0x11, 0x00);
  writeReg(RAIL, 0x12, 0x7f), writeReg(RAIL, 0x13, 0xb9);
  for (uint8_t reg : {0x2b, 0x21, 0x22, 0x2e}) writeReg(RAIL, reg, 0xff);
  writeReg(SINK, 0x11, 0x00), writeReg(SINK, 0x12, 0x00), writeReg(SINK, 0x13, 0x80);
  for (int i = 0; i < 15; i++) writeReg(SINK, 0x20 + i, 0);
  startSensors();
  screen.begin(setPort);
}

static void paint(uint32_t rgb) {
  for (int i = 0; i < 15; i++) writeReg(SINK, 0x20 + i, rgb >> (16 - 8 * (i % 3)));
}

static bool unhex(const String &text, String &out) {
  if (text.length() % 2) return false;
  for (unsigned i = 0; i < text.length(); i += 2) {
    char pair[3] = {text[i], text[i + 1], 0}, *end;
    out += char(strtoul(pair, &end, 16));
    if (*end) return false;
  }
  return true;
}

// "SET <key> <hex>" stores one setting and "START" restarts with them. Values are never shown.
static void console() {
  static String line;
  while (Serial.available()) {
    char c = Serial.read();
    if (c != '\n') {
      if (c != '\r' && line.length() < 300) line += c;
      continue;
    }
    int gap = line.indexOf(' ', 4);
    String value;
    if (line == "START") {
      say("restarting");
      delay(100);
      ESP.restart();
    } else if (line.startsWith("SET ") && gap > 4 && unhex(line.substring(gap + 1), value)) {
      String key = line.substring(4, gap);
      bool known = key == "ssid" || key == "pass" || key == "host" || key == "id" || key == "invite";
      if (key == "port") store.putInt("port", value.toInt());
      else if (known) store.putString(key.c_str(), value);
      say((key == "port" || known ? "saved " : "unknown ") + std::string(key.c_str()));
    } else if (line == "RAW") {
      rawWanted = 40;
    } else if (line.length()) {
      say("what?");
    }
    line = "";
  }
}

void setup() {
  Serial.setRxBufferSize(1024);
  Serial.begin(115200);
  store.begin("robos", false);
  say(std::string("start ") + NAME + " " + FIRMWARE + " reset " + std::to_string(bootReason()));
  xTaskCreatePinnedToCore(runBus, "bus", 6144, nullptr, 18, &busTask, 1);
  startBoard();
  xTaskCreatePinnedToCore(runLink, "link", 12288, nullptr, 10, nullptr, 0);
  voiceIn = xStreamBufferCreate(VOICE_BLOCK * 25, 1), voiceOut = xStreamBufferCreate(VOICE_BLOCK * 10, VOICE_BLOCK);
  xTaskCreatePinnedToCore(runSpeaker, "speaker", 4096, &shared, 5, nullptr, 1);
  xTaskCreatePinnedToCore(runVoice, "voice", 8192, nullptr, 4, nullptr, 0);
  xTaskCreatePinnedToCore(runMicrophone, "microphone", 4096, &shared, 4, nullptr, 1);
}

void loop() {
  static int raw = -1;
  static uint32_t painted = 0xffffffff;
  static int64_t noted = 0;
  int p0 = readReg(RAIL, 0x00);
  static bool resting = false;
  bool latched, still, rest;
  uint32_t colour;
  {
    std::lock_guard<std::mutex> hold(shared.lock);
    // Two equal readings in a row count. On the chip: left, up, right, middle, down, b, a.
    if (p0 >= 0 && p0 == raw) {
      auto down = [&](int bit) { return !(p0 >> bit & 1); };
      const int bits[] = {6, 5, 1, 4, 0, 2, 3}; // a, b, up, down, left, right, middle
      shared.buttons = 0;
      for (int i = 0; i < 7; i++) shared.buttons |= down(bits[i]) << i;
      shared.boardReady = true;
      if (down(6)) shared.motion.latch(true);
      else if (down(5)) shared.motion.latch(false);
    } else if (p0 < 0) {
      shared.boardReady = false;
    }
    latched = shared.motion.latched, colour = shared.colour, still = !shared.motion.moving();
    rest = shared.rest;
  }
  if (rest != resting) setRest(resting = rest);
  raw = p0;
  if (latched) wakeBus();
  uint32_t want = latched ? 0x280000 : rest ? 0 : shown == REFUSED ? 0x280000 : shown == ONLINE ? colour : shown == OFFLINE ? 0x1e1400 : 0x000028;
  if (want != painted) paint(painted = want);
  setPort(amplifier ? AMPLIFIER : 0, amplifier ? 0 : AMPLIFIER);
  readImu(still);
  if (!rest) readLight();
  drawScreen(shown, latched, rest);
  console();
  std::vector<std::string> frames;
  {
    std::lock_guard<std::mutex> hold(shared.lock);
    frames.swap(rawSeen);
  }
  for (auto &frame : frames) say("raw " + frame);
  if (nowMs() - noted > 5000) {
    noted = nowMs();
    std::string note, more;
    {
      // Printed after the lock is released: the console is slow and the wheels must not wait.
      std::lock_guard<std::mutex> hold(shared.lock);
      note = format("volts=%.2f range=%.0f left=%.0f right=%.0f buttons=%d", shared.volts,
                    shared.motion.fresh(noted) ? shared.motion.cm() : -1.0f, shared.angle[0], shared.angle[1], shared.buttons);
      const Imu &imu = shared.imu;
      more = format(" line=%d charge=%d light=%d loud=%d pitch=%.0f roll=%.0f yaw=%.0f g=%.2f shake=%.2f", noted - shared.lineAt < 1000 ? shared.line : -1,
                    shared.charge, shared.light, shared.loudness, imu.pitch, imu.roll, imu.yaw,
                    std::sqrt(imu.acc[0] * imu.acc[0] + imu.acc[1] * imu.acc[1] + imu.acc[2] * imu.acc[2]) / GRAVITY, shared.peak);
    }
    say(note + more + format(" wifi=%d rssi=%d heap=%u", int(WiFi.status() == WL_CONNECTED), int(WiFi.RSSI()), unsigned(ESP.getFreeHeap())));
  }
  delay(rest ? 100 : 5);
}
