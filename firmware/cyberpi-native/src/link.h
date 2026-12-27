// RobOS robot link 2, the same protocol as firmware/cyberpi/robot.py: see docs/robot-link.md.
// The robot dials the server. Both sides prove the shared key with fresh nonces; later frames
// carry a sequence number.
#pragma once
#ifdef ESP_PLATFORM
#include <lwip/netdb.h>
#include <lwip/sockets.h>
#else
#include <netdb.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <sys/select.h>
#include <sys/socket.h>
#include <unistd.h>
#endif
#include <cerrno>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <fcntl.h>
#include <vector>

#include "platform.h"
#include "x25519.h"

namespace robos {

// The server takes the first number as the version of the link's features. The panel shows
// robot33-rasta.4 as RobOS Rasta v4.
constexpr const char *FIRMWARE = "robot33-rasta.4", *NAME = "RobOS Rasta v4";
constexpr const char *CAPS = "light,loudness,battery,distance,line,orientation,acceleration,gyro,inputs,encoderAngles,encoderSpeeds";
constexpr int SILENCE_MS = 3000, TELEMETRY_MS = 200, INFO_MS = 5000, POWER_MS = 2000;
// In standby everything is sent together this often, so that the radio sleeps in between.
constexpr int REST_MS = 10000, REST_SILENCE_MS = 25000;

struct Ended {
  std::string why;
  bool refused = false;
};

using Bytes = std::vector<uint8_t>;
inline Bytes bytes(const std::string &s) { return Bytes(s.begin(), s.end()); }
inline Bytes sha(const Bytes &data) {
  Bytes out(32);
  sha256(data.data(), data.size(), out.data());
  return out;
}
inline Bytes hmac(Bytes key, const std::string &text) {
  if (key.size() > 64) key = sha(key);
  key.resize(64);
  Bytes inner, outer;
  for (uint8_t b : key) inner.push_back(b ^ 0x36), outer.push_back(b ^ 0x5c);
  inner.insert(inner.end(), text.begin(), text.end());
  Bytes hash = sha(inner);
  outer.insert(outer.end(), hash.begin(), hash.end());
  return sha(outer);
}
inline std::string hex(const Bytes &data) {
  std::string out;
  for (uint8_t b : data) out += "0123456789abcdef"[b >> 4], out += "0123456789abcdef"[b & 15];
  return out;
}
inline Bytes unhex(const std::string &text) {
  Bytes out;
  if (text.size() % 2 || text.find_first_not_of("0123456789abcdef") != std::string::npos) return out;
  for (size_t i = 0; i < text.size(); i += 2) out.push_back(strtoul(text.substr(i, 2).c_str(), nullptr, 16));
  return out;
}
inline bool same(const std::string &a, const std::string &b) {
  uint8_t diff = a.size() != b.size();
  for (size_t i = 0; i < a.size() && i < b.size(); i++) diff |= a[i] ^ b[i];
  return !diff;
}
inline std::vector<std::string> split(const std::string &text, char mark) {
  std::vector<std::string> out{""};
  for (char c : text)
    if (c == mark) out.emplace_back();
    else out.back() += c;
  return out;
}
inline long long whole(const std::string &text, long long low, long long high) {
  char *end = nullptr;
  errno = 0;
  long long value = strtoll(text.c_str(), &end, 10);
  if (text.empty() || errno || *end || value < low || value > high) throw Ended{"frame"};
  return value;
}
template <typename... A> std::string format(const char *pattern, A... args) {
  char out[160];
  snprintf(out, sizeof out, pattern, args...);
  return out;
}

class Link {
public:
  explicit Link(Shared &shared) : shared(shared) {}
  ~Link() {
    if (fd >= 0) ::close(fd);
  }

