# Third-party notices

The [Node runtime inventory](docs/dependencies.md) is generated with `pnpm inventory`. Package metadata is an inventory, not a legal review. Preserve each dependency's license and notices when redistributing. Fonts Inter and JetBrains Mono use the SIL Open Font License. Lucide uses ISC. The application includes a local shadcn/ui-style button built with Radix Slot and class-variance-authority.

Image processing uses sharp and its platform-specific libvips package. The firmware links Arduino-ESP32, its camera library and ArduinoJson through the pinned PlatformIO project. Review their source and binary notices and the target's bundled libraries before distributing any image. The optional USB helper uses pyserial. The CyberPi firmware also links the Adafruit GFX library (BSD), takes the shield's, display's and microphone's setup from OpenMBot (MIT) and its X25519 code from TweetNaCl (public domain). The panel installs it with esptool-js (Apache-2.0), which contains Espressif's flasher stub.

The [Python lock](services/ai/uv.lock) pins optional packages including FastAPI (MIT), Uvicorn (BSD), NumPy (BSD) and opencv-python-headless (MIT packaging with OpenCV under Apache-2.0 and additional bundled notices). Check wheel notices for each target. The repository contains no model weights. The camera analysis image contains YOLOX Nano, Tiny and S by Megvii Inc. (Apache-2.0), unchanged from the [official release](https://github.com/Megvii-BaseDetection/YOLOX/releases/tag/0.1.1rc0) and with [its license](services/ai/YOLOX-LICENSE) beside it in `/worker/model`; they were trained on the COCO dataset.

Eclipse Mosquitto has EPL/EDL licensing. FFmpeg build options determine applicable licenses, including GPL when built with libx264. Native use of the installer and container use of distribution builds can differ. Check the distributed binary's license output, source obligations and platform-specific notices before redistribution.

The [robot illustration](docs/visual-assets.md) was generated for this project. Device names and trademarks belong to their respective owners. RobOS is independent of Makeblock and M5Stack.
