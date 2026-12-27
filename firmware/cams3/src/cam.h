// The camera's connection to the RobOS server, on the robot link's port: see
// docs/robot-link.md. Used by the camera and, with pretend pictures, by test/host.cpp. The
// handshake's building blocks are the CyberPi firmware's own.
#pragma once
#include "card.h"
#include "link.h"

namespace robos {

// The panel shows this as RobOS Rasta Cam v5.
constexpr const char *CAM_FIRMWARE = "cams3-rasta.5", *CAM_NAME = "RobOS Rasta Cam v5";
constexpr int CAM_SILENCE_MS = 5000, CAM_NOTE_MS = 2000, CAM_SEND_MS = 3000;
// In standby the server speaks less often, and so does the camera.
constexpr int CAM_REST_SILENCE_MS = 20000, CAM_REST_NOTE_MS = 5000;

// What the server wants to see.
struct Look {
  std::string size = "hd"; // vga, hd or fhd
  bool flip = false;
  int light = 2; // the sensor's clock divider: more is brighter and slower
  int fps = 1;
  bool operator==(const Look &o) const {
    return size == o.size && flip == o.flip && light == o.light && fps == o.fps;
  }
};

// The board's part. grab() gives the newest JPEG until drop() is called.
bool grab(const uint8_t *&data, size_t &size);
void drop();
void show(const Look &look);
std::string note();
// What the server wants on the card, and its clock in seconds, for the files' dates.
void keep(const CardPlan &plan, long long clock);
void formatCard();
// Called before the first picture: starts the sensor and the card if they are off.
void awake();
// The robot is in standby: the sensor, the card and the LED go off, while the connection stays, so
// that the next awake() is quick. Called again and again until then.
void standby();

class Camera : public Link {
public:
  using Link::Link;

  void join(Settings &settings) {
    std::string id;
    Bytes key(32), fresh(16);
    bool known = loadKey(id, key.data());
    // A used invitation has become the stored key, so it is not offered again.
    bool enroll = !settings.inviteId.empty() && id != settings.inviteId;
    if (enroll) id = settings.inviteId, key = sha(bytes(settings.invite));
    else if (!known) throw Ended{"unpaired", true};
    connect(settings.host, settings.port);
    randomBytes(fresh.data(), fresh.size());
    std::string dn = hex(fresh);
    send(std::string(enroll ? "CAMNEW" : "CAM") + "|2|" + id + "|" + dn + "|" + CAM_FIRMWARE);
    std::string sn = expect("CHAL", 2)[1];
    if (sn.size() != 32) throw Ended{"handshake"};
    std::string nonces = sn + "|" + dn;
    send("PROOF|" + hex(hmac(key, (enroll ? "cam-enroll|" : "cam-auth|") + nonces)));
    if (enroll) key = hmac(key, "key|" + nonces);
    auto ok = expect("OK", 3);
    if (ok[1] != id || !same(ok[2], hex(hmac(key, "cam-ready|" + nonces)))) throw Ended{"server"};
    if (enroll) saveKey(id, key.data());
  }

  // Sends pictures until the connection ends, which is always reported by throwing.
  void run() {
    Look look;
    int64_t heard = nowMs(), next = 0, noted = 0;
    bool told = false, resting = false;
    while (true) {
      if (ready(resting ? 500 : 5, false)) fill();
      std::string line;
      while (this->next(line)) {
        heard = nowMs();
        if (nap(line)) {
          standby();
          heard = nowMs(), told = false, resting = true;
          continue;
        }
        if (card(line)) continue;
        Look wanted = read(line);
        if (!told) awake(), heard = nowMs();
        if (told && wanted == look) continue;
        if (!told || wanted.size != look.size || wanted.flip != look.flip || wanted.light != look.light)
          show(wanted);
        look = wanted, told = true, resting = false, next = std::min(next, heard + 1000 / look.fps);
      }
      int64_t now = nowMs();
      if (now - heard > (resting ? CAM_REST_SILENCE_MS : CAM_SILENCE_MS)) throw Ended{"silent"};
      if (!told && !resting) continue;
      if (now - noted >= (resting ? CAM_REST_NOTE_MS : CAM_NOTE_MS)) {
        noted = now;
        std::string text = note();
        packet('I', reinterpret_cast<const uint8_t *>(text.data()), text.size());
      }
      if (resting || now < next) continue;
      const uint8_t *data = nullptr;
      size_t size = 0;
      if (!grab(data, size)) continue;
      // Keeps to the pace on average, but never catches up on pictures it missed.
      next = std::max(next + 1000 / look.fps, now);
      try {
        if (size && size <= 512 * 1024) packet('F', data, size);
      } catch (...) {
        drop();
        throw;
      }
      drop();
    }
  }

private:
  // Z|sequence|seconds: nothing is wanted until the next C. Rasta Cam v4 slept for the seconds.
  bool nap(const std::string &line) {
    auto parts = split(line, '|');
    if (parts[0] != "Z") return false;
    if (parts.size() != 3) throw Ended{"frame"};
    long long sequence = whole(parts[1], 1, 9999999999999LL);
    if (sequence <= inbound) throw Ended{"frame"};
    inbound = sequence;
    whole(parts[2], 5, 3600);
    return true;
  }
  // S|sequence|record 0/1|on a full card: 0 stop, 1 delete the oldest|rate|clock, or X|sequence
  // to format an unreadable card.
  bool card(const std::string &line) {
    auto parts = split(line, '|');
    if (parts[0] != "S" && parts[0] != "X") return false;
    if (parts.size() != (parts[0] == "S" ? 6 : 2)) throw Ended{"frame"};
    long long sequence = whole(parts[1], 1, 9999999999999LL);
    if (sequence <= inbound) throw Ended{"frame"};
    inbound = sequence;
    if (parts[0] == "X") return formatCard(), true;
    CardPlan plan;
    plan.on = whole(parts[2], 0, 1), plan.loop = whole(parts[3], 0, 1), plan.fps = whole(parts[4], 1, 15);
    keep(plan, whole(parts[5], 0, 9999999999LL));
    return true;
  }
  Look read(const std::string &line) {
    auto parts = split(line, '|');
    if (parts.size() != 6 || parts[0] != "C") throw Ended{"frame"};
    long long sequence = whole(parts[1], 1, 9999999999999LL);
    if (sequence <= inbound || (parts[2] != "fhd" && parts[2] != "hd" && parts[2] != "vga")) throw Ended{"frame"};
    inbound = sequence;
    Look look;
    look.size = parts[2], look.flip = whole(parts[3], 0, 1);
    look.light = whole(parts[4], 1, 4), look.fps = whole(parts[5], 1, 30);
    return look;
  }
  // A slow network holds this up, so the next picture is a fresh one and not one from a queue.
  void packet(char kind, const uint8_t *data, size_t size) {
    const uint8_t head[4] = {uint8_t(kind), uint8_t(size >> 16), uint8_t(size >> 8), uint8_t(size)};
    int64_t end = nowMs() + CAM_SEND_MS;
    push(head, sizeof head, end);
    push(data, size, end);
  }
  void push(const uint8_t *data, size_t size, int64_t end) {
    while (size) {
      auto sent = ::send(fd, data, size, 0);
      if (sent > 0) data += sent, size -= sent;
      else if (sent < 0 && (errno == EAGAIN || errno == EWOULDBLOCK) && nowMs() < end) ready(20, true);
      else throw Ended{"send"};
    }
  }
};

} // namespace robos
