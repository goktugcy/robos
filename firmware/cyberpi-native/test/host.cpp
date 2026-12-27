// The robot's link and safety code on a computer, with pretend wheels. Used by
// tests/integration/native.test.ts against a real RobOS server; it is not part of the firmware.
//   host <port> <robot id> <invitation> <key file>    commands on stdin: range <cm>, a, b, confirm
#include <chrono>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <iterator>
#include <random>
#include <thread>
#ifdef __APPLE__
#include <CommonCrypto/CommonDigest.h>
#else
#include <openssl/sha.h>
#endif

#include "../src/frames.h"
#include "../src/link.h"
#include "../src/sounds.h"
#include "../src/speaker.h"
#include "../src/voice.h"

using namespace robos;
static Shared shared;
static std::string keyFile;
static std::mutex printing;

namespace robos {
int bootReason() { return 1; }
int64_t nowMs() {
  return 1000 + std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();
}
void randomBytes(uint8_t *out, size_t size) {
  std::random_device random;
  for (size_t i = 0; i < size; i++) out[i] = random();
}
void sha256(const uint8_t *data, size_t size, uint8_t out[32]) {
#ifdef __APPLE__
  CC_SHA256(data, CC_LONG(size), out);
#else
  SHA256(data, size, out);
#endif
}
bool loadKey(std::string &robot, uint8_t key[32]) {
  std::ifstream in(keyFile, std::ios::binary);
  return bool(std::getline(in, robot)) && bool(in.read(reinterpret_cast<char *>(key), 32));
}
void saveKey(const std::string &robot, const uint8_t key[32]) {
  std::ofstream(keyFile, std::ios::binary) << robot << "\n" << std::string(key, key + 32);
}
void dropInvite() { say("invitation dropped"); }
void wakeBus() {}
// A pretend microphone, a rising tone of block numbers, and a speaker that names what it plays.
bool hear(uint8_t block[VOICE_BLOCK]) {
  static int64_t next = 0;
  static uint8_t count = 0;
  int64_t now = nowMs();
  bool listen;
  {
    std::lock_guard<std::mutex> hold(shared.lock);
    listen = shared.listen;
  }
  if (!listen || now < next) return false;
  next = now + 20;
  memset(block, ++count, VOICE_BLOCK);
  return true;
}
void speak(const uint8_t *data, size_t size) { say(format("voice %d %d", data[0], int(size))); }
void say(const std::string &line) {
  std::lock_guard<std::mutex> hold(printing);
  std::cout << line << std::endl;
}
} // namespace robos

static void check(bool ok, const char *what) {
  if (ok) return;
  std::cerr << "failed: " << what << std::endl;
  exit(1);
}
static bool equal(const Frame &f, std::initializer_list<int> want) {
  return f.size == want.size() && std::equal(want.begin(), want.end(), f.data);
}