  void connect(const std::string &host, int port) {
    addrinfo hints{}, *found = nullptr;
    hints.ai_family = AF_INET, hints.ai_socktype = SOCK_STREAM;
    if (getaddrinfo(host.c_str(), std::to_string(port).c_str(), &hints, &found) || !found) throw Ended{"address"};
    fd = ::socket(AF_INET, SOCK_STREAM, 0);
    if (fd >= 0) fcntl(fd, F_SETFL, fcntl(fd, F_GETFL, 0) | O_NONBLOCK);
    int done = fd < 0 ? -1 : ::connect(fd, found->ai_addr, found->ai_addrlen);
    bool waiting = done < 0 && errno == EINPROGRESS;
    freeaddrinfo(found);
    if (done < 0 && !waiting) throw Ended{"connect"};
    if (!ready(5000, true)) throw Ended{"connect"};
    int error = 0;
    socklen_t size = sizeof error;
    getsockopt(fd, SOL_SOCKET, SO_ERROR, &error, &size);
    if (error) throw Ended{"connect"};
    int on = 1;
    setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &on, sizeof on);
  }

  void handshake(const Settings &settings) {
    std::string robot;
    Bytes key(32), secret;
    bool known = loadKey(robot, key.data());
    bool enroll = !settings.inviteId.empty() && robot != settings.inviteId;
    if (enroll) robot = settings.inviteId, secret = sha(bytes(settings.invite));
    else if (!known) throw Ended{"unpaired", true};
    Bytes fresh(16);
    randomBytes(fresh.data(), fresh.size());
    std::string dn = hex(fresh);
    send(std::string(enroll ? "ENROLL" : "HELLO") + "|2|" + robot + "|" + dn + "|" + FIRMWARE + "|" + CAPS);
    std::string sn = expect("CHAL", 2)[1];
    if (sn.size() != 32) throw Ended{"handshake"};
    std::string proof = hex(hmac(enroll ? secret : key, (enroll ? "enroll|" : "auth|") + sn + "|" + dn));
    if (enroll) key = hmac(secret, "key|" + sn + "|" + dn);
    send("PROOF|" + proof);
    auto ok = expect("OK", 3);
    if (ok[1] != robot || !same(ok[2], hex(hmac(key, "ready|" + sn + "|" + dn)))) throw Ended{"server"};
    if (enroll) saveKey(robot, key.data());
  }

  // Asks to pair without an invitation. Both sides make a fresh key and show the same code;
  // the user compares the codes and confirms on both, here with button B. The robot commits to
  // its key before it sees the server's, so nobody in between can search for a matching code.
  void join(Settings &settings) {
    Bytes secret(32), open(32), common(32);
    const uint8_t base[32] = {9};
    randomBytes(secret.data(), 32);
    x25519(open.data(), secret.data(), base);
    std::string own = hex(open);
    send("JOIN|2|" + hex(sha(bytes("robos-join|" + own))) + "|" + FIRMWARE + "|" + CAPS);
    std::string other = expect("KEY", 2)[1];
    Bytes theirs = unhex(other);
    if (theirs.size() != 32) throw Ended{"handshake"};
    x25519(common.data(), secret.data(), theirs.data());
    if (common == Bytes(32)) throw Ended{"handshake"};
    std::string both = own + "|" + other;
    Bytes key = hmac(common, "join|" + both), digest = sha(bytes("code|" + both));
    unsigned long number = 0;
    for (int i = 0; i < 4; i++) number = number << 8 | digest[i];
    send("OPEN|" + own);
    struct Shown {
      Shared &shared;
      void set(const std::string &code) {
        std::lock_guard<std::mutex> hold(shared.lock);
        shared.code = code, shared.agreed = false;
      }
      ~Shown() { set(""); }
    } shown{shared};
    shown.set(format("%06lu", number % 1000000));
    say(format("code %06lu", number % 1000000));
    bool armed = false, agreed = false;
    for (int64_t end = nowMs() + 125000; nowMs() < end;) {
      bool now = false;
      {
        // A new press counts, not one held from before or the one that ends a stop.
        std::lock_guard<std::mutex> hold(shared.lock);
        bool down = shared.buttons & 2;
        now = down && armed && !agreed && !shared.motion.latched;
        armed = !down && !shared.motion.latched;
        if (now) shared.agreed = agreed = true;
      }
      if (now) send("YES|" + hex(hmac(key, "yes|" + both)));
      if (ready(20, false)) fill();
      std::string line;
      if (!next(line)) continue;
      auto parts = split(line, '|');
      if (parts[0] == "NO") throw Ended{parts.size() > 1 ? parts[1] : "denied", true};
      if (!agreed || parts[0] != "OK" || parts.size() != 3 || parts[1].size() != 36 ||
          !same(parts[2], hex(hmac(key, "joined|" + parts[1]))))
        throw Ended{"server"};
      saveKey(parts[1], key.data());
      dropInvite();
      settings.inviteId.clear(), settings.invite.clear();
      return;
    }
    throw Ended{"timeout"};
  }

