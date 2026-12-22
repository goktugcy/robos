# CyberPi and mBot2 Shield

**Research only. No flashable firmware or physical driver is included.** The official library exists, but runtime-specific calls, networking, deadlines and emergency behavior need upload-mode validation. See the [evidence matrix](../../docs/hardware-compatibility.md).

Use the manufacturer's [mBlock 5 workflow](https://support.makeblock.com/hc/en-us/articles/1500006184281-Program-mBot-Neo-with-mBlock-5) to identify CyberPi and the Shield, Ultrasonic Sensor 2 and Quad RGB extensions. In the mBlock Python editor open Tutorials and the Python API Documentation for CyberPi. Check upload-mode support for every candidate API. Live-mode desktop functions alone do not establish onboard support.

Before any authorized upload, record board, firmware and editor versions, verify a nonblocking transport and safe secret storage, and prove that a local safety timer can stop both motors even while networking blocks. Verify enrollment and the full credential lifecycle on the intended runtime before publishing any physical capability. Test with motors disconnected first. See [bench gates](../../tests/hardware/README.md). There is no supported RobOS upload yet.

## Read-only host integration

The host can enroll a telemetry bridge in the controller slot using the [version 1 device protocol](../../docs/device-pairing.md). The bridge must advertise only supported measurements. Range, light, battery, four line channels and radio signal have validation schemas. A declaration does not prove that an onboard API exists. Use the separate `testController` identity for synthetic input. No upload-mode Python API, motor, light, audio or display output is assumed.
