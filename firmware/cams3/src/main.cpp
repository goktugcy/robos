// RobOS U174-B bench firmware. Read-only HTTPS uplink, revision 0x01 only.
// No network listener, actuator output, public time server or bundled credentials.
#include <Arduino.h>
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <NetworkClientSecure.h>
#include <Preferences.h>
#include <WiFi.h>
#include <Wire.h>
#include <esp_camera.h>
#include <time.h>

namespace {
constexpr uint32_t kFrameMs = 250;
constexpr uint32_t kSignalMs = 3000;
constexpr size_t kMaxConfig = 6000;
constexpr uint8_t kIndicator = 14;
Preferences nvs;
String origin, cert, timeHost, secret, stream;
NetworkClientSecure tls;
uint32_t sequence = 0;
bool enrolled = false;
bool ready = false;

bool newBoard() {
  if (!Wire.begin(17, 41)) return false;
  Wire.beginTransmission(0x1f);
  Wire.write(uint8_t(0x02));
  Wire.write(uint8_t(0x00));
  bool ok = Wire.endTransmission(false) == 0 &&
            Wire.requestFrom(uint8_t(0x1f), size_t(1)) == 1 &&
            Wire.read() == 0x01;
  Wire.end();
  return ok;
}

bool cameraStart() {
  if (!psramFound() || !newBoard()) return false;
  camera_config_t c{};
  c.pin_sccb_sda = 17;
  c.pin_sccb_scl = 41;
  c.pin_reset = 21;
  c.pin_pwdn = -1;
  c.pin_xclk = 11;
  c.pin_vsync = 42;
  c.pin_href = 18;
  c.pin_pclk = 12;
  c.pin_d0 = 6;
  c.pin_d1 = 15;
  c.pin_d2 = 16;
  c.pin_d3 = 7;
  c.pin_d4 = 5;
  c.pin_d5 = 10;
  c.pin_d6 = 4;
  c.pin_d7 = 13;
  c.ledc_timer = LEDC_TIMER_0;
  c.ledc_channel = LEDC_CHANNEL_0;
  c.xclk_freq_hz = 20000000;
  c.pixel_format = PIXFORMAT_JPEG;
  c.frame_size = FRAMESIZE_QVGA;
  c.jpeg_quality = 12;
  c.fb_location = CAMERA_FB_IN_PSRAM;
  c.grab_mode = CAMERA_GRAB_WHEN_EMPTY;
  c.fb_count = 1;
  return esp_camera_init(&c) == ESP_OK;
}

// Provision only over the physical USB console. Never echo a secret.
void provision() {
  static String line;
  static bool discard = false;
  while (Serial.available()) {
    int ch = Serial.read();
    if (ch == '\r') continue;
    if (ch != '\n') {
      if (line.length() < kMaxConfig) line += char(ch);
      else discard = true;
      continue;
    }
    JsonDocument input;
    bool invalid = discard || deserializeJson(input, line);
    line = "";
    discard = false;
    String ssid = input["ssid"] | "";
    String pass = input["password"] | "";
    String host = input["origin"] | "";
    String ca = input["ca"] | "";
    String ntp = input["ntp"] | "";
    String invite = input["token"] | "";
    if (invalid || !ssid.length() || ssid.length() > 32 ||
        pass.length() < 8 || pass.length() > 63 || !ntp.length() ||
        !host.startsWith("https://") || host.indexOf('/', 8) >= 0 ||
        host.indexOf('@') >= 0 || !ca.startsWith("-----BEGIN CERTIFICATE-----") ||
        invite.length() != 64 || strspn(invite.c_str(), "0123456789abcdef") != 64) {
      Serial.println("Invalid configuration");
      continue;
    }
    // Publish the ticket last. A failed write must not redirect an existing key.
    if (!nvs.clear() || !nvs.putString("ssid", ssid) ||
        !nvs.putString("password", pass) || !nvs.putString("origin", host) ||
        !nvs.putString("ca", ca) || !nvs.putString("ntp", ntp) ||
        !nvs.putString("invite", invite)) {
      Serial.println("NVS write failed");
      continue;
    }
    Serial.println("Saved. Restarting.");
    delay(150);
    ESP.restart();
  }
}

int post(const char* path, uint8_t* body, size_t length, bool jpeg, String* response) {
  HTTPClient req;
  req.setConnectTimeout(3500);
  req.setTimeout(3500);
  req.setReuse(true);
  if (!req.begin(tls, origin + "/api/v1/gateway/" + path)) return -1;
  req.addHeader("Authorization", "Bearer " + secret);
  req.addHeader("Content-Type", jpeg ? "image/jpeg" : "application/json");
  if (stream.length()) {
    struct timeval now{};
    gettimeofday(&now, nullptr);
    char timestamp[24];
    snprintf(timestamp, sizeof(timestamp), "%lld", int64_t(now.tv_sec)*1000 + now.tv_usec/1000);
    req.addHeader("X-RobOS-Time", timestamp);
    req.addHeader("X-RobOS-Stream", stream);
    req.addHeader("X-RobOS-Sequence", String(++sequence));
  }
  const int status = req.POST(body, length);
  if (status > 0) {
    String result = req.getString();
    if (response) *response = result;
  }
  req.end();
  return status;
}
int jsonPost(const char* path, String payload, String* reply = nullptr) {
  return post(path, reinterpret_cast<uint8_t*>(payload.begin()), payload.length(), false, reply);
}

bool handshake() {
  String response;
  JsonDocument data;
  if (!enrolled) {
    int status = jsonPost("register", R"({"protocolVersion":1,"model":"cams3","firmware":"robos-0.2.0","capabilities":["jpeg","signal"]})", &response);
    if (status == 401) ready = false;
    if (status != 201 || deserializeJson(data, response)) return false;
    String replacement = data["token"] | "";
    if (replacement.length() != 64 || !nvs.putString("key", replacement)) return false;
    nvs.remove("invite");
    secret = replacement;
    enrolled = true;
    Serial.println("Paired");
  }
  int status = jsonPost("connect", R"({"protocolVersion":1})", &response);
  if (status == 401) ready = false;
  if (status != 200 || deserializeJson(data, response)) return false;
  String session = data["stream"] | "";
  if (session.length() != 36) return false;
  stream = session;
  sequence = 0;
  return true;
}
void disconnectStream() {
  stream = "";
  tls.stop();
  digitalWrite(kIndicator, HIGH);
}
} // namespace

