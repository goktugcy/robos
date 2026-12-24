// The panel's sound names as short synthesised effects. Makeblock's own recordings are not
// used, so they only resemble them. Waves: s sine, q square, n noise.
#pragma once
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

namespace robos {

constexpr int AUDIO_RATE = 16000;

struct Note {
  char wave;
  float from, to; // Hz; 0 is a rest
  int ms;
};

// Each note is wave, start frequency, end frequency and milliseconds.
inline const char *scoreOf(const std::string &name) {
  static const char *const scores[][2] = {
      {"hello", "s523,784,140 s784,784,180"},
      {"hi", "s659,988,160"},
      {"bye", "s784,523,160 s523,392,220"},
      {"yeah", "s523,523,90 s659,659,90 s784,1047,220"},
      {"wow", "s392,1047,260 s1047,523,260"},
      {"laugh", "s880,660,90 s880,660,90 s880,660,90 s990,740,140"},
      {"hum", "s262,294,300 s294,262,300"},
      {"sad", "s440,392,260 s349,262,420"},
      {"sigh", "s587,220,600"},
      {"annoyed", "q220,196,140 q196,165,240"},
      {"angry", "q147,110,160 q147,98,300"},
      {"surprised", "s440,1319,220"},
      {"yummy", "s523,659,120 s523,659,120 s659,880,200"},
      {"curious", "s440,440,120 s440,740,260"},
      {"embarrassed", "s659,587,140 s587,494,140 s494,440,240"},
      {"ready", "s784,784,90 s0,0,50 s1175,1175,180"},
      {"sprint", "q330,1320,320"},
      {"sleepy", "s330,220,500 s0,0,120 s294,196,600"},
      {"meow", "s700,1100,140 s1100,520,320"},
      {"start", "s392,392,100 s523,523,100 s784,784,220"},
      {"switch", "q1200,1200,25 s0,0,30 q800,800,25"},
      {"beeps", "s1000,1000,90 s0,0,70 s1000,1000,90 s0,0,70 s1000,1000,90"},
      {"buzzing", "q120,120,500"},
      {"explosion", "n900,60,800"},
      {"jump", "q260,1040,180"},
      {"laser", "q2400,200,260"},
      {"level-up", "q523,523,80 q659,659,80 q784,784,80 q1047,1047,200"},
      {"low-energy", "s523,494,200 s392,370,200 s262,196,400"},
      {"prompt-tone", "s1319,1319,160"},
      {"right", "s988,988,90 s1319,1319,240"},
      {"wrong", "q196,196,160 s0,0,40 q147,147,320"},
      {"ring", "s1568,1568,60 s1319,1319,60 s1568,1568,60 s1319,1319,60 s1568,1568,60 s1319,1319,60"},
      {"score", "q988,988,80 q1319,1319,260"},
      {"wake", "s262,523,200 s523,1047,240"},
      {"warning", "q880,660,240 q880,660,240"},
      {"metal-clash", "q3100,2700,40 n5000,1200,220"},
      {"shot", "n4000,150,220"},
      {"glass-clink", "s2637,2637,60 s3520,3500,240"},
      {"inflator", "n500,2600,500"},
      {"clockwork", "q1800,1800,12 s0,0,180 q1400,1400,12 s0,0,180 q1800,1800,12 s0,0,180 q1400,1400,12"},
      {"click", "q1600,1600,15"},
      {"current", "q100,140,120 n3000,3000,60 q100,160,200"},
      {"wood-hit", "s420,210,70"},
      {"iron", "s1870,1850,260"},
      {"drop", "s1400,500,130"},
      {"bubble", "s300,900,70 s0,0,40 s400,1200,70"},
      {"wave", "n300,1500,500 n1500,250,700"},
      {"magic", "s1047,1319,80 s1319,1568,80 s1568,2093,80 s2093,2637,260"},
      {"spitfire", "n1500,500,160 n1800,400,160 n2000,300,300"},
      {"heartbeat", "s70,55,110 s0,0,110 s62,50,130 s0,0,450 s70,55,110 s0,0,110 s62,50,130"},
      {"load", "s440,440,70 s0,0,60 s554,554,70 s0,0,60 s659,659,70"},
  };
  for (auto &score : scores)
    if (name == score[0]) return score[1];
  return nullptr;
}

// The notes of a sound, or of a tone of that many Hz. Empty for a name nobody knows.
inline std::vector<Note> notesOf(const std::string &kind, const std::string &value) {
  std::vector<Note> notes;
  if (kind == "tone") {
    float hz = strtof(value.c_str(), nullptr);
    if (hz >= 20 && hz <= 5000) notes.push_back({'s', hz, hz, 200});
    return notes;
  }
  const char *at = scoreOf(value);
  while (at && *at) {
    char *end;
    Note note{*at, 0, 0, 0};
    note.from = strtof(at + 1, &end), note.to = strtof(end + 1, &end), note.ms = strtol(end + 1, &end, 10);
    notes.push_back(note);
    at = *end == ' ' ? end + 1 : end;
  }
  return notes;
}

// Renders notes sample by sample, from -1 to 1.
class Synth {
public:
  explicit Synth(std::vector<Note> list) : notes(std::move(list)) {}
  bool next(float &out) {
    while (index < notes.size() && at >= length()) index++, at = 0;
    if (index >= notes.size()) return false;
    const Note &n = notes[index];
    int total = length(), edge = std::max(1, std::min(total / 4, AUDIO_RATE / 200));
    float hz = n.from + (n.to - n.from) * at / total;
    phase += hz / AUDIO_RATE;
    if (phase >= 1) phase -= std::floor(phase), random = random * 1103515245u + 12345u, held = int(random >> 16 & 255) / 127.5f - 1;
    out = hz <= 0 ? 0 : n.wave == 'n' ? held : n.wave == 'q' ? (phase < 0.5f ? 0.6f : -0.6f) : std::sin(phase * 6.2831853f);
    // Short ramps keep the start and the end of a note from clicking.
    out *= std::min(1.0f, std::min(at + 1, total - at) / float(edge));
    at++;
    return true;
  }

private:
  std::vector<Note> notes;
  size_t index = 0;
  int at = 0;
  float phase = 0, held = 0;
  uint32_t random = 1;
  int length() const { return notes[index].ms * (AUDIO_RATE / 1000); }
};

} // namespace robos
