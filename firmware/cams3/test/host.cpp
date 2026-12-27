// The camera's connection code on a computer, with pretend pictures. Used by
// tests/integration/camera.test.ts against a real RobOS server; it is not part of the firmware.
//   host <port> <id> <invitation> <key file> <picture> [<card directory> <ms in a file>]
#include <chrono>
#include <fstream>
#include <iostream>
#include <iterator>
#include <random>
#include <thread>
#ifdef __APPLE__
#include <CommonCrypto/CommonDigest.h>
#else
#include <openssl/sha.h>
#endif

#include "../src/cam.h"

using namespace robos;
static Shared shared;
static std::string keyFile, picture, cardFolder;
static Recorder recorder;

namespace robos {
int64_t nowMs() {
  return 1000 + std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();
}
void randomBytes(uint8_t *out, size_t size) {
  std::random_device random;
  for (size_t i = 0; i < size; i++) out[i] = random();
}
void sha256(const uint8_t *data, size_t size, uint8_t out[32]) {
#ifdef __APPLE__
  CC_SHA256(data, CC_LONG(size), out);
#else
  SHA256(data, size, out);
#endif
}
bool loadKey(std::string &id, uint8_t key[32]) {
  std::ifstream in(keyFile, std::ios::binary);
  return bool(std::getline(in, id)) && bool(in.read(reinterpret_cast<char *>(key), 32));
}
void saveKey(const std::string &id, const uint8_t key[32]) {
  std::ofstream(keyFile, std::ios::binary) << id << "\n" << std::string(key, key + 32);
}
void dropInvite() {}
void wakeBus() {}
void say(const std::string &line) { std::cout << line << std::endl; }
bool grab(const uint8_t *&data, size_t &size) {
  data = reinterpret_cast<const uint8_t *>(picture.data()), size = picture.size();
  return true;
}
void drop() {}
void show(const Look &look) { say(format("show %s %d %d", look.size.c_str(), look.flip, look.light)); }
std::string note() { return "rssi=-58 up=1 " + recorder.note(); }
void keep(const CardPlan &plan, long long clock) {
  say(format("card plan %d %d %d %s", plan.on, plan.loop, plan.fps, clock > 1700000000 ? "clock" : "-"));
  recorder.plan(plan);
}
void formatCard() { recorder.format(); }
void awake() { say("awake"); }
bool doze(int seconds) {
  say(format("doze %d", seconds));
  return true;
}

// The card is a directory with room for a few pictures. Without the directory there is no card,
// and a file named "broken" in it stands for a card that cannot be read.
std::string cardRoot() { return cardFolder; }
static bool exists(const std::string &path) {
  struct stat found;
  return !path.empty() && ::stat(path.c_str(), &found) == 0;
}
CardMount cardMount(bool format) {
  if (!exists(cardFolder)) return CardMount::none;
  std::string broken = cardFolder + "/broken";
  if (format) ::unlink(broken.c_str());
  return exists(broken) ? CardMount::unreadable : CardMount::ready;
}
void cardUnmount() {}
bool cardAlive() { return exists(cardFolder); }
bool cardSpace(uint64_t &total, uint64_t &free) {
  uint64_t used = 0, room = 12 * picture.size();
  DIR *dir = ::opendir((cardFolder + "/robos").c_str());
  if (!dir) return false;
  while (dirent *entry = ::readdir(dir)) {
    struct stat found;
    if (entry->d_name[0] != '.' && ::stat((cardFolder + "/robos/" + entry->d_name).c_str(), &found) == 0) used += found.st_size;
  }
  ::closedir(dir);
  total = (64ull << 20) + room, free = used > room ? 0 : total - used;
  return true;
}
bool snap(const uint8_t *&data, size_t &size) { return grab(data, size); }
} // namespace robos

int main(int argc, char **argv) {
  if (argc < 6) return 2;
  Settings settings;
  settings.host = "127.0.0.1", settings.port = atoi(argv[1]), settings.inviteId = argv[2], settings.invite = argv[3];
  keyFile = argv[4];
  std::ifstream in(argv[5], std::ios::binary);
  picture.assign(std::istreambuf_iterator<char>(in), {});
  if (argc > 6) cardFolder = argv[6];
  if (argc > 7) recorder.segmentMs = atoi(argv[7]);
  std::thread([] {
    while (true) std::this_thread::sleep_for(std::chrono::milliseconds(recorder.step()));
  }).detach();
  while (true) {
    try {
      Camera camera(shared);
      camera.join(settings);
      say("online");
      camera.run();
    } catch (const Ended &end) {
      say((end.refused ? "refused " : "offline ") + end.why);
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(200));
  }
}
