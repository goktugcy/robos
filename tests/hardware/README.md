# Hardware acceptance gates

All items are **unverified**. This directory contains no executable hardware test. Obtain explicit authorization before connecting, flashing or commanding a device.

- Record board identifiers, firmware versions, supply and cable review. Check the official documentation against the physical revision. Have a local operator with a physical power cutoff.
- With actuators disconnected, confirm authentication, capability discovery, malformed input handling, deadline rejection, latch persistence, watchdog timing during a blocked network call and reboot behavior.
- With wheels safely restrained, measure stopping on link loss, browser close, controller loss, stale range, emergency stop, sequence replay and sleep. Confirm fresh arming is always required. Stop testing on any unexpected movement.
- Validate the separate camera path at conservative settings. Measure memory, dropped frames, network loss, interrupted writes and thermal behavior. Test independent camera power separately.
- On the intended Pi, capture sustained CPU and memory, network RTT percentiles, capture-to-display latency with a visible clock, inference duration, storage exhaustion and recovery. Retain measured evidence before changing any compatibility status.
