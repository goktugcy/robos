# Unit CamS3 5MP

**Research only. No binary, PlatformIO target or physical pairing is enabled.** Use the [M5Stack U174-B page](https://docs.m5stack.com/en/unit/Unit_CamS3-5MP) and its matching Arduino or ESP-IDF example. Verify markings and sensor first. The older U174 is a different device.

The documented camera pin mapping is SCCB clock/data 41/17, XCLK 11, VSYNC 42, HREF 18, PCLK 12, Y2 through Y9 on 6, 15, 16, 7, 5, 10, 4, 13, reset 21 and PWDN grounded. Validate these against the board revision and official driver before building. For a future PlatformIO target, pin the confirmed M5Stack definition and PY260 driver. Verify PSRAM and USB CDC configuration, then test a single low-resolution JPEG buffer before streaming. A still-photo limit does not imply video throughput.

No supported RobOS build or flash command exists yet. Use the manufacturer's documented Grove2USB-C programming interface only after separate approval and electrical verification. Future frames must go directly to a private camera gateway with independent device authentication. Disable microphone and SD fallback until validated.
