# Hardware acceptance gates

All items are **unverified**. This directory contains no executable hardware test. Obtain explicit authorization before connecting, flashing or commanding a device.

## CyberPi read-only acceptance

The [sensor program and bridge](../../firmware/cyberpi/README.md) are independent of motor validation. Preserve the existing user program and record the mBlock version, firmware, module revisions and sensor calibration. Disconnect actuators before opening USB. A tool that clears DTR before RTS on open restarts the board. The bridge keeps both asserted. After a restart the uploaded program has to be started again.

1. After an authorized upload, verify the display and check for valid USB samples with the local reader. Confirm the reported firmware, source and modules. Note any disabled or missing channels. Do not infer sensor presence from a constant reading.
2. Change ambient lighting, sound level and the position of a stationary target at measured distances within range. Compare the screen and portal with the physical observations. Check the no-echo indication. Do not interpret it as a clear route.
3. Check each labeled line channel over contrasting surfaces, then check buttons and joystick directions individually. Record the IMU at rest and under a small controlled tilt. Keep motors disconnected. Encoder verification on the assembled chassis is separate.
4. Check the server arrival rate and gaps. Interrupt USB and confirm readings clear after the eight-second TTL plus a UI refresh. Re-pair explicitly. Restart the gateway and check that only fresh readings resume. Revoke access and verify rejection. Confirm that nothing can be driven throughout. While paired, and with no mBot2 paired, check that the overview, Sensors page, battery views and sensor rules show the CyberPi values. After the bridge stops, check that they show it offline with no values.

## Other hardware gates

- Record board identifiers, firmware versions, supply and cable review. Check the official documentation against the physical revision. Have a local operator with a physical power cutoff.
- With actuators disconnected, confirm authentication, capability discovery, malformed input handling, deadline rejection, latch persistence, watchdog timing during a blocked network call and reboot behavior.
- With wheels safely restrained, measure stopping on link loss, browser close, controller loss, stale range, emergency stop, sequence replay and sleep. Confirm fresh arming is always required. Stop testing on any unexpected movement.
- Validate the separate camera path at conservative settings. Measure memory, dropped frames, network loss, interrupted writes and thermal behavior. Test independent camera power separately.
- On the intended Pi, capture sustained CPU and memory, network RTT percentiles, capture-to-display latency with a visible clock, inference duration, storage exhaustion and recovery. Retain measured evidence before changing any compatibility status.
