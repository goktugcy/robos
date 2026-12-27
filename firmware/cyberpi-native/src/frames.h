// Frames on the mBuild bus between the CyberPi and the mBot2 Shield, and their parser.
// Layout and command numbers follow OpenMBot (MIT, https://github.com/bjoernellens1/OpenMBot,
// firmware/core/drivers/mbuild_frames.c), whose envelope follows Makeblock's neuron-engine (MIT).
// F0 block type(2) command data... checksum F7, where every byte in between has seven bits.
#pragma once
#include <cmath>
#include <cstdint>
#include <cstring>

namespace robos {

constexpr uint16_t SHIELD = 0x6707;
constexpr uint16_t ULTRASONIC = 0x630f;
constexpr uint16_t LINE = 0x6320; // the quad RGB sensor under the robot

struct Frame {
  uint8_t data[40];
  size_t size = 0;
  Frame(uint8_t block, uint16_t type, uint8_t command) {
    add(0xf0), add(block), add(type >> 8), add(type & 0x7f), add(command);
  }
  Frame &add(uint8_t byte) {
    data[size++] = byte;
    return *this;
  }
  Frame &groups(uint32_t value, int count) {
    for (int i = 0; i < count; i++) add((value >> (7 * i)) & 0x7f);
    return *this;
  }
  Frame &real(float value) {
    uint32_t bits;
    memcpy(&bits, &value, 4);
    return groups(bits, 5);
  }
  Frame &end() {
    unsigned sum = 0;
    for (size_t i = 1; i < size; i++) sum += data[i];
    return add(sum & 0x7f).add(0xf7);
  }
};

// Both wheels in rpm, forward positive. The shield regulates the speed, mirrors the right
// wheel and stops by itself once the duration has passed without a new frame.
inline Frame wheelsFrame(float left, float right, uint32_t ms) {
  return Frame(1, SHIELD, 0x05).real(left).real(right).groups(ms, 5).groups(0, 2).groups(0, 2).end();
}
inline Frame stopFrame() { return Frame(1, SHIELD, 0x09).groups(0, 2).end(); }
inline Frame voltageFrame() { return Frame(1, SHIELD, 0x71).end(); }
inline Frame angleFrame(uint8_t port) { return Frame(1, SHIELD, 0x1a).add(port).end(); }
inline Frame rangeFrame(uint8_t block) { return Frame(block, ULTRASONIC, 0x01).end(); }
// The ultrasonic sensor then sends its reading every period without being asked. Mode 0 ends
// that, as with the line sensor.
inline Frame rangeEveryFrame(uint8_t block, uint32_t ms) {
  return Frame(block, ULTRASONIC, 0x7f).add(ms ? 2 : 0).groups(ms, 5).end();
}
// Command numbers below come from the table in CyberOS 44.01.011.
inline Frame chargeFrame() { return Frame(1, SHIELD, 0x77).end(); }
inline Frame lineFrame(uint8_t block) { return Frame(block, LINE, 0x04).end(); }
// Every period while on; mode 0 ends the reports.
inline Frame lineEveryFrame(uint8_t block, uint32_t ms) {
  return Frame(block, LINE, 0x7e).add(ms ? 2 : 0).groups(ms, 5).end();
}
// CyberOS's colour numbers: 2 red, 5 green, 7 blue, 9 black (off).
inline Frame fillFrame(uint8_t block, uint8_t colour) { return Frame(block, LINE, 0x11).add(colour).end(); }
// All eight LEDs, 0 to 100. The sensor ignores higher values.
inline Frame eyesFrame(uint8_t block, uint8_t level) {
  Frame f(block, ULTRASONIC, 0x02);
  for (int i = 0; i < 8; i++) f.groups(level, 2);
  return f.end();
}

inline bool realOf(const uint8_t *groups, float &out) {
  if (groups[4] > 0x0f) return false;
  uint32_t bits = 0;
  for (int i = 0; i < 5; i++) bits |= uint32_t(groups[i]) << (7 * i);
  memcpy(&out, &bits, 4);
  return std::isfinite(out);
}

// Asked for port 2, the shield on the robot answers with port 0. 0 is the left wheel, 1 the right.
inline int wheelOf(uint8_t port) { return port == 1 ? 0 : 1; }
// A wheel angle in degrees. The shield is described with whole numbers in CyberOS's table and
// was measured sending floats, so both are taken: whole degrees never look like a usual float.
// A negative whole number may fill the last group, whose upper bits then only repeat the sign.
inline bool angleOf(const uint8_t *groups, float &out) {
  if (groups[4] > 0x0f && groups[4] < 0x78) return false;
  float value;
  if (realOf(groups, value) && (value == 0 || (std::fabs(value) > 1e-4f && std::fabs(value) < 1e9f))) return out = value, true;
  uint32_t bits = 0;
  for (int i = 0; i < 5; i++) bits |= uint32_t(groups[i]) << (7 * i);
  return out = float(int32_t(bits)), true;
}

// Takes the bus byte by byte. After feed() returns true, body holds one checked frame:
// block, type(2), command, data..., checksum.
struct Parser {
  uint8_t body[48];
  size_t size = 0;
  bool inside = false;
  uint32_t bad = 0;
  bool feed(uint8_t byte) {
    if (byte == 0xf0) {
      inside = true, size = 0;
      return false;
    }
    if (!inside) return false;
    if (byte == 0xf7) {
      inside = false;
      unsigned sum = 0;
      for (size_t i = 0; i + 1 < size; i++) sum += body[i];
      if (size >= 3 && body[size - 1] == (sum & 0x7f)) return true;
      bad++;
      return false;
    }
    if (byte > 0x7f || size == sizeof body) {
      inside = false, bad++;
      return false;
    }
    body[size++] = byte;
    return false;
  }
  bool is(uint16_t type, uint8_t command, size_t data) const {
    return size >= 5 + data && body[1] == type >> 8 && body[2] == (type & 0x7f) && body[3] == command;
  }
};

} // namespace robos
