// The CyberPi's speaker (the ESP32's own DAC on GPIO 25) and its ES8218E microphone.
#pragma once
#include <Arduino.h>
#include <atomic>
#include <driver/i2s.h>
#include <freertos/stream_buffer.h>

#include "platform.h"
#include "sounds.h"
#include "speaker.h"
#include "voice.h"

namespace robos {

// The amplifier's switch sits on the LEDs' chip, so the board loop sets it.
static std::atomic<bool> amplifier{false};
// When the speaker last carried a voice. The microphone sends nothing just then, or the
// speaker would hear themselves a moment later.
static std::atomic<uint32_t> voiced{0};
static StreamBufferHandle_t voiceIn, voiceOut;

bool hear(uint8_t block[VOICE_BLOCK]) {
  if (xStreamBufferBytesAvailable(voiceOut) < size_t(VOICE_BLOCK)) return false;
  return xStreamBufferReceive(voiceOut, block, VOICE_BLOCK, 0) == size_t(VOICE_BLOCK);
}
void speak(const uint8_t *data, size_t size) { xStreamBufferSend(voiceIn, data, size, 0); }

// Both halves of a frame carry the same sample. With one channel the ESP32 swaps each pair of
// samples (Espressif, I2S, "Standard TX Mode"), which adds a shrill copy of every tone.
constexpr int SPEAKER_BLOCK = 256;
static uint32_t frames[SPEAKER_BLOCK * Fine::TIMES];
static Fine fine;
static bool openSpeaker() {
  i2s_config_t config{};
  config.mode = i2s_mode_t(I2S_MODE_MASTER | I2S_MODE_TX | I2S_MODE_DAC_BUILT_IN);
  config.sample_rate = AUDIO_RATE * Fine::TIMES, config.bits_per_sample = I2S_BITS_PER_SAMPLE_16BIT;
  config.channel_format = I2S_CHANNEL_FMT_RIGHT_LEFT, config.communication_format = I2S_COMM_FORMAT_STAND_MSB;
  config.dma_buf_count = 6, config.dma_buf_len = 512;
  if (i2s_driver_install(I2S_NUM_0, &config, 0, nullptr) != ESP_OK) return say("speaker failed"), false;
  i2s_set_dac_mode(I2S_DAC_CHANNEL_RIGHT_EN);
  return true;
}
static void playBlock(const float (&samples)[SPEAKER_BLOCK]) {
  uint8_t levels[Fine::TIMES];
  uint32_t *frame = frames;
  for (float sample : samples) {
    fine.add(sample, levels);
    // The converter takes the upper eight of sixteen bits.
    for (uint8_t level : levels) *frame++ = level * 0x01000100u;
  }
  size_t written;
  i2s_write(I2S_NUM_0, frames, sizeof frames, &written, portMAX_DELAY);
}
static void silence(int blocks) {
  static const float none[SPEAKER_BLOCK] = {};
  while (blocks--) playBlock(none);
}
static float speakerBlock[SPEAKER_BLOCK];
// The amplifier switches while the output rests in the middle, so it does not click.
static bool startSpeaker() {
  if (!openSpeaker()) return false;
  silence(4), amplifier = true, silence(4);
  return true;
}
static void endSpeaker() {
  silence(5), amplifier = false;
  vTaskDelay(pdMS_TO_TICKS(40));
  i2s_driver_uninstall(I2S_NUM_0);
}

static void playNotes(Shared &shared, const std::vector<Note> &notes, int volume, uint32_t number) {
  if (!startSpeaker()) return;
  Synth synth(notes);
  // Quadratic, because loudness is heard that way.
  float gain = volume * volume / 10000.0f * 0.9f, value;
  for (bool more = true; more;) {
    for (float &sample : speakerBlock) {
      more = more && synth.next(value);
      sample = more ? value * gain : 0;
    }
    playBlock(speakerBlock);
    std::lock_guard<std::mutex> hold(shared.lock);
    if (shared.sounded != number) break; // a newer sound replaces this one
  }
  endSpeaker();
}

// Plays the voice until it pauses for half a second. Blocks arrive unevenly, so it starts with
// 60 ms in hand, also after a gap, and skips ahead when more than 300 ms have piled up.
static void playVoice(Shared &shared) {
  if (!startSpeaker()) return;
  uint8_t codes[SPEAKER_BLOCK];
  Joiner joiner;
  for (int quiet = 0; quiet < AUDIO_RATE / SPEAKER_BLOCK / 2;) {
    int volume;
    {
      std::lock_guard<std::mutex> hold(shared.lock);
      if (!shared.talk) break;
      volume = shared.voiceVolume;
    }
    while (xStreamBufferBytesAvailable(voiceIn) > AUDIO_RATE * 3 / 10) xStreamBufferReceive(voiceIn, codes, sizeof codes, 0);
    size_t got = 0;
    if (joiner.ready(xStreamBufferBytesAvailable(voiceIn), VOICE_BLOCK * 3)) got = xStreamBufferReceive(voiceIn, codes, sizeof codes, 0);
    if (got < sizeof codes) joiner.gap();
    float gain = volume / 100.0f / 32768;
    for (size_t i = 0; i < SPEAKER_BLOCK; i++) speakerBlock[i] = joiner.next(i < got, i < got ? fromMulaw(codes[i]) * gain : 0);
    playBlock(speakerBlock);
    quiet = got ? 0 : quiet + 1;
    if (got) voiced = millis();
  }
  endSpeaker();
}

static void runSpeaker(void *arg) {
  Shared &shared = *static_cast<Shared *>(arg);
  uint32_t done = 0;
  while (true) {
    std::string kind, name;
    int volume = 0;
    bool talk;
    {
      std::lock_guard<std::mutex> hold(shared.lock);
      if (shared.sounded != done) done = shared.sounded, kind = shared.soundKind, name = shared.sound, volume = shared.volume;
      talk = shared.talk;
    }
    auto notes = volume ? notesOf(kind, name) : std::vector<Note>();
    if (!notes.empty()) playNotes(shared, notes, volume, done);
    else if (talk && xStreamBufferBytesAvailable(voiceIn) >= size_t(VOICE_BLOCK * 3)) playVoice(shared);
    else vTaskDelay(pdMS_TO_TICKS(10));
    // What is left of a voice that ended must not start the next one.
    for (uint8_t rest[64]; !talk && xStreamBufferReceive(voiceIn, rest, sizeof rest, 0);) {}
  }
}

// Loudness from 0 to 100: the strongest sample of the last quarter second, where 100 is the
// converter's limit and 0 is 60 dB below it. It is not a calibrated sound level.
static void runMicrophone(void *arg) {
  Shared &shared = *static_cast<Shared *>(arg);
  i2s_config_t config{};
  config.mode = i2s_mode_t(I2S_MODE_MASTER | I2S_MODE_RX);
  config.sample_rate = AUDIO_RATE, config.bits_per_sample = I2S_BITS_PER_SAMPLE_16BIT;
  // Both channels, because one alone arrives with each pair of samples swapped. See the speaker.
  config.channel_format = I2S_CHANNEL_FMT_RIGHT_LEFT, config.communication_format = I2S_COMM_FORMAT_STAND_I2S;
  config.dma_buf_count = 4, config.dma_buf_len = 256;
  config.mclk_multiple = I2S_MCLK_MULTIPLE_256;
  i2s_pin_config_t pins{};
  pins.mck_io_num = 0, pins.bck_io_num = 13, pins.ws_io_num = 14, pins.data_out_num = -1, pins.data_in_num = 35;
  if (i2s_driver_install(I2S_NUM_1, &config, 0, nullptr) != ESP_OK || i2s_set_pin(I2S_NUM_1, &pins) != ESP_OK) {
    say("microphone failed");
    vTaskDelete(nullptr);
  }
  static int16_t block[400][2];
  // The converter speaks on one of the two; the other stays silent.
  int side = 0;
  float power[2] = {0, 0}, means[2] = {0, 0};
  float mean = 0, peak = 0;
  uint8_t codes[VOICE_BLOCK];
  int coded = 0;
  int64_t started = nowMs();
  bool stopped = false;
  while (true) {
    size_t got = 0;
    bool listen, rest;
    {
      std::lock_guard<std::mutex> hold(shared.lock);
      listen = shared.listen, rest = shared.rest;
      if (rest) shared.loudness = -1;
    }
    if (rest != stopped) (stopped = rest) ? i2s_stop(I2S_NUM_1) : i2s_start(I2S_NUM_1);
    if (rest) {
      vTaskDelay(pdMS_TO_TICKS(200));
      continue;
    }
    i2s_read(I2S_NUM_1, block, sizeof block, &got, portMAX_DELAY);
    listen = listen && (!voiced || millis() - voiced > 300);
    size_t count = got / sizeof block[0];
    for (size_t i = 0; i < count; i++)
      for (int s : {0, 1}) {
        means[s] += (block[i][s] - means[s]) * 0.001f;
        power[s] += (std::fabs(block[i][s] - means[s]) - power[s]) * 0.0005f;
      }
    if (power[!side] > power[side] * 2 + 1) side = !side, mean = means[side];
    for (size_t i = 0; i < count; i++) {
      int16_t sample = block[i][side];
      mean += (sample - mean) * 0.001f;
      peak = std::max(peak, std::fabs(sample - mean));
      if (!listen) continue;
      // Four times louder: a voice a metre away uses a small part of the converter's range.
      codes[coded++] = toMulaw(std::clamp(int((sample - mean) * 4), -32767, 32767));
      if (coded < VOICE_BLOCK) continue;
      coded = 0;
      if (xStreamBufferSpacesAvailable(voiceOut) >= size_t(VOICE_BLOCK)) xStreamBufferSend(voiceOut, codes, VOICE_BLOCK, 0);
    }
    if (!listen) coded = 0;
    if (nowMs() - started < 250) continue;
    started = nowMs();
    int level = peak < 1 ? 0 : std::clamp(int(lroundf((20 * log10f(peak / 32768) + 60) / 0.6f)), 0, 100);
    std::lock_guard<std::mutex> hold(shared.lock);
    // A silent converter means the microphone is not running, not a quiet room.
    shared.loudness = peak < 1 ? -1 : level;
    peak = 0;
  }
}

} // namespace robos