// The bus frames and the safety rules on their own.
static void self() {
  // Known frames: the requests OpenMBot measured on an mBot2.
  check(equal(voltageFrame(), {0xf0, 0x01, 0x67, 0x07, 0x71, 0x60, 0xf7}), "voltage frame");
  check(equal(angleFrame(1), {0xf0, 0x01, 0x67, 0x07, 0x1a, 0x01, 0x0a, 0xf7}), "left angle frame");
  check(equal(angleFrame(2), {0xf0, 0x01, 0x67, 0x07, 0x1a, 0x02, 0x0b, 0xf7}), "right angle frame");
  check(equal(rangeFrame(1), {0xf0, 0x01, 0x63, 0x0f, 0x01, 0x74, 0xf7}), "range frame");
  Parser p;
  int seen = 0;
  float cm = 0;
  for (int b : {0x55, 0xf0, 0x03, 0xf0, 0x03, 0x63, 0x0f, 0x01, 0x00, 0x00, 0x58, 0x1c, 0x04, 0x6e, 0xf7})
    if (p.feed(b)) seen += p.is(ULTRASONIC, 1, 5) && realOf(p.body + 4, cm);
  check(seen == 1 && cm == 300, "measured range reply");
  for (int b : {0xf0, 0x03, 0x63, 0x0f, 0x01, 0x00, 0x00, 0x58, 0x1c, 0x04, 0x6d, 0xf7}) check(!p.feed(b), "bad checksum");

  // From CyberOS's command table, with its checksum rule.
  check(equal(chargeFrame(), {0xf0, 0x01, 0x67, 0x07, 0x77, 0x66, 0xf7}), "charge frame");
  check(equal(lineFrame(4), {0xf0, 0x04, 0x63, 0x20, 0x04, 0x0b, 0xf7}), "line frame");
  check(equal(fillFrame(4, 7), {0xf0, 0x04, 0x63, 0x20, 0x11, 0x07, 0x1f, 0xf7}), "fill light frame");
  Frame bright = eyesFrame(2, 100);
  check(bright.size == 23 && bright.data[5] == 100 && bright.data[6] == 0, "eyes take 0 to 100");
  float degrees = 0;
  check(angleOf(Frame(0, 0, 0).real(-725.5f).data + 5, degrees) && degrees == -725.5f, "angle as a float");
  check(angleOf(Frame(0, 0, 0).groups(uint32_t(-725), 5).data + 5, degrees) && degrees == -725, "angle as whole degrees");
  const uint8_t filled[] = {0x2b, 0x7a, 0x7f, 0x7f, 0x7f};
  check(angleOf(filled, degrees) && degrees == -725, "negative whole degrees with the sign filled in");
  // The right wheel's answer as it came from the robot.
  const uint8_t answer[] = {0xf0, 0x01, 0x67, 0x07, 0x1a, 0x00, 0x0d, 0x6a, 0x7f, 0x7f, 0x0f, 0x0d, 0xf7};
  bool whole = false;
  for (uint8_t b : answer) whole = p.feed(b);
  check(whole && p.is(SHIELD, 0x1a, 6) && wheelOf(p.body[4]) == 1 && angleOf(p.body + 5, degrees) && degrees == -2803,
        "right angle from the robot");
  check(angleOf(Frame(0, 0, 0).groups(90, 5).data + 5, degrees) && degrees == 90, "small angle as whole degrees");

  Imu imu;
  const int16_t level[] = {0, 0, 8192}, rest[] = {40, -20, 65}, right[] = {40, -20, 65 - 5895}, up[] = {8192, 0, 0};
  int64_t t = 1000;
  for (int i = 0; i < 100; i++) imu.add(level, rest, true, t += 10);
  check(std::fabs(imu.pitch) < 0.1f && std::fabs(imu.roll) < 0.1f && std::fabs(imu.gyro[2]) < 0.1f && imu.yaw == 0, "level and at rest");
  check(std::fabs(imu.acc[2] - 9.81f) < 0.01f && imu.shake < 0.01f, "gravity");
  for (int i = 0; i < 100; i++) imu.add(level, right, false, t += 10);
  check(std::fabs(imu.yaw - 90) < 1, "a second at 90 degrees per second to the right");
  imu.add(up, rest, false, t += 10);
  check(imu.shake > 1.2f, "a knock");
  for (int i = 0; i < 100; i++) imu.add(up, rest, false, t += 10);
  check(imu.pitch > 89 && imu.pitch <= 90, "nose up");

  for (const char *name : {"hello", "metal-clash", "heartbeat", "load"}) {
    Synth synth(notesOf("sound", name));
    float value, loudest = 0;
    int samples = 0;
    while (synth.next(value)) loudest = std::max(loudest, std::fabs(value)), samples++;
    check(samples > AUDIO_RATE / 20 && samples < AUDIO_RATE * 3 && loudest > 0.3f && loudest <= 1, name);
  }
  check(notesOf("tone", "440").size() == 1 && notesOf("tone", "6000").empty() && notesOf("sound", "nothing").empty(), "tones");

  int worst = 0;
  for (int v = -32000; v <= 32000; v += 7) worst = std::max(worst, std::abs(fromMulaw(toMulaw(v)) - v) * 100 / (std::abs(v) + 200));
  check(worst <= 4 && toMulaw(0) == 0xff && fromMulaw(0xff) == 0, "mu-law there and back");

  // A quiet tone as the ear gets it, without what lies above the voice. The old way, whole
  // steps at 16 kHz, is the measure.
  auto noise = [](bool better) {
    Fine fine;
    const double turn = 2 * 3.14159265358979 * 440 / 64000;
    float smooth[4] = {};
    double in = 0, quad = 0, all = 0, sum = 0;
    const int count = 64000;
    for (int i = -4000; i < count; i++) {
      static uint8_t out[4];
      if ((i & 3) == 0) {
        float value = 0.03f * std::sin(turn * i);
        if (better) fine.add(value, out);
        else for (uint8_t &level : out) level = uint16_t(32768 + value * 32000) >> 8;
      }
      float v = (out[i & 3] - 128) / 127.0f;
      for (float &stage : smooth) stage += (v - stage) * 0.35f, v = stage;
      if (i < 0) continue;
      in += v * std::sin(turn * i), quad += v * std::cos(turn * i), all += v * v, sum += v;
    }
    double mean = sum / count, tone = 2 * (in * in + quad * quad) / count;
    return std::pair<double, double>(tone / count, (all - tone - mean * mean * count) / count);
  };
  auto [oldTone, oldNoise] = noise(false);
  auto [newTone, newNoise] = noise(true);
  double oldRatio = 10 * std::log10(oldTone / oldNoise), newRatio = 10 * std::log10(newTone / newNoise);
  say(format("quiet tone over noise: %.1f dB before, %.1f dB now", oldRatio, newRatio));
  check(newRatio > oldRatio + 10, "the speaker's rounding noise");
  Fine still;
  uint8_t levels[4];
  for (int i = 0; i < 400; i++) still.add(i < 100 ? std::sin(i * 0.3f) : 0, levels);
  check(levels[0] == 128 && levels[1] == 128 && levels[2] == 128 && levels[3] == 128, "silence rests");
  for (int i = 0; i < 400; i++) still.add(i % 40 < 20 ? 1 : -1, levels), check(levels[0] > 0, "no overflow");

  // A voice with a gap in it: no jump at either edge, and a new reserve before it goes on.
  Joiner joiner;
  float before = 0, jump = 0;
  for (int i = 0; i < 1000; i++) {
    float value = joiner.next(i < 300 || i > 600, i < 300 || i > 600 ? 0.8f : 0);
    jump = std::max(jump, std::fabs(value - before)), before = value;
    if (i == 500) check(value == 0, "silent in a gap");
  }
  check(jump < 0.02f && before == 0.8f, "no clicks at a gap");
  check(!joiner.ready(900, 960) && joiner.ready(960, 960) && joiner.ready(10, 960), "a reserve first");
  joiner.gap();
  check(!joiner.ready(10, 960), "a new reserve after a gap");

  // RFC 7748, section 6.1.
  auto curve = [](const char *secret, const char *point) {
    Bytes out(32);
    x25519(out.data(), unhex(secret).data(), unhex(point).data());
    return hex(out);
  };
  const char *alice = "77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a";
  const char *bob = "de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f";
  check(curve(alice, "0900000000000000000000000000000000000000000000000000000000000000") ==
          "8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a", "X25519 public key");
  check(curve(alice, bob) == "4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742", "X25519 shared secret");

  Motion m;
  m.shaken(3, 900);
  check(m.bumpPower < 0, "a knock at rest is not reported");
  m.decide(1000);
  check(!m.moving(), "still at start");
  m.drive(100, -100, 9999, 1000);
  check(m.left == 60 && m.right == -60, "power limit");
  m.decide(1299);
  check(m.moving(), "drives until the watchdog");
  m.decide(1300);
  check(!m.moving() && !strcmp(m.state, "watchdog"), "watchdog");
  m.range(12, 2000), m.drive(30, 30, 300, 2000);
  check(!m.moving() && !strcmp(m.state, "obstacle") && m.hitPower < 0, "does not start towards an obstacle");
  m.drive(-30, -30, 300, 2000), m.decide(2010);
  check(m.moving(), "backs away from an obstacle");
  m.range(80, 2100), m.drive(30, 40, 300, 2100), m.range(3, 2150), m.decide(2150);
  check(!m.moving() && m.hitPower == 40, "stops at an obstacle and reports it");
  m.range(80, 2200), m.drive(30, 30, 300, 2200), m.latch(true);
  check(!m.moving(), "button A stops");
  m.drive(30, 30, 300, 2210);
  check(!m.moving(), "button A holds");
  m.latch(false), m.drive(30, 30, 300, 2220);
  check(m.moving(), "button B releases");
  m.decide(2221), m.shaken(1.2f, 2225);
  check(m.moving() && m.bumpPower == 30 && m.bumpShake == 60, "a knock while driving is reported");
  m.drive(30, 30, 0, 2230);
  check(!m.moving(), "an expired command does not drive");
}

