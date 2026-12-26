// Prepares sound for the ESP32's own converter, which has only eight bits. Used by the CyberPi and
// by test/host.cpp.
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>

namespace robos {

// Plays 16 kHz sound as 64 kHz. A filter smooths the steps between the samples, and the rounding
// to eight bits is made up for in the next samples, which moves its noise above the voice.
class Fine {
public:
  static constexpr int TIMES = 4;
  Fine() {
    for (int phase = 0; phase < TIMES; phase++) {
      float sum = 0;
      for (int i = 0; i < TAPS; i++) {
        float x = i - (TAPS - 1) / 2.0f - (TIMES - 1) / (2.0f * TIMES) + phase / float(TIMES);
        float window = 0.5f + 0.5f * std::cos(2 * PI_F * x / (TAPS + 1));
        sum += taps[phase][i] = (std::fabs(x) < 1e-6f ? 1 : std::sin(PI_F * x * 0.95f) / (PI_F * x * 0.95f)) * window;
      }
      for (float &tap : taps[phase]) tap /= sum;
    }
  }
  // -1 to 1 in; levels from 1 to 255 around the resting 128 out.
  void add(float value, uint8_t out[TIMES]) {
    std::copy(past + 1, past + TAPS, past);
    past[TAPS - 1] = std::clamp(value, -1.0f, 1.0f);
    rest = value ? 0 : std::min(rest + 1, TAPS);
    // True silence stays at rest instead of whispering.
    if (rest == TAPS) last = before = 0;
    for (int phase = 0; phase < TIMES; phase++) {
      float sum = 0;
      for (int i = 0; i < TAPS; i++) sum += taps[phase][i] * past[TAPS - 1 - i];
      float wanted = sum * 122 - 2 * last + before;
      float level = std::clamp(std::round(wanted), -127.0f, 127.0f);
      before = last, last = std::clamp(level - wanted, -1.0f, 1.0f);
      out[phase] = uint8_t(128 + int(level));
    }
  }

private:
  static constexpr int TAPS = 12;
  static constexpr float PI_F = 3.14159265f;
  float taps[TIMES][TAPS], past[TAPS] = {}, last = 0, before = 0;
  int rest = TAPS;
};

// Joins the pieces of a voice that arrives unevenly. After a gap it waits until some is in hand,
// and it fades at both edges, which would click otherwise.
class Joiner {
public:
  // Whether to take samples now, with this many waiting.
  bool ready(size_t waiting, size_t reserve) { return flowing = flowing || waiting >= reserve; }
  void gap() { flowing = false; }
  float next(bool some, float value) {
    level = std::clamp(level + (some ? 1 : -1) / 64.0f, 0.0f, 1.0f);
    if (some) held = value;
    return held * level;
  }

private:
  bool flowing = false;
  float level = 0, held = 0;
};

} // namespace robos