  // Runs until the connection ends, which is always reported by throwing.
  void session(const std::string &last) {
    int64_t now = nowMs();
    heard = now, info = now + 1000, window = now, power = now;
    report(now);
    while (true) {
      std::string line;
      // Waits at most a few milliseconds, and wakes as soon as a command arrives.
      bool some = ready(rest ? 500 : 5, false);
      if (some) fill();
      now = nowMs();
      while (next(line)) handle(line, now);
      now = nowMs();
      longest = std::max(longest, int(now - turned)), turned = now, turns++;
      if (now - heard > (rest ? REST_SILENCE_MS : SILENCE_MS)) throw Ended{"silent"};
      tick(now, last);
    }
  }

protected:
  Shared &shared;
  int fd = -1;
  std::string buffer;
  long long inbound = 0, outbound = 0;
  int64_t heard = 0, reported = 0, info = 0, window = 0, power = 0, turned = nowMs();
  int turns = 0, longest = 0;
  bool rest = false;

  bool ready(int ms, bool writing) {
    fd_set set;
    FD_ZERO(&set);
    FD_SET(fd, &set);
    timeval wait{ms / 1000, (ms % 1000) * 1000};
    return select(fd + 1, writing ? nullptr : &set, writing ? &set : nullptr, nullptr, &wait) > 0;
  }
  void send(const std::string &text) {
    std::string data = text + "\n";
    size_t at = 0;
    int64_t start = nowMs();
    while (at < data.size()) {
      auto sent = ::send(fd, data.data() + at, data.size() - at, 0);
      if (sent > 0) at += sent;
      else if (sent < 0 && (errno == EAGAIN || errno == EWOULDBLOCK) && nowMs() - start < 1000) ready(20, true);
      else throw Ended{"send"};
    }
  }
  void fill() {
    char part[512];
    auto got = ::recv(fd, part, sizeof part, 0);
    if (got == 0) throw Ended{"closed"};
    if (got < 0) {
      if (errno == EAGAIN || errno == EWOULDBLOCK) return;
      throw Ended{"receive"};
    }
    buffer.append(part, got);
    if (buffer.size() > 4096) throw Ended{"long"};
  }
  bool next(std::string &line) {
    size_t cut = buffer.find('\n');
    if (cut == std::string::npos) return false;
    line = buffer.substr(0, cut);
    buffer.erase(0, cut + 1);
    if (!line.empty() && line.back() == '\r') line.pop_back();
    return true;
  }
  std::vector<std::string> expect(const std::string &tag, size_t count) {
    int64_t end = nowMs() + 5000;
    std::string line;
    while (nowMs() < end) {
      if (!next(line)) {
        if (ready(100, false)) fill();
        continue;
      }
      auto parts = split(line, '|');
      if (parts[0] == "NO") throw Ended{parts.size() > 1 ? parts[1] : "denied", true};
      if (parts[0] != tag || parts.size() != count) throw Ended{"handshake"};
      return parts;
    }
    throw Ended{"timeout"};
  }