void setup() {
  // One USB write can contain the full CA certificate and provisioning message.
  Serial.setRxBufferSize(kMaxConfig + 2);
  Serial.begin(115200);
  pinMode(kIndicator, OUTPUT);
  digitalWrite(kIndicator, HIGH);
  if (!nvs.begin("robos", false)) return;
  secret = nvs.getString("key");
  enrolled = secret.length() == 64;
  if (!enrolled) secret = nvs.getString("invite");
  if (secret.length() != 64) return;
  origin = nvs.getString("origin");
  cert = nvs.getString("ca");
  timeHost = nvs.getString("ntp");
  if (!origin.startsWith("https://") || !cert.length() || !timeHost.length()) return;
  if (!cameraStart()) {
    Serial.println("Camera unavailable. Verify U174-B revision 0x01, PSRAM and driver.");
    return;
  }
  tls.setCACert(cert.c_str());
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(nvs.getString("ssid").c_str(), nvs.getString("password").c_str());
  configTime(0, 0, timeHost.c_str());
  ready = true;
}

void loop() {
  static uint32_t lastFrame=0, lastSignal=0, lastTry=0;
  provision();
  if (!ready) {delay(100); return;}
  if (WiFi.status()!=WL_CONNECTED || time(nullptr)<1704067200) {
    if (stream.length()) disconnectStream();
    delay(200);
    return;
  }
  if (!stream.length()) {
    if (millis()-lastTry<6000) { delay(50); return; }
    lastTry=millis();
    if (!handshake()) {
      Serial.println(ready ? "Connection failed. Check time and CA."
                           : "Credential rejected. Pair again over USB.");
      disconnectStream();
      return;
    }
    digitalWrite(kIndicator, LOW);
  }
  if (millis()-lastSignal>=kSignalMs) {
    lastSignal=millis();
    if (jsonPost("telemetry", String("{\"signal\":")+WiFi.RSSI()+"}") != 200) {
      disconnectStream();
      return;
    }
  }
  if (millis()-lastFrame<kFrameMs) {delay(8);return;}
  lastFrame=millis();
  camera_fb_t* fb=esp_camera_fb_get();
  const bool valid=fb && fb->format==PIXFORMAT_JPEG && fb->width==320 && fb->height==240 && fb->len<=320*1024;
  const int result=valid?post("frame", fb->buf, fb->len, true, nullptr):-1;
  if (fb) esp_camera_fb_return(fb);
  if (result!=200) disconnectStream();
}
