// What the link needs from the board. main.cpp provides it on the CyberPi and test/host.cpp
// on a computer, so the tests run the same link and safety code as the robot.
#pragma once
#include <cstddef>
#include <cstdint>
#include <mutex>
#include <string>
#include <vector>

#include "imu.h"
#include "motion.h"

namespace robos {

struct Settings {
  std::string ssid, password, host, inviteId, invite;
  int port = 4110;
};

// Shared between the link, bus and board tasks. Hold the lock for a few instructions only.
struct Shared {
  std::mutex lock;
  Motion motion;
  float volts = 0;
  int64_t voltsAt = 0;
  float angle[2] = {0, 0}, rpm[2] = {0, 0};
  int64_t angleAt[2] = {0, 0};
  uint8_t buttons = 0; // a, b, up, down, left, right, middle from bit 0
  bool boardReady = false;
  int charge = -1; // 0 not charging, 1 charging, 2 full, 3 fault, -1 unknown
  int64_t chargeAt = 0;
  uint8_t line = 0; // black under the sensor, from the left: bits 3 to 0
  int64_t lineAt = 0;
  Imu imu;
  float peak = 0; // the strongest shake since the last note, in g
  int light = -1, loudness = -1; // percent, -1 while unknown
  // What the panel wants to see and hear. A rising count marks a change.
  int eyes = 100;
  uint32_t colour = 0x002800;
  std::string fill = "off";
  std::string screen = "status";
  std::vector<std::string> lines;
  uint32_t drawn = 0;
  std::string soundKind, sound;
  int volume = 0;
  uint32_t sounded = 0;
  // The microphone goes to the panel, or a voice from the panel to the speaker.
  bool listen = false, talk = false;
  int voiceVolume = 0;
  // Standby: sensors, microphone, screen and lights are off and the wheels take no command. It
  // outlasts a lost connection, so a robot in standby does not wake up when the server is away.
  bool rest = false;
  // While the robot asks to pair: the code that the panel must show too, and whether button B
  // has confirmed it.
  std::string code;
  bool agreed = false;
  // The session ended, whatever the reason: the wheels stop and the microphone closes.
  void lost() { motion.lost(), listen = talk = false; }
};

int64_t nowMs();
// Why the board last started, as esp_reset_reason() counts: 1 power, 3 restart, 4 crash, 5 to 7
// watchdog, 9 low voltage.
int bootReason();
void randomBytes(uint8_t *out, size_t size);
void sha256(const uint8_t *data, size_t size, uint8_t out[32]);
bool loadKey(std::string &robot, uint8_t key[32]);
void saveKey(const std::string &robot, const uint8_t key[32]);
// Forgets the invitation, which a pairing over the network has replaced.
void dropInvite();
// Called after a command so the bus task acts on it at once.
void wakeBus();
void say(const std::string &line);

} // namespace robos