  void handle(const std::string &line, int64_t now) {
    auto parts = split(line, '|');
    if (parts.size() < 2) throw Ended{"frame"};
    long long seq = whole(parts[1], 1, 9999999999999LL);
    if (seq <= inbound) throw Ended{"replay"};
    const std::string &kind = parts[0];
    bool answer = false;
    if (kind == "D" && parts.size() == 5) {
      int left = whole(parts[2], -100, 100), right = whole(parts[3], -100, 100), ttl = whole(parts[4], 0, 100000);
      {
        std::lock_guard<std::mutex> hold(shared.lock);
        if (!shared.rest) shared.motion.drive(left, right, ttl, now);
      }
      wakeBus();
    } else if (kind == "S" && parts.size() == 2) {
      {
        std::lock_guard<std::mutex> hold(shared.lock);
        shared.motion.stop();
      }
      wakeBus();
    } else if (kind == "P" && parts.size() == 2) {
      answer = true;
    } else if (kind == "Z" && parts.size() == 3) {
      rest = whole(parts[2], 0, 1);
      {
        std::lock_guard<std::mutex> hold(shared.lock);
        shared.motion.stop();
        shared.rest = rest;
      }
      wakeBus();
      reported = 0, info = power = now;
    } else if (kind == "L" && parts.size() == 5 && parts[3].size() == 6 &&
               parts[3].find_first_not_of("0123456789abcdef") == std::string::npos &&
               (parts[4] == "off" || parts[4] == "red" || parts[4] == "green" || parts[4] == "blue")) {
      int eyes = whole(parts[2], 0, 100);
      std::lock_guard<std::mutex> hold(shared.lock);
      shared.eyes = eyes, shared.colour = strtoul(parts[3].c_str(), nullptr, 16), shared.fill = parts[4];
    } else if (kind == "W" && parts.size() == 4 && (parts[2] == "status" || parts[2] == "text" || parts[2] == "off")) {
      auto lines = parts[3].empty() ? std::vector<std::string>() : split(parts[3], '~');
      bool plain = lines.size() <= 8;
      for (auto &text : lines) {
        plain = plain && text.size() <= 24;
        for (char c : text) plain = plain && c >= 32 && c < 126;
      }
      if (!plain) throw Ended{"frame"};
      std::lock_guard<std::mutex> hold(shared.lock);
      shared.screen = parts[2], shared.lines = lines, shared.drawn++;
    } else if (kind == "A" && parts.size() == 5 && (parts[2] == "sound" || parts[2] == "tone") && parts[3].size() <= 24) {
      int volume = whole(parts[4], 1, 100);
      std::lock_guard<std::mutex> hold(shared.lock);
      shared.soundKind = parts[2], shared.sound = parts[3], shared.volume = volume, shared.sounded++;
    } else if (kind == "M" && parts.size() == 5) {
      bool listen = whole(parts[2], 0, 1), talk = whole(parts[3], 0, 1);
      int volume = whole(parts[4], 0, 100);
      std::lock_guard<std::mutex> hold(shared.lock);
      shared.listen = listen, shared.talk = talk, shared.voiceVolume = volume;
    } else {
      throw Ended{"frame"};
    }
    inbound = seq, heard = now;
    // At once, so the server can measure the round trip.
    if (answer) report(now);
  }

  void frame(const std::string &kind, const std::string &body) {
    send(kind + "|" + std::to_string(++outbound) + "|" + body);
  }

