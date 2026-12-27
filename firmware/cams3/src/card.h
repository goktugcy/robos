// Recording to the camera's own microSD card, with or without the server. Used by the camera
// and, in an ordinary directory, by test/host.cpp.
//
// Files are Motion JPEG in AVI, five minutes each. The header is brought up to date every few
// seconds, so a file that ends with the power still plays up to that moment.
#pragma once
#include <algorithm>
#include <dirent.h>
#include <fcntl.h>
#include <mutex>
#include <string>
#include <sys/stat.h>
#include <unistd.h>
#include <vector>

#include "link.h"

namespace robos {

struct CardPlan {
  bool on = false;
  bool loop = true; // on a full card: delete the oldest recording, or stop
  int fps = 5;
  bool operator==(const CardPlan &o) const { return on == o.on && loop == o.loop && fps == o.fps; }
};
enum class CardMount { none, unreadable, ready };

// The board's part.
CardMount cardMount(bool format); // formats only a card without a readable file system
void cardUnmount();
bool cardAlive();
bool cardSpace(uint64_t &total, uint64_t &free);
std::string cardRoot();
// Copies the newest JPEG.
bool snap(const uint8_t *&data, size_t &size);

// Width and height from a JPEG's frame header.
inline bool pictureSize(const uint8_t *d, size_t size, int &width, int &height) {
  if (size < 128 || d[0] != 0xff || d[1] != 0xd8) return false;
  for (size_t at = 2; at + 9 < size;) {
    if (d[at] != 0xff) return false;
    uint8_t marker = d[at + 1];
    if (marker == 0xff) {
      at++;
      continue;
    }
    if (marker >= 0xc0 && marker <= 0xc2) {
      height = d[at + 5] << 8 | d[at + 6], width = d[at + 7] << 8 | d[at + 8];
      return width && height;
    }
    if (marker == 0xda) return false;
    at += 2 + (d[at + 2] << 8 | d[at + 3]);
  }
  return false;
}

class Avi {
public:
  int width = 0, height = 0;
  bool open(const std::string &path, int w, int h, int64_t now) {
    width = w, height = h, start = last = now, body = 4, index.clear();
    fd = ::open(path.c_str(), O_WRONLY | O_CREAT | O_TRUNC, 0644);
    return fd >= 0 && header();
  }
  bool isOpen() const { return fd >= 0; }
  int64_t age(int64_t now) const { return now - start; }
  bool add(const uint8_t *data, size_t size, int64_t now) {
    Bytes head;
    text(head, "00dc"), number(head, size);
    const uint8_t zero = 0;
    if (!put(head.data(), head.size()) || !put(data, size) || (size % 2 && !put(&zero, 1))) return false;
    index.push_back({uint32_t(body), uint32_t(size)});
    body += 8 + size + size % 2, last = now;
    return true;
  }
  bool sync() { return header() && ::lseek(fd, 0, SEEK_END) >= 0 && ::fsync(fd) == 0; }
  bool close() {
    if (fd < 0) return true;
    Bytes list;
    list.reserve(8 + 16 * index.size());
    text(list, "idx1"), number(list, 16 * index.size());
    for (auto &entry : index) text(list, "00dc"), number(list, 16), number(list, entry.at), number(list, entry.size);
    bool good = put(list.data(), list.size());
    tail = good ? list.size() : 0;
    good = header() && good;
    tail = 0;
    good = ::close(fd) == 0 && good;
    fd = -1;
    return good;
  }

private:
  struct Entry {
    uint32_t at, size;
  };
  int fd = -1;
  int64_t start = 0, last = 0;
  size_t body = 4, tail = 0; // the movi list and what follows it
  std::vector<Entry> index;

  static void text(Bytes &out, const char *four) { out.insert(out.end(), four, four + 4); }
  static void number(Bytes &out, uint32_t value) {
    for (int i = 0; i < 4; i++) out.push_back(value >> (8 * i));
  }
  static void words(Bytes &out, std::initializer_list<uint32_t> values) {
    for (uint32_t value : values) number(out, value);
  }
  bool put(const uint8_t *data, size_t size) {
    while (size) {
      auto done = ::write(fd, data, size);
      if (done <= 0) return false;
      data += done, size -= done;
    }
    return true;
  }
  // The pace is what was really reached, so the recording plays at the right speed.
  bool header() {
    uint32_t frames = index.size();
    uint32_t each = frames > 1 ? std::max<int64_t>(1, (last - start) * 1000 / (frames - 1)) : 200000;
    Bytes h;
    text(h, "RIFF"), number(h, 224 - 8 + body - 4 + tail), text(h, "AVI ");
    text(h, "LIST"), number(h, 192), text(h, "hdrl");
    text(h, "avih"), number(h, 56);
    words(h, {each, 0u, 0u, tail ? 0x10u : 0u, frames, 0u, 1u, 0u, uint32_t(width), uint32_t(height), 0u, 0u, 0u, 0u});
    text(h, "LIST"), number(h, 116), text(h, "strl");
    text(h, "strh"), number(h, 56), text(h, "vids"), text(h, "MJPG");
    words(h, {0u, 0u, 0u, each, 1000000u, 0u, frames, 0u, 0xffffffffu, 0u, 0u, uint32_t(height) << 16 | uint32_t(width)});
    text(h, "strf"), number(h, 40), number(h, 40), number(h, width), number(h, height), number(h, 24 << 16 | 1);
    text(h, "MJPG"), number(h, width * height * 3);
    for (int i = 0; i < 4; i++) number(h, 0);
    text(h, "LIST"), number(h, body), text(h, "movi");
    return ::lseek(fd, 0, SEEK_SET) == 0 && put(h.data(), h.size());
  }
};

class Recorder {
public:
  int64_t segmentMs = 5 * 60 * 1000;

