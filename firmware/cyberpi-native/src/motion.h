// The robot's own safety rules. Everything that turns a wheel passes through decide(), which
// the bus task calls every few milliseconds whatever the network does.
#pragma once
#include <algorithm>
#include <cstdint>
#include <cstdlib>

namespace robos {

constexpr int MAX_POWER = 60;
constexpr int WATCHDOG_MS = 300;
constexpr float STOP_CM = 12;
// A range reading older than this counts as missing.
constexpr int RANGE_FRESH_MS = 500;
// A knock is an acceleration this far from its recent average, in g. Not yet tuned on the robot.
constexpr float BUMP_G = 0.9f;
constexpr int BUMP_AFTER_MS = 300, BUMP_GAP_MS = 400;

class Motion {
public:
  int left = 0, right = 0; // the power the wheels are told, in percent
  const char *state = "ok";
  bool latched = false;    // button A pressed; B releases
  int hitPower = -1;       // power of an obstacle stop not yet reported, or -1
  int bumpPower = -1, bumpShake = 0; // the same for a knock while driving, with its strength

  void drive(int l, int r, int ttl, int64_t now) {
    l = std::clamp(l, -MAX_POWER, MAX_POWER), r = std::clamp(r, -MAX_POWER, MAX_POWER);
    if (latched || (!l && !r)) return halt("ok");
    if (l + r > 0 && near(now)) return halt("obstacle");
    if (ttl <= 0) return halt("watchdog");
    left = l, right = r, state = "ok";
    deadline = now + std::min(ttl, WATCHDOG_MS);
  }
  void stop() { halt("ok"); }
  // The session ended: stop, whatever the reason.
  void lost() { halt("ok"); }
  void latch(bool on) {
    latched = on;
    if (on) halt("ok");
  }
  // Centimetres; 300 means nothing in range.
  void range(float cm, int64_t now) { distance = cm, ranged = now; }
  bool fresh(int64_t now) const { return ranged && now - ranged < RANGE_FRESH_MS; }
  float cm() const { return distance; }
  bool moving() const { return left || right; }
  // A knock counts while the wheels turn and for a moment after. It does not stop the robot.
  void shaken(float g, int64_t now) {
    if (g < BUMP_G || !moved || now - moved > BUMP_AFTER_MS || (bumped && now - bumped < BUMP_GAP_MS)) return;
    bumped = now, bumpPower = power, bumpShake = std::min(100, int(g * 50));
  }
  void decide(int64_t now) {
    if (!moving()) return;
    moved = now, power = std::max(abs(left), abs(right));
    if (now >= deadline) halt("watchdog");
    else if (left + right > 0 && near(now)) halt("obstacle");
  }

private:
  int64_t deadline = 0, ranged = 0, moved = 0, bumped = 0;
  int power = 0;
  float distance = 300;
  bool near(int64_t now) const { return fresh(now) && distance <= STOP_CM; }
  void halt(const char *why) {
    if (*why == 'o' && why[1] == 'b' && left + right > 0) hitPower = std::max(abs(left), abs(right));
    left = right = 0, state = why;
  }
};

} // namespace robos
