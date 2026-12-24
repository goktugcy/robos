// Two-way sound on its own connection, apart from the drive commands: 8-bit mu-law, 16 kHz,
// in blocks of 20 ms. Used by the CyberPi and by test/host.cpp.
#pragma once
#include "link.h"

namespace robos {

constexpr int VOICE_BLOCK = 320;

inline uint8_t toMulaw(int sample) {
  int sign = sample < 0 ? 0x80 : 0, value = std::min(std::abs(sample), 32635) + 132, exponent = 7;
  while (exponent && !(value & 0x80 << exponent)) exponent--;
  return ~(sign | exponent << 4 | (value >> (exponent + 3) & 15));
}
inline int fromMulaw(uint8_t code) {
  code = ~code;
  int value = ((((code & 15) << 3) + 132) << (code >> 4 & 7)) - 132;
  return code & 0x80 ? -value : value;
}

// The board's microphone and speaker. hear() gives a whole block or nothing.
bool hear(uint8_t block[VOICE_BLOCK]);
void speak(const uint8_t *data, size_t size);

class Voice : public Link {
public:
  using Link::Link;
  void join(const Settings &settings) {
    std::string robot;
    Bytes key(32), fresh(16);
    if (!loadKey(robot, key.data())) throw Ended{"unpaired"};
    connect(settings.host, settings.port);
    randomBytes(fresh.data(), fresh.size());
    std::string dn = hex(fresh);
    send("VOICE|2|" + robot + "|" + dn);
    std::string sn = expect("CHAL", 2)[1];
    send("PROOF|" + hex(hmac(key, "voice|" + sn + "|" + dn)));
    auto ok = expect("OK", 3);
    if (ok[1] != robot || !same(ok[2], hex(hmac(key, "voice-ready|" + sn + "|" + dn)))) throw Ended{"server"};
  }
  // Carries sound until neither direction is wanted. Ends by throwing if the link fails.
  void run() {
    uint8_t block[VOICE_BLOCK];
    size_t left = 0;
    while (true) {
      {
        std::lock_guard<std::mutex> hold(shared.lock);
        if (!shared.listen && !shared.talk) return;
      }
      if (ready(5, false)) fill();
      if (!buffer.empty()) speak(reinterpret_cast<const uint8_t *>(buffer.data()), buffer.size()), buffer.clear();
      // Never waits for a slow network: the microphone's queue drops what does not fit.
      while (left || hear(block)) {
        if (!left) left = VOICE_BLOCK;
        auto sent = ::send(fd, block + VOICE_BLOCK - left, left, 0);
        if (sent > 0) left -= sent;
        else if (sent < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) break;
        else throw Ended{"send"};
      }
    }
  }
};

// Opens the sound connection while the panel wants one. Runs for ever in its own task.
template <typename Wait> void carryVoice(Shared &shared, const Settings &settings, Wait wait) {
  while (true) {
    bool wanted;
    {
      std::lock_guard<std::mutex> hold(shared.lock);
      wanted = shared.listen || shared.talk;
    }
    if (!wanted) {
      wait(20);
      continue;
    }
    try {
      Voice voice(shared);
      voice.join(settings);
      say("voice on");
      voice.run();
      say("voice off");
    } catch (const Ended &end) {
      say("voice ended " + end.why);
      wait(1000);
    }
  }
}

} // namespace robos