  void report(int64_t now) {
    std::string text;
    {
      std::lock_guard<std::mutex> hold(shared.lock);
      const Motion &m = shared.motion;
      // Order: light, loudness, battery, distance, line, orientation, acceleration, gyro,
      // inputs, encoder angles, encoder speeds. A dash marks a missing reading.
      auto percent = [](int value) { return value < 0 ? std::string("-") : std::to_string(value); };
      // The battery's charge is left to the server, which works it out from the voltage.
      text = percent(shared.light) + "|" + percent(shared.loudness) + "|-|";
      text += m.fresh(now) && m.cm() >= 5 ? format("%.1f", std::min(300.0f, m.cm())) : "-";
      text += "|";
      if (shared.lineAt && now - shared.lineAt < 1000)
        for (int i = 3; i >= 0; i--) text += shared.line >> i & 1 ? '1' : '0';
      else text += "-";
      const Imu &imu = shared.imu;
      if (imu.at && now - imu.at < 500) {
        text += format("|%.1f,%.1f,%.1f", imu.pitch, imu.roll, imu.yaw);
        text += format("|%.2f,%.2f,%.2f", imu.acc[0], imu.acc[1], imu.acc[2]);
        text += format("|%.1f,%.1f,%.1f|", imu.gyro[0], imu.gyro[1], imu.gyro[2]);
      } else {
        text += "|-|-|-|";
      }
      if (shared.boardReady)
        for (int i = 0; i < 7; i++) text += shared.buttons >> i & 1 ? '1' : '0';
      else text += "-";
      bool wheels = shared.angleAt[0] && shared.angleAt[1] && now - std::min(shared.angleAt[0], shared.angleAt[1]) < 1000;
      text += wheels ? format("|%ld,%ld|%.1f,%.1f", lround(shared.angle[0]), lround(shared.angle[1]), shared.rpm[0], shared.rpm[1])
                     : std::string("|-|-");
      // What was measured just before standby is not what the sensors say now.
      if (rest) text = "-|-|-|-|-|-|-|-|-|-|-";
      text += format("|%d,%d|", m.left, m.right) + (m.latched ? "latch" : m.state);
    }
    frame("T", text + "|" + std::to_string(inbound));
    reported = now;
  }

  void tick(int64_t now, const std::string &last) {
    int hit, bump, shake, charge = -1;
    float volts = 0, peak = 0;
    {
      std::lock_guard<std::mutex> hold(shared.lock);
      hit = shared.motion.hitPower, shared.motion.hitPower = -1;
      bump = shared.motion.bumpPower, shake = shared.motion.bumpShake, shared.motion.bumpPower = -1;
      if (shared.voltsAt && now - shared.voltsAt < 5000) volts = shared.volts;
      if (shared.chargeAt && now - shared.chargeAt < 10000) charge = shared.charge;
      if (now >= info) peak = shared.peak, shared.peak = 0;
    }
    if (hit >= 0) frame("H", format("obstacle|%d|0", std::min(100, hit)));
    if (bump >= 0) frame("H", format("bump|%d|%d", std::min(100, bump), shake));
    if (now - reported >= (rest ? REST_MS : TELEMETRY_MS)) report(now);
    if (now >= power) {
      power = now + (rest ? REST_MS : POWER_MS);
      std::string state = charge < 0 ? "-" : std::to_string(charge);
      if (volts >= 2.5f && volts <= 5) frame("B", format("%.3f|", volts) + state);
    }
    if (now >= info) {
      info = now + (rest ? REST_MS : INFO_MS);
      frame("I", format("native up=%lld boot=%d last=%s n=%d gap=%d win=%d shake=%.2f", (long long)(now / 1000), bootReason(), last.substr(0, 16).c_str(), turns, longest, int(now - window), peak));
      window = now, turns = longest = 0;
    }
  }
};

// One connection to the server: a session, or a request to pair after the server refused the
// robot for want of a valid key. Always ends by throwing, except after a pairing.
inline void visit(Shared &shared, Settings &settings, std::string &last, void (*online)()) {
  Link link(shared);
  link.connect(settings.host, settings.port);
  if (last == "denied" || last == "unpaired") {
    // Whatever comes of it, the next visit tries the key again.
    last = "join";
    link.join(settings);
    say("paired");
    return;
  }
  link.handshake(settings);
  say("online");
  online();
  link.session(last);
}

} // namespace robos
