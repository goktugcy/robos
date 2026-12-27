# Third-party notices

The [Node runtime inventory](docs/dependencies.md) is generated with `pnpm inventory`. Package metadata is an inventory, not a legal review. Preserve each dependency's license and notices when redistributing. Fonts Inter and JetBrains Mono use the SIL Open Font License. Lucide uses ISC. The application includes a local shadcn/ui-style button built with Radix Slot and class-variance-authority.

Image processing uses sharp and its platform-specific libvips package. The firmware links Arduino-ESP32, its camera library and ArduinoJson through the pinned PlatformIO project. Review their source and binary notices and the target's bundled libraries before distributing any image. The optional USB helper uses pyserial. The CyberPi firmware also links the Adafruit GFX library (BSD), takes the shield's, display's and microphone's setup from OpenMBot (MIT) and its X25519 code from TweetNaCl (public domain). The panel installs it with esptool-js (Apache-2.0), which contains Espressif's flasher stub.

The [Python lock](services/ai/uv.lock) pins optional packages including FastAPI (MIT), Uvicorn (BSD), NumPy (BSD) and opencv-python-headless (MIT packaging with OpenCV under Apache-2.0 and additional bundled notices). Check wheel notices for each target. ONNX Runtime is MIT licensed. The repository contains no model weights. The camera analysis image contains YOLOX Nano, Tiny and S by Megvii Inc. (Apache-2.0), unchanged from the [official release](https://github.com/Megvii-BaseDetection/YOLOX/releases/tag/0.1.1rc0) and with [its license](services/ai/YOLOX-LICENSE) beside it in `/worker/model`; they were trained on the COCO dataset.

## The wide model

Neither the repository nor any image contains the wide model of the camera analysis. An administrator can have the server download it, after accepting its terms in the panel, from [onnx-community/dfine_s_obj365-ONNX](https://huggingface.co/onnx-community/dfine_s_obj365-ONNX), in a fixed revision with a fixed SHA-256. It is D-FINE-S by [its authors](https://github.com/Peterande/D-FINE), published under Apache-2.0 and trained on Objects365. The [terms of Objects365](https://www.objects365.org/download.html) allow the dataset for academic use only, and D-FINE's authors say that such models may be subject to them and should not be assumed to be cleared for commercial use. Whoever downloads the model is responsible for using it within those terms. Do not add it to the repository, an image or another distribution of RobOS.

The names in [objects365.txt](services/ai/objects365.txt) come from the annotations of Objects365 (CC BY 4.0), partly renamed.

## Other programs

Eclipse Mosquitto has EPL/EDL licensing.

The server image installs FFmpeg unchanged from Debian 12. Debian builds it with GPL parts such as libx264, so the GPL applies to that program; RobOS, under MIT, runs it as a separate process. Its licenses are in the image under `/usr/share/doc/ffmpeg/copyright`, and `dpkg-query -W ffmpeg` in the image prints its version. The source is Debian's [ffmpeg package](https://packages.debian.org/source/bookworm/ffmpeg), earlier versions are at [snapshot.debian.org](https://snapshot.debian.org/package/ffmpeg/). Whoever passes the image on has to keep the source available as well. A checkout uses the binary of `@ffmpeg-installer` instead, whose license depends on the platform's build: `ffmpeg -L` prints it.

The [robot illustration](docs/visual-assets.md) was generated for this project. Device names and trademarks belong to their respective owners. RobOS is independent of Makeblock and M5Stack.
