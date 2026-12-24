// The CyberPi's speaker (the ESP32's own DAC on GPIO 25) and its ES8218E microphone.
#pragma once
#include <Arduino.h>
#include <atomic>
#include <driver/i2s.h>
#include <freertos/stream_buffer.h>

#include "platform.h"
#include "sounds.h"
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

static uint16_t speakerBlock[256];
static bool openSpeaker() {
  i2s_config_t config{};
  config.mode = i2s_mode_t(I2S_MODE_MASTER | I2S_MODE_TX | I2S_MODE_DAC_BUILT_IN);
  config.sample_rate = AUDIO_RATE, config.bits_per_sample = I2S_BITS_PER_SAMPLE_16BIT;
  config.channel_format = I2S_CHANNEL_FMT_ONLY_RIGHT, config.communication_format = I2S_COMM_FORMAT_STAND_MSB;
  config.dma_buf_count = 4, config.dma_buf_len = 256;
  if (i2s_driver_install(I2S_NUM_0, &config, 0, nullptr) != ESP_OK) return say("speaker failed"), false;
  i2s_set_dac_mode(I2S_DAC_CHANNEL_RIGHT_EN);
  return true;
}
static void playBlock() {
  size_t written;
  i2s_write(I2S_NUM_0, speakerBlock, sizeof speakerBlock, &written, portMAX_DELAY);
}
static void silence(int blocks) {
  for (uint16_t &sample : speakerBlock) sample = 0x8000;
  while (blocks--) playBlock();
}
// The DAC takes the upper eight bits, around the middle.
static uint16_t dac(float value) { return uint16_t(32768 + std::clamp(value, -1.0f, 1.0f) * 32000) & 0xff00; }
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
    for (uint16_t &sample : speakerBlock) {
      more = more && synth.next(value);
      sample = more ? dac(value * gain) : 0x8000;
    }
    playBlock();
    std::lock_guard<std::mutex> hold(shared.lock);
    if (shared.sounded != number) break; // a newer sound replaces this one
  }
  endSpeaker();
}

// Plays the voice until it pauses for half a second. Blocks arrive unevenly, so it starts with
// 60 ms in hand, and skips ahead when more than 300 ms have piled up.
static void playVoice(Shared &shared) {
  if (!startSpeaker()) return;
  uint8_t codes[256];
  for (int quiet = 0; quiet < AUDIO_RATE / 256 / 2;) {
    int volume;
    {
      std::lock_guard<std::mutex> hold(shared.lock);
      if (!shared.talk) break;
      volume = shared.voiceVolume;
    }
    while (xStreamBufferBytesAvailable(voiceIn) > AUDIO_RATE * 3 / 10) xStreamBufferReceive(voiceIn, codes, sizeof codes, 0);
    size_t got = xStreamBufferReceive(voiceIn, codes, sizeof codes, 0);
    float gain = volume / 100.0f / 32768;
    for (size_t i = 0; i < 256; i++) speakerBlock[i] = i < got ? dac(fromMulaw(codes[i]) * gain) : 0x8000;
    playBlock();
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
  config.channel_format = I2S_CHANNEL_FMT_ONLY_RIGHT, config.communication_format = I2S_COMM_FORMAT_STAND_I2S;
  config.dma_buf_count = 4, config.dma_buf_len = 256;
  config.mclk_multiple = I2S_MCLK_MULTIPLE_256;
  i2s_pin_config_t pins{};
  pins.mck_io_num = 0, pins.bck_io_num = 13, pins.ws_io_num = 14, pins.data_out_num = -1, pins.data_in_num = 35;
  if (i2s_driver_install(I2S_NUM_1, &config, 0, nullptr) != ESP_OK || i2s_set_pin(I2S_NUM_1, &pins) != ESP_OK) {
    say("microphone failed");
    vTaskDelete(nullptr);
  }
  static int16_t block[400];
  float mean = 0, peak = 0;
  uint8_t codes[VOICE_BLOCK];
  int coded = 0;
  int64_t started = nowMs();
  while (true) {
    size_t got = 0;
    i2s_read(I2S_NUM_1, block, sizeof block, &got, portMAX_DELAY);
    bool listen;
    {
      std::lock_guard<std::mutex> hold(shared.lock);
      listen = shared.listen;
    }
    listen = listen && (!voiced || millis() - voiced > 300);
    for (size_t i = 0; i < got / 2; i++) {
      mean += (block[i] - mean) * 0.001f;
      peak = std::max(peak, std::fabs(block[i] - mean));
      if (!listen) continue;
      // Four times louder: a voice a metre away uses a small part of the converter's range.
      codes[coded++] = toMulaw(std::clamp(int((block[i] - mean) * 4), -32767, 32767));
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