int main(int argc, char **argv) {
  if (argc == 2) return notesOf("sound", argv[1]).empty(); // whether a sound is known
  self();
  if (argc < 5) return say("self test ok"), 0;
  Settings settings;
  settings.host = "127.0.0.1", settings.port = atoi(argv[1]), settings.inviteId = argv[2], settings.invite = argv[3];
  keyFile = argv[4];
  shared.volts = 3.99f, shared.boardReady = true, shared.charge = 1;
  shared.light = 40, shared.loudness = 25, shared.line = 0b1001;
  std::thread([] {
    int left = 0, right = 0;
    while (true) {
      std::this_thread::sleep_for(std::chrono::milliseconds(2));
      int64_t now = nowMs();
      std::lock_guard<std::mutex> hold(shared.lock);
      const int16_t level[] = {0, 0, 8192}, rest[] = {0, 0, 0};
      static bool asleep = false;
      if (shared.rest != asleep) {
        asleep = shared.rest, say(asleep ? "standby" : "awake");
        shared.light = asleep ? -1 : 40, shared.loudness = asleep ? -1 : 25;
      }
      if (!asleep && now - shared.imu.at >= 10) shared.imu.add(level, rest, true, now);
      static uint32_t drawn = 0, sounded = 0;
      static std::string fill = "off";
      if (shared.drawn != drawn) drawn = shared.drawn, say("screen " + shared.screen + " " + (shared.lines.empty() ? "" : shared.lines.back()));
      if (shared.sounded != sounded) sounded = shared.sounded, say("sound " + shared.sound + " " + std::to_string(shared.volume));
      if (shared.fill != fill) fill = shared.fill, say("fill " + fill);
      shared.chargeAt = shared.voltsAt = now;
      if (!asleep) shared.lineAt = shared.angleAt[0] = shared.angleAt[1] = now;
      static float cm = 80;
      cm = shared.motion.cm() == 300 ? 80 : shared.motion.cm();
      if (!asleep) shared.motion.range(cm, now);
      shared.motion.decide(now);
      if (shared.motion.left != left || shared.motion.right != right) {
        left = shared.motion.left, right = shared.motion.right;
        say(format("wheels %d %d %lld", left, right, (long long)now));
      }
    }
  }).detach();
  std::thread([] {
    std::string word;
    while (std::cin >> word) {
      float cm = 0;
      if (word == "range") std::cin >> cm;
      std::lock_guard<std::mutex> hold(shared.lock);
      if (word == "range") shared.motion.range(cm, nowMs());
      // A press of button B, as the board's loop would see it.
      if (word == "confirm") shared.buttons = 2;
      if (word == "a") shared.motion.latch(true);
      if (word == "b") shared.motion.latch(false);
    }
    exit(0);
  }).detach();
  std::thread([settings] {
    carryVoice(shared, settings, [](int ms) { std::this_thread::sleep_for(std::chrono::milliseconds(ms)); });
  }).detach();
  std::string last = "none";
  while (true) {
    try {
      {
        std::lock_guard<std::mutex> hold(shared.lock);
        shared.buttons = 0;
      }
      visit(shared, settings, last, [] {});
      continue;
    } catch (const Ended &end) {
      {
        std::lock_guard<std::mutex> hold(shared.lock);
        shared.lost();
      }
      last = end.why;
      say((end.refused ? "refused " : "offline ") + end.why);
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(200));
  }
}
