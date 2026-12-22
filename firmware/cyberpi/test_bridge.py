"""Exercise the upload script and bridge without importing any hardware library."""

import io
import os
import runpy
import sys
import time
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from types import SimpleNamespace as Module
from unittest.mock import Mock, patch

from bridge import FIELDS, Gateway, Source, decode, monitor, origin


class EndSample(Exception):
    pass


def simulate(distance=32, shield=True):
    screen = []
    board = Module(
        console=Module(clear=screen.clear, println=screen.append),
        get_firmware_version=lambda: "test-1",
        get_bri=lambda: 31,
        get_loudness=lambda mode: 42,
        get_battery=lambda: 76 if shield else 0,
        get_pitch=lambda: 7,
        get_roll=lambda: -12,
        get_yaw=lambda: 1,
        get_acc=lambda axis: -9.81 if axis == "z" else 0,
        get_gyro=lambda axis: 0,
        controller=Module(is_press=lambda key: key in ("a", "up")),
    )
    modules = Module(
        ultrasonic2=Module(get=lambda index: distance),
        quad_rgb_sensor=Module(is_line=lambda channel, index: channel in ("L1", "R1")),
    )
    encoders = Module(EM_get_angle=lambda port: -port, EM_get_speed=lambda port: 0)
    fake = {
        "cyberpi": board,
        "mbuild": modules if shield else None,
        "mbot2": encoders if shield else None,
    }
    output = io.StringIO()
    with (
        patch.dict(sys.modules, fake),
        patch("time.sleep", side_effect=EndSample),
        redirect_stdout(output),
    ):
        try:
            runpy.run_path(str(Path(__file__).with_name("sensors.py")))
        except EndSample:
            pass
    return output.getvalue().encode(), screen


def loopback():
    # Called only by the isolated browser test. No serial or nonlocal connections.
    url = origin(sys.argv[1])
    assert url.hostname == "127.0.0.1"
    server = Gateway(url)
    _, version, readings = decode(simulate()[0])
    server.register(sys.stdin.readline().strip(), version, readings)
    server.connect()
    server.publish(readings)
    time.sleep(0.3)
    server.publish(decode(simulate(300)[0])[2])


class TestBridge(unittest.TestCase):
    def test_full_sample(self):
        line, screen = simulate()
        seq, version, values = decode(line)
        self.assertEqual((seq, version), (1, "test-1"))
        self.assertIn("32 cm", screen)
        self.assertEqual(list(values), list(FIELDS))
        self.assertEqual(values["line"], [False, True, True, False])
        self.assertEqual(values["acceleration"], [0, 0, -9.81])
        self.assertEqual(
            values["inputs"], [True, False, True, False, False, False, False]
        )
        self.assertEqual(values["encoderAngles"], [-1, -2])

    def test_missing_shield_and_no_echo(self):
        values = decode(simulate(shield=False)[0])[2]
        self.assertEqual(
            set(values),
            {"light", "loudness", "orientation", "acceleration", "gyro", "inputs"},
        )
        line, screen = simulate(300)
        self.assertIn("Out of range", screen)
        self.assertEqual(decode(line)[2]["distance"], "outOfRange")
        for distance in (True, -1, 301, float("nan"), float("inf"), None):
            self.assertNotIn("distance", decode(simulate(distance)[0])[2])

    def test_bad_and_duplicate_frames(self):
        line = simulate()[0]
        for raw in (
            line[:-1],
            b"boot\r\n",
            b"ROBOS1|\n",
            line.replace(b"31", b"33", 1),
            line * 10,
            line.replace(b"|1|", b"|0|"),
        ):
            self.assertIsNone(decode(raw))
        port = Mock(spec=["read_until"])
        port.read_until.side_effect = [b"bad\n", line, line, line]
        reader = Source(port)
        self.assertEqual(reader.next()["light"], 31)
        with self.assertRaises(StopIteration):
            reader.next()

    def test_credential_boundary(self):
        for unsafe in (
            "http://lab.example",
            "http://127.0.0.1@lab",
            "https://lab?x",
            "https://lab/#frag",
            "https://lab/path",
            "file:///etc",
            "http://[::1]:0",
        ):
            with self.assertRaises(ValueError):
                origin(unsafe)
        with patch("http.client.HTTPConnection") as conn:
            conn.return_value.getresponse.return_value.status = 302
            with self.assertRaises(SystemExit):
                Gateway(origin("http://127.0.0.1:4100")).register(
                    "a" * 64, "test", ["light"]
                )
            self.assertEqual(conn.call_count, 1)
            request = conn.return_value.request.call_args.args
            self.assertNotIn("a" * 64, request[2])
            self.assertEqual(request[3]["Authorization"], "Bearer " + "a" * 64)

    @unittest.skipUnless(os.name == "posix", "needs a PTY")
    def test_virtual_usb(self):
        import serial

        master, slave = os.openpty()
        try:
            with serial.Serial(
                os.ttyname(slave), 115200, timeout=0.5, exclusive=True
            ) as port:
                os.write(master, b"boot message\r\n" + simulate()[0])
                self.assertEqual(Source(port).next()["distance"], 32)
        finally:
            os.close(master)
            os.close(slave)

    def test_outage_never_replays_sample_and_usb_disconnect_stops(self):
        port = Mock(spec=["reset_input_buffer", "read_until"])
        line = simulate()[0]
        port.read_until.side_effect = [line, OSError()]
        server = Mock(stream=None)
        server.publish.side_effect = ConnectionError()
        with (
            patch("time.sleep"),
            redirect_stdout(io.StringIO()),
            self.assertRaisesRegex(SystemExit, "USB"),
        ):
            monitor(Source(port), server)
        self.assertEqual(server.connect.call_count, 2)
        self.assertEqual(server.publish.call_count, 1)
        self.assertEqual(port.reset_input_buffer.call_count, 2)

    def test_new_stream_resets_sequence_and_drops_unregistered_values(self):
        server = Gateway(origin("https://lab.example"))
        server.post = Mock(
            side_effect=[
                {"token": "b" * 64},
                {"stream": "0" * 36, "time": 1234567890000},
                {},
                {"stream": "1" * 36, "time": 1234567900000},
                {},
            ]
        )
        server.register("a" * 64, "test", ["light"])
        for x in (30, 40):
            server.connect()
            server.publish({"light": x, "battery": 10})
            _, data, headers = server.post.call_args.args
            self.assertEqual(data, {"light": x})
            self.assertEqual(headers["X-RobOS-Sequence"], "1")
            self.assertEqual(headers["X-RobOS-Stream"], str(x // 10 - 3) * 36)


if __name__ == "__main__":
    unittest.main()
