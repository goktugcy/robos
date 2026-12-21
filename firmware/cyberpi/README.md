# CyberPi and mBot2 Shield

**Research only. No flashable firmware or physical driver is included.** The official library exists, but runtime-specific calls, networking, deadlines and emergency behavior need upload-mode validation. See the [evidence matrix](../../docs/hardware-compatibility.md).

Use the manufacturer's [mBlock 5 workflow](https://support.makeblock.com/hc/en-us/articles/1500006184281-Program-mBot-Neo-with-mBlock-5) to identify CyberPi and the Shield, Ultrasonic Sensor 2 and Quad RGB extensions. In the mBlock Python editor open Tutorials and the Python API Documentation for CyberPi. Check upload-mode support for every candidate API. Live-mode desktop functions alone do not establish onboard support.

Before any authorized upload, record board, firmware and editor versions, verify a nonblocking transport and safe secret storage, and prove that a local safety timer can stop both motors even while networking blocks. Build an authenticated registration path with a one-use pairing token and per-device credentials before publishing any physical capability. Test with motors disconnected first. See [bench gates](../../tests/hardware/README.md). There is no supported RobOS upload yet.
