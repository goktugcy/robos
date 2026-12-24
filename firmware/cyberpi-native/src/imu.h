// Turns raw gyroscope and accelerometer samples into the panel's values and finds knocks.
// Chip axes on the assembled mBot2: X forward, Y left, Z up, so a level robot reads +1 g on Z.
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>

namespace robos {

constexpr float GRAVITY = 9.80665f;

struct Imu {
  float acc[3] = {0, 0, 0};  // m/s2
  float gyro[3] = {0, 0, 0}; // degrees per second, without the resting offset
  float pitch = 0, roll = 0; // degrees: nose up and right side down are positive
  float yaw = 0;             // degrees since the start, turning right is positive; it drifts
  float shake = 0;           // how far the acceleration left its recent average, in g
  int64_t at = 0;

  // Raw counts at a full scale of 4 g and 500 degrees per second.
  void add(const int16_t a[3], const int16_t g[3], bool still, int64_t now) {
    float dt = at ? std::min(0.1f, (now - at) / 1000.0f) : 0, away = 0, turning = 0;
    for (int i = 0; i < 3; i++) {
      float value = a[i] / 8192.0f, rate = g[i] / 65.5f;
      if (!at) mean[i] = value;
      away += (value - mean[i]) * (value - mean[i]);
      mean[i] += (value - mean[i]) * 0.1f;
      acc[i] = value * GRAVITY;
      turning = std::max(turning, std::fabs(rate - (settled ? offset[i] : 0)));
      raw[i] = rate;
    }
    shake = std::sqrt(away);
    // The offset is learned only while the wheels stand still and nothing turns the robot.
    if (still && shake < 0.05f && turning < (settled ? 2.0f : 8.0f)) {
      float share = settled ? 0.01f : 1.0f / ++samples;
      for (int i = 0; i < 3; i++) offset[i] += (raw[i] - offset[i]) * share;
      settled = settled || samples >= 50;
    }
    for (int i = 0; i < 3; i++) gyro[i] = std::clamp(raw[i] - offset[i], -500.0f, 500.0f);
    pitch = std::atan2(mean[0], std::hypot(mean[1], mean[2])) * 57.29578f;
    roll = std::atan2(mean[1], mean[2]) * 57.29578f;
    if (settled && std::fabs(gyro[2]) > 0.3f) yaw = std::remainder(yaw - gyro[2] * dt, 360.0f);
    at = now;
  }

private:
  float mean[3] = {0, 0, 0}, offset[3] = {0, 0, 0}, raw[3] = {0, 0, 0};
  int samples = 0;
  bool settled = false;
};

} // namespace robos