  void plan(const CardPlan &next) {
    std::lock_guard<std::mutex> lock(mutex);
    wanted = next;
  }
  void format() {
    std::lock_guard<std::mutex> lock(mutex);
    formatting = true;
  }
  // Closes the file and lets go of the card, for standby. True once that is done. From then on until
  // begin() it takes no picture, so the sensor may go off.
  bool end() {
    std::lock_guard<std::mutex> lock(mutex);
    ending = true;
    return ended;
  }
  void begin() {
    std::lock_guard<std::mutex> lock(mutex);
    ending = ended = false;
  }
  // For the server, with sizes in MB.
  std::string note() {
    std::lock_guard<std::mutex> lock(mutex);
    return robos::format("card=%s total=%u free=%u files=%u", state, unsigned(total >> 20), unsigned(left >> 20), unsigned(count));
  }
  // One turn of the work. Gives the time in ms until the next one.
  int step() {
    CardPlan plan;
    bool wipe, last;
    {
      std::lock_guard<std::mutex> lock(mutex);
      plan = wanted, wipe = formatting, formatting = false, last = ending;
    }
    if (last) {
      if (file.isOpen()) file.close();
      if (mounted) cardUnmount();
      mounted = false;
      std::lock_guard<std::mutex> lock(mutex);
      // Not if begin() came in between.
      ended = ending;
      return 100;
    }
    int64_t now = nowMs();
    if (!mounted) {
      if (now < retry && !wipe) return 100;
      retry = now + 5000;
      CardMount found = cardMount(wipe && !strcmp(state, "unreadable"));
      if (found != CardMount::ready) {
        set(found == CardMount::none ? "none" : "unreadable");
        return 100;
      }
      mounted = true, checked = now, next = 0;
      scan(), measure();
      set("ready");
    }
    if (!plan.on || !strcmp(state, "full")) {
      if (file.isOpen() && !file.close()) return fail();
      if (!plan.on) set("ready");
      if (now - checked < 5000 && plan == before) return 100;
      checked = now, before = plan;
      if (!cardAlive()) return fail();
      if (plan.on && room(plan.loop)) set("ready");
      else measure();
      return 100;
    }
    before = plan;
    if (now < next) return int(std::min<int64_t>(next - now, 100));
    next = std::max(next + 1000 / plan.fps, now);
    const uint8_t *data;
    size_t size;
    int width, height;
    if (!snap(data, size) || !pictureSize(data, size, width, height)) return 5;
    if (file.isOpen() && (file.age(now) >= segmentMs || width != file.width || height != file.height) && !file.close()) return fail();
    if (!file.isOpen()) {
      if (!room(plan.loop)) return set("full"), 100;
      numbers.push_back(++latest);
      synced = now;
      if (!file.open(path(numbers.back()), width, height, now)) return fail();
      set("recording");
    }
    if (!file.add(data, size, now)) return fail();
    if (now - synced >= 5000) {
      synced = now;
      if (!file.sync()) return fail();
      if (!room(plan.loop)) {
        if (!file.close()) return fail();
        set("full");
      }
    }
    return 1;
  }

private:
  // Always left free: more than is written between two looks at the space.
  static constexpr uint64_t RESERVE = 64ull << 20;
  std::mutex mutex;
  CardPlan wanted, before;
  bool formatting = false, mounted = false, ending = false, ended = false;
  const char *state = "none";
  uint64_t total = 0, left = 0;
  size_t count = 0;
  int64_t retry = 0, checked = 0, next = 0, synced = 0;
  std::vector<uint32_t> numbers; // of the recordings, oldest first
  uint32_t latest = 0; // stays when that recording is deleted, so no number comes twice
  Avi file;

  void set(const char *name) {
    std::lock_guard<std::mutex> lock(mutex);
    if (strcmp(state, name)) say(std::string("card ") + name);
    state = name;
    if (!mounted) total = left = 0, count = 0;
  }
  int fail() {
    file.close();
    cardUnmount();
    mounted = false, retry = nowMs() + 5000;
    set("error");
    return 100;
  }
  std::string folder() { return cardRoot() + "/robos"; }
  std::string path(uint32_t number) { return folder() + robos::format("/%08u.avi", unsigned(number)); }
  void scan() {
    numbers.clear();
    ::mkdir(folder().c_str(), 0755);
    DIR *dir = ::opendir(folder().c_str());
    if (!dir) return;
    while (dirent *entry = ::readdir(dir)) {
      std::string name = entry->d_name;
      if (name.size() != 12 || name.find_first_not_of("0123456789") != 8) continue;
      if (strcasecmp(name.c_str() + 8, ".avi") == 0) numbers.push_back(strtoul(name.c_str(), nullptr, 10));
    }
    ::closedir(dir);
    std::sort(numbers.begin(), numbers.end());
    if (!numbers.empty()) latest = numbers.back();
  }
  bool measure() {
    uint64_t all = 0, open = 0;
    bool good = cardSpace(all, open);
    std::lock_guard<std::mutex> lock(mutex);
    total = all, left = open, count = numbers.size();
    return good;
  }
  // Makes room if it may, by deleting only recordings of its own and never the open one.
  bool room(bool loop) {
    while (measure() && left < RESERVE) {
      if (!loop || numbers.size() <= size_t(file.isOpen())) return false;
      if (::unlink(path(numbers.front()).c_str()) != 0 && errno != ENOENT) return false;
      numbers.erase(numbers.begin());
    }
    return true;
  }
};

} // namespace robos
