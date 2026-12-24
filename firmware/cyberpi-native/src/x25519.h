// X25519 (RFC 7748), after TweetNaCl by Bernstein, van Gastel, Janssen, Lange, Schwabe and
// Smetsers, which is in the public domain. Constant time. The same code runs on the CyberPi
// and in test/host.cpp, which checks it against the RFC's values.
#pragma once
#include <cstdint>
#include <cstring>

namespace robos {
namespace curve {
using Field = int64_t[16];

inline void carry(Field o) {
  for (int i = 0; i < 16; i++) {
    o[i] += 1LL << 16;
    int64_t c = o[i] >> 16;
    o[(i + 1) * (i < 15)] += c - 1 + 37 * (c - 1) * (i == 15);
    o[i] -= c * 65536;
  }
}
inline void swap(Field p, Field q, int b) {
  int64_t mask = ~(int64_t(b) - 1);
  for (int i = 0; i < 16; i++) {
    int64_t t = mask & (p[i] ^ q[i]);
    p[i] ^= t, q[i] ^= t;
  }
}
inline void add(Field o, const Field a, const Field b) {
  for (int i = 0; i < 16; i++) o[i] = a[i] + b[i];
}
inline void sub(Field o, const Field a, const Field b) {
  for (int i = 0; i < 16; i++) o[i] = a[i] - b[i];
}
inline void mul(Field o, const Field a, const Field b) {
  int64_t t[31] = {};
  for (int i = 0; i < 16; i++)
    for (int j = 0; j < 16; j++) t[i + j] += a[i] * b[j];
  for (int i = 0; i < 15; i++) t[i] += 38 * t[i + 16];
  for (int i = 0; i < 16; i++) o[i] = t[i];
  carry(o), carry(o);
}
inline void unpack(Field o, const uint8_t *n) {
  for (int i = 0; i < 16; i++) o[i] = n[2 * i] + (int64_t(n[2 * i + 1]) << 8);
  o[15] &= 0x7fff;
}
inline void pack(uint8_t *o, const Field n) {
  Field m, t;
  memcpy(t, n, sizeof t);
  carry(t), carry(t), carry(t);
  for (int j = 0; j < 2; j++) {
    m[0] = t[0] - 0xffed;
    for (int i = 1; i < 15; i++) {
      m[i] = t[i] - 0xffff - ((m[i - 1] >> 16) & 1);
      m[i - 1] &= 0xffff;
    }
    m[15] = t[15] - 0x7fff - ((m[14] >> 16) & 1);
    int b = (m[15] >> 16) & 1;
    m[14] &= 0xffff;
    swap(t, m, 1 - b);
  }
  for (int i = 0; i < 16; i++) o[2 * i] = t[i] & 0xff, o[2 * i + 1] = t[i] >> 8;
}
} // namespace curve

inline void x25519(uint8_t out[32], const uint8_t secret[32], const uint8_t point[32]) {
  using namespace curve;
  static const Field A24 = {0xdb41, 1};
  uint8_t z[32];
  memcpy(z, secret, 32);
  z[31] = (z[31] & 127) | 64, z[0] &= 248;
  Field x, a = {1}, b, c = {}, d = {1}, e, f;
  unpack(x, point);
  memcpy(b, x, sizeof b);
  for (int i = 254; i >= 0; i--) {
    int r = (z[i >> 3] >> (i & 7)) & 1;
    swap(a, b, r), swap(c, d, r);
    add(e, a, c), sub(a, a, c), add(c, b, d), sub(b, b, d);
    mul(d, e, e), mul(f, a, a), mul(a, c, a), mul(c, b, e);
    add(e, a, c), sub(a, a, c), mul(b, a, a), sub(c, d, f);
    mul(a, c, A24), add(a, a, d), mul(c, c, a), mul(a, d, f);
    mul(d, b, x), mul(b, e, e);
    swap(a, b, r), swap(c, d, r);
  }
  // 1 / c, as c to the power of p - 2.
  Field v;
  memcpy(v, c, sizeof v);
  for (int i = 253; i >= 0; i--) {
    mul(v, v, v);
    if (i != 2 && i != 4) mul(v, v, c);
  }
  mul(a, a, v);
  pack(out, a);
}
} // namespace robos
