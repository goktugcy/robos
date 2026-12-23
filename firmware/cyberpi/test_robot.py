"""Exercise the drive program on CPython with fake CyberPi and mBot2 modules."""

import hashlib
import hmac as std
import importlib.machinery
import importlib.util
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace as Module
from unittest.mock import patch


class Hardware:
    def __init__(self, distance=80, knock=None):
        self.distance = distance
        self.keys = set()
        self.calls = []
        self.screen = []
        self.leds = []
        self.shake = 0
        # When set, the shake strength while the wheels turn, as if driving over a bump.
        self.knock = knock

    def drive(self, left, right):
        self.calls.append(("power", left, right))
        if self.knock is not None:
            self.shake = self.knock if left or right else 0

    def halt(self):
        self.calls.append(("stop",))
        if self.knock is not None:
            self.shake = 0

    def modules(self):
        hw = self
        board = Module(
            ROBOS_TEST=True,
            console=Module(clear=hw.screen.clear, println=hw.screen.append),
            led=Module(on=lambda r, g, b: hw.leds.append((r, g, b))),
            audio=Module(
                set_vol=lambda level: hw.calls.append(("volume", level)),
                play=lambda name: hw.calls.append(("play", name)),
                play_tone=lambda hz, seconds: hw.calls.append(("tone", hz, seconds)),
            ),
            wifi=Module(is_connect=lambda: True, connect=lambda ssid, password: None),
            get_firmware_version=lambda: "44.01.011",
            get_bri=lambda: 31,
            get_loudness=lambda mode: 42,
            get_battery=lambda: 76,
            get_pitch=lambda: 7,
            get_roll=lambda: -12,
            get_yaw=lambda: 91.5,
            get_acc=lambda axis: -9.81 if axis == "z" else 0,
            get_gyro=lambda axis: 0,
            get_shakeval=lambda: hw.shake,
            controller=Module(is_press=lambda key: key in hw.keys),
        )
        sensors = Module(
            ultrasonic2=Module(
                get=lambda index: hw.distance,
                set_bri=lambda level, led, index: hw.calls.append(("eyes", level, led)),
            ),
            quad_rgb_sensor=Module(
                is_line=lambda channel, index: channel in ("L1", "R1"),
                set_led=lambda color, index: hw.calls.append(("line", color)),
                off_led=lambda index: hw.calls.append(("line", "off")),
            ),
        )
        motors = Module(
            drive_power=lambda left, right: hw.drive(left, right),
            EM_stop=lambda port: hw.halt(),
            EM_get_angle=lambda port: 1234567 * port,
            EM_get_speed=lambda port: 0,
        )
        return {"cyberpi": board, "mbuild": sensors, "mbot2": motors}


def load(hardware, path=Path(__file__).with_name("robot.py")):
    with patch.dict(sys.modules, hardware.modules()):
        # Downloaded files have no .py suffix, so name the loader explicitly.
        loader = importlib.machinery.SourceFileLoader("robot", str(path))
        spec = importlib.util.spec_from_loader("robot", loader)
        robot = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(robot)
    return robot


class Wire:
    rx = tx = 0

    def __init__(self):
        self.sent = []

    def send(self, text):
        self.sent.append(text)


KEY = bytes(range(32))


# Frames carry no MAC since link 2; the handshake alone is authenticated.
def frame(robot, body):
    return body


class TestRobot(unittest.TestCase):
    def setUp(self):
        self.hw = Hardware()
        self.robot = load(self.hw)
        self.robot.print = lambda *parts: None
        self.wire = Wire()
        self.driver = self.robot.Driver(self.wire, self.robot.Wheels(), self.robot.Sensors(), 1000)

    def test_hmac_matches_the_standard_library(self):
        for key in (b"", b"k" * 32, b"x" * 100):
            expected = std.new(key, b"message", hashlib.sha256).digest()
            self.assertEqual(self.robot.hmac(key, "message"), expected)

    def powers(self):
        return [call for call in self.hw.calls if call[0] == "power"]

    def test_drive_applies_signs_and_cap_then_watchdog_stops(self):
        self.driver.handle(frame(self.robot, "D|1|40|90|250"), 1000)
        self.driver.step(1000)
        self.assertEqual(self.hw.calls, [("power", 40, -60)])
        self.driver.step(1100)
        self.assertEqual(self.hw.calls, [("power", 40, -60)])
        self.driver.step(1250)
        self.assertEqual(self.hw.calls[-1], ("stop",))
        self.assertEqual(self.driver.state, "watchdog")

    def test_ttl_cannot_extend_the_watchdog(self):
        self.driver.handle(frame(self.robot, "D|1|20|20|5000"), 1000)
        self.driver.step(1000)
        self.assertEqual(self.driver.deadline, 1300)

    def test_only_the_newest_command_of_a_burst_moves_the_wheels(self):
        for seq, power in enumerate((10, 20, 30), 1):
            self.driver.handle(frame(self.robot, "D|%d|%d|%d|250" % (seq, power, power)), 1000)
        self.driver.step(1000)
        self.assertEqual(self.powers(), [("power", 30, -30)])
        # The same power again only extends the deadline: no second motor call.
        self.driver.handle(frame(self.robot, "D|4|30|30|250"), 1200)
        self.driver.step(1200)
        self.assertEqual(self.powers(), [("power", 30, -30)])
        self.assertEqual(self.driver.deadline, 1450)
        self.driver.handle(frame(self.robot, "D|5|30|30|250"), 1300)
        self.driver.handle(frame(self.robot, "S|6"), 1300)
        self.driver.step(1300)
        self.assertEqual(self.hw.calls[-1], ("stop",))
        # A stop for wheels that already stand makes no motor call.
        self.driver.handle(frame(self.robot, "S|7"), 1400)
        self.driver.step(1400)
        self.assertEqual(self.hw.calls.count(("stop",)), 1)

    def test_a_command_that_arrived_too_late_does_not_move(self):
        self.driver.handle(frame(self.robot, "D|1|30|30|100"), 1000)
        self.driver.step(1150)
        self.assertEqual(self.powers(), [])
        self.assertEqual(self.driver.state, "watchdog")

    def test_a_motor_fault_stops_and_ends_the_session(self):
        def broken(left, right):
            raise RuntimeError("bus")

        self.robot.mbot2.drive_power = broken
        self.driver.handle(frame(self.robot, "D|1|30|30|250"), 1000)
        with self.assertRaises(self.robot.Closed) as caught:
            self.driver.step(1000)
        self.assertEqual(str(caught.exception), "motor RuntimeError:bus")
        self.assertEqual(self.hw.calls[-1], ("stop",))

    def test_a_flood_of_commands_cannot_hold_up_reports(self):
        robot = self.robot
        clock = [1000]

        def ticks():
            clock[0] += 5
            return clock[0]

        class Flood(Wire):
            seq = 0

            def line(self, wait=0):
                if sum(1 for text in self.sent if text.startswith("T|")) >= 3:
                    raise robot.Closed("done")
                self.seq += 1
                return frame(robot, "D|%d|30|30|250" % self.seq)

        link = Flood()
        rests = []
        with (
            patch.object(robot, "ticks_ms", ticks),
            patch.object(robot, "sleep_ms", rests.append),
            self.assertRaises(robot.Closed),
        ):
            robot.session(link, robot.Wheels(), robot.Sensors())
        self.assertEqual(self.powers(), [("power", 30, -30)])
        self.assertLess(link.seq, 3 * 200)
        # The loop never sleeps: a wait would hand the interpreter to the firmware.
        self.assertEqual(rests, [])

    def test_rejects_malformed_replayed_and_unknown_frames(self):
        with self.assertRaises(self.robot.Closed):
            self.driver.handle("D|x|40|40|250", 1000)
        with self.assertRaises(self.robot.Closed):
            self.driver.handle("D", 1000)
        # A frame in the old format, with a MAC, is refused as unknown.
        with self.assertRaises(self.robot.Closed):
            self.driver.handle("D|1|40|40|250|" + "0" * 32, 1000)
        self.driver.handle(frame(self.robot, "D|2|10|10|250"), 1000)
        with self.assertRaises(self.robot.Closed):
            self.driver.handle(frame(self.robot, "D|2|10|10|250"), 1000)
        with self.assertRaises(self.robot.Closed):
            self.driver.handle(frame(self.robot, "X|3"), 1000)

    def test_obstacle_blocks_forward_only(self):
        self.hw.distance = 8
        self.driver.sensors.range()
        self.driver.handle(frame(self.robot, "D|1|30|30|250"), 1000)
        self.driver.step(1000)
        self.assertEqual(self.powers(), [])
        self.assertEqual(self.driver.state, "obstacle")
        self.driver.handle(frame(self.robot, "D|2|-30|-30|250"), 1000)
        self.driver.step(1000)
        self.assertEqual(self.hw.calls[-1], ("power", -30, 30))

    def test_obstacle_stops_motion_in_progress(self):
        self.driver.handle(frame(self.robot, "D|1|30|30|250"), 1000)
        self.driver.step(1000)
        self.hw.distance = 10
        # The buttons, then the range again once its forward period has passed.
        self.driver.step(1050)
        self.assertEqual(self.hw.calls[-1], ("power", 30, -30))
        self.driver.step(1100)
        self.assertEqual(self.hw.calls[-1], ("stop",))
        self.assertEqual(self.driver.state, "obstacle")

    def test_button_a_latches_until_b(self):
        self.driver.handle(frame(self.robot, "D|1|30|30|250"), 1000)
        self.driver.step(1000)
        self.hw.keys = {"a"}
        self.driver.step(1150)
        self.assertEqual(self.hw.calls[-1], ("stop",))
        self.assertEqual(self.hw.leds[-1], (40, 0, 0))
        self.hw.keys = set()
        self.driver.handle(frame(self.robot, "D|2|30|30|250"), 1160)
        self.driver.step(1160)
        self.assertEqual(self.powers(), [("power", 30, -30)])
        self.driver.step(1200)
        self.assertEqual(self.wire.sent[-1].split("|")[-2], "latch")
        self.hw.keys = {"b"}
        self.driver.step(1300)
        self.driver.step(1301)
        self.hw.keys = set()
        self.driver.handle(frame(self.robot, "D|3|30|30|250"), 1310)
        self.driver.step(1310)
        self.assertEqual(self.hw.calls[-1], ("power", 30, -30))

    def test_silence_closes_the_session(self):
        self.driver.step(3000)
        with self.assertRaises(self.robot.Closed):
            self.driver.step(4100)

    def test_report_format(self):
        for _ in self.driver.sensors.jobs:
            self.driver.sensors.tick()
        self.driver.handle(frame(self.robot, "P|7"), 1000)
        self.driver.step(1000)
        parts = self.wire.sent[-1].split("|")
        self.assertEqual(len(parts), 16)
        self.assertEqual(parts[:2], ["T", "1"])
        self.assertEqual(parts[2:7], ["31", "42", "76", "80", "0110"])
        self.assertEqual(parts[7:11], ["7,-12,91.5", "0,0,-9.81", "0,0,0", "0000000"])
        self.assertEqual(parts[11], "1234567,2469134")
        self.assertEqual(parts[13:], ["0,0", "ok", "7"])
        # The console is never redrawn during a session.
        self.assertEqual(self.hw.screen, [])

    def test_one_cyberpi_call_per_turn_and_a_timing_note(self):
        sensors = self.driver.sensors
        # Leave the range out here; it has its own test.
        self.driver.ranged = 10**9
        self.driver.step(1000)
        self.assertEqual(self.wire.sent[-1].split("|")[2:13], ["-"] * 11)
        self.assertEqual(sensors.turn, 0)
        # The buttons were read on the first turn; then one sensor value per turn, the
        # battery first.
        self.driver.step(1001)
        self.assertEqual(sensors.battery(), "76")
        self.driver.step(1002)
        self.assertEqual(sensors.turn, 2)
        self.assertEqual(sensors.values()[:3], ["31", "-", "76"])
        self.driver.step(1003)
        self.assertEqual(sensors.values()[:3], ["31", "42", "76"])
        # A group is sent only once all of its values were read.
        for t in range(1004, 1011):
            self.driver.step(t)
        self.assertEqual(sensors.parts[5], ["7", "-12", "-"])
        self.assertEqual(sensors.values()[5], "-")
        self.driver.step(1011)
        self.assertEqual(sensors.values()[5], "7,-12,91.5")
        self.driver.step(1200)
        self.assertEqual(self.wire.sent[-1].split("|")[4], "76")
        self.driver.report = 10000
        self.driver.heard = 6000
        self.robot.STARTED = 0
        self.robot.last = "silent-3012ms"
        self.driver.step(6001)
        body = self.wire.sent[-1]
        self.assertRegex(
            body,
            r"^I\|3\|v24 up=6 last=silent-3012ms n=13 sh=0 gap=\d+ win=5001 rx=0 tx=0 io=\d+ max=\d+ mo=0$",
        )
        self.assertLessEqual(len(body.split("|")[2]), 96)

    def test_the_range_is_read_often_even_at_rest(self):
        self.driver.step(1000)
        self.hw.distance = 8
        self.driver.step(1001)
        self.assertEqual(self.driver.sensors.values()[3], "8")
        # At rest a close reading is reported but stops nothing.
        self.assertEqual(self.driver.state, "ok")
        for t in range(1002, 1010):
            self.driver.step(t)
        self.hw.distance = 50
        # The buttons and the sweep are further behind, so they come first.
        for t in range(1301, 1304):
            self.driver.step(t)
        self.assertEqual(self.driver.sensors.values()[3], "50")

    def test_a_slow_loop_still_reads_buttons_range_and_sensors(self):
        # Turns 357 ms apart, as measured with program 8 on the CyberPi.
        names = []
        chore = self.driver.chore

        def spy(now):
            names.append(self.driver.next_chore(now))
            chore(now)

        self.driver.chore = spy
        for turn in range(12):
            self.driver.step(1000 + 357 * turn)
            self.driver.heard = 1000 + 357 * turn
        self.assertEqual(set(names), {"button", "range", "sweep"})
        self.assertGreaterEqual(names.count("sweep"), 6)
        self.assertEqual(self.driver.sensors.battery(), "76")
        self.assertEqual(self.driver.sensors.values()[3], "80")

    def test_forward_driving_checks_the_range_between_readings(self):
        self.driver.handle(frame(self.robot, "D|1|30|30|250"), 1000)
        self.driver.step(1000)
        turn = self.driver.sensors.turn
        self.hw.distance = 10
        # The buttons, then the range: no sensor value in between.
        self.driver.step(1100)
        self.driver.step(1101)
        self.assertEqual(self.driver.sensors.turn, turn)
        self.assertEqual(self.hw.calls[-1], ("stop",))
        self.assertEqual(self.driver.state, "obstacle")

    def test_collects_garbage_only_when_memory_runs_out_or_at_rest(self):
        robot = self.robot
        calls = []

        class Collector:
            def threshold(self, *amount):
                calls.append(("threshold",) + amount)
                return 4096 if not amount else None

            def collect(self):
                calls.append(("collect",))

            def mem_free(self):
                return 900 * 1024

        with patch.object(robot, "gc", Collector()):
            robot.memory()
            self.assertEqual(calls, [("threshold", -1), ("collect",)])
            calls.clear()
            # Not while a drive command is in force.
            self.driver.handle(frame(self.robot, "D|1|30|30|250"), 1000)
            self.driver.step(1000)
            self.driver.collected = -100000
            self.driver.step(1100)
            self.assertEqual(calls, [])
            self.driver.step(1300)
            self.driver.step(1301)
            self.assertEqual(calls, [("collect",)])

    def test_spin_counts_the_time_taken_from_a_busy_loop(self):
        robot = self.robot
        clock = iter([0, 10, 20, 5020, 5030, 9000, 9010, 20000])
        with patch.object(robot, "ticks_us", lambda: next(clock)):
            # Pauses of 5.0, 3.97 and 10.99 ms; the steps of 10 us do not count.
            self.assertEqual(robot.spin(10), (19, 10, 7))

    def test_the_start_check_prints_one_line_of_costs(self):
        robot = self.robot
        lines = []
        robot.print = lambda *parts: lines.append(" ".join(str(p) for p in parts))
        with patch.object(robot, "spin", lambda ms: (3, 2, 100)):
            robot.check()
        self.assertEqual(len(lines), 1)
        self.assertRegex(
            lines[0], r"^RobOS check v24 mhz=\S+ free=\S+ lost=3 spin=100 sha=\d+us hmac=\d+us lock=\d+us$"
        )

    def sent(self, kind):
        return [text for text in self.wire.sent if text.startswith(kind + "|")]

    def test_both_eyes_light_up(self):
        self.robot.eyes(100)
        self.assertEqual(self.hw.calls, [("eyes", 100, "all")])

    def console(self):
        lines = []
        self.robot.print = lambda *parts: lines.append(" ".join(str(p) for p in parts))
        return lines

    def test_light_frames_set_the_eyes_the_fill_light_and_the_leds_one_call_per_turn(self):
        lines = self.console()
        self.driver.handle("L|1|40|ff8800|red", 1000)
        self.driver.step(1000)
        self.assertEqual(self.hw.calls, [("eyes", 40, "all")])
        self.driver.step(1001)
        self.assertEqual(self.hw.calls, [("eyes", 40, "all"), ("line", "red")])
        self.assertEqual(self.hw.leds, [])
        self.driver.step(1002)
        self.assertEqual(self.hw.leds, [(255, 136, 0)])
        self.driver.handle("L|2|0|000000|off", 1003)
        for t in range(1003, 1006):
            self.driver.step(t)
        self.assertEqual(self.hw.calls[2:], [("eyes", 0, "all"), ("line", "off")])
        self.assertEqual(self.hw.leds[-1], (0, 0, 0))
        self.assertEqual(lines, ["RobOS line red set_led", "RobOS line off off_led"])
        for bad in (
            "L|3|101|ffffff|off",
            "L|4|x|ffffff|off",
            "L|5|50|ffffff",
            "L|6|50|ffffff|pink",
            "L|7|50|fffff|off",
            "L|8|50|FFFFFF|off",
            "L|9|50|-fffff|off",
            "L|10|50|ffffff|red|x",
        ):
            with self.assertRaises(self.robot.Closed):
                self.driver.handle(bad, 1006)

    def test_the_line_is_read_only_while_the_fill_light_is_off(self):
        sensors = self.driver.sensors
        line = [g[0] for g in self.robot.GROUPS].index("line")
        reads = []
        self.robot.mbuild.quad_rgb_sensor.is_line = lambda channel, index: reads.append(channel)
        for _ in range(len(sensors.jobs)):
            sensors.tick()
        self.assertEqual(reads, ["L2", "L1", "R1", "R2"])
        self.driver.handle("L|1|40|ffffff|green", 1000)
        for _ in range(2 * len(sensors.jobs)):
            self.assertNotEqual(sensors.tick(), "line")
        self.assertEqual(len(reads), 4)
        self.assertEqual(sensors.values()[line], "-")
        self.driver.handle("L|2|40|ffffff|off", 1001)
        for _ in range(len(sensors.jobs)):
            sensors.tick()
        self.assertEqual(len(reads), 8)

    def test_older_fill_light_calls_are_used_when_the_new_ones_are_missing(self):
        lines = self.console()
        self.robot.mbuild.quad_rgb_sensor = Module(
            set_led_color=lambda color, index: self.hw.calls.append(("line", color)),
            close_led=lambda index: self.hw.calls.append(("line", "off")),
        )
        self.robot.line_light("blue")
        self.robot.line_light("off")
        self.assertEqual(self.hw.calls, [("line", "blue"), ("line", "off")])
        self.assertEqual(lines, ["RobOS line blue set_led_color", "RobOS line off close_led"])
        self.robot.mbuild.quad_rgb_sensor = Module()
        with self.assertRaises(AttributeError):
            self.robot.line_light("red")

    def test_the_radio_check_lists_names_without_loading_the_network_module(self):
        self.robot.cyberpi.ble = Module(on=lambda: None)
        self.assertNotIn("network", sys.modules)
        self.assertEqual(self.robot.radio(), "network=- wlan=- wifi=connect,is_connect board=ble,wifi")
        self.assertNotIn("network", sys.modules)

    def test_the_radio_check_lists_the_network_module_the_firmware_loaded(self):
        class WLAN:
            PM_NONE = 0

            def config(self):
                pass

        with patch.dict(sys.modules, {"network": Module(WLAN=WLAN, STA_IF=0, phy_mode=None)}):
            self.assertEqual(
                self.robot.radio(),
                "network=STA_IF,WLAN,phy_mode wlan=PM_NONE,config wifi=connect,is_connect board=wifi",
            )

    def test_the_screen_is_drawn_only_while_the_wheels_stand_still(self):
        lines = self.console()
        self.driver.handle("D|1|30|30|250", 1000)
        self.driver.handle("W|2|text|Merhaba~dunya", 1000)
        for t in range(1000, 1200, 20):
            self.driver.step(t)
            self.driver.heard = t
        self.assertEqual(self.hw.screen, [])
        self.driver.handle("S|3", 1200)
        for t in range(1200, 3100, 50):
            self.driver.step(t)
            self.driver.heard = t
        self.assertEqual(self.hw.screen, [])
        for t in range(3200, 3400, 50):
            self.driver.step(t)
            self.driver.heard = t
        self.assertEqual(self.hw.screen, ["Merhaba", "dunya"])
        self.assertEqual(self.robot.screen_mode, "text")
        self.assertRegex(lines[-1], r"^RobOS screen text \d+ ms$")
        self.driver.handle("W|4|off|", 3400)
        self.driver.step(3400)
        self.assertEqual(self.hw.screen, [])
        for bad in (
            "W|5|blink|x",
            "W|6|text|" + "a" * 25,
            "W|7|text|" + "~".join("abcdefghi"),
            "W|8|text|caf\u00e9",
            "W|9|text",
        ):
            with self.assertRaises(self.robot.Closed):
                self.driver.handle(bad, 3500)

    def test_the_status_screen_says_when_the_link_is_down(self):
        self.robot.screen_mode = "text"
        self.robot.offline("silent")
        self.assertEqual(self.hw.screen, [])
        self.robot.screen_mode = "status"
        self.robot.offline("silent")
        self.assertEqual(self.hw.screen, ["RobOS offline", "silent", self.robot.SERVER_HOST])

    def test_a_failing_light_call_ends_nothing(self):
        lines = self.console()

        def broken(*args):
            raise TypeError("bri" if len(args) == 3 else "color")

        self.robot.mbuild.ultrasonic2.set_bri = broken
        self.robot.mbuild.quad_rgb_sensor.set_led = broken
        self.driver.handle("L|1|40|ff8800|red", 1000)
        for t in range(1000, 1003):
            self.driver.step(t)
        self.assertEqual(lines, ["RobOS light TypeError:bri", "RobOS light TypeError:color"])
        self.assertEqual(self.driver.todo, [])
        self.assertEqual(self.hw.leds, [(255, 136, 0)])

    def test_the_leds_stay_red_after_button_a_until_b(self):
        self.hw.keys = {"a"}
        self.driver.step(1000)
        self.assertEqual(self.hw.leds, [(40, 0, 0)])
        self.hw.keys = set()
        self.driver.handle("L|1|40|0000ff|off", 1010)
        for t in range(1010, 1013):
            self.driver.step(t)
        self.assertEqual(self.hw.leds, [(40, 0, 0)])
        self.hw.keys = {"b"}
        for t in range(1200, 1500, 50):
            self.driver.step(t)
            self.driver.heard = t
        self.assertEqual(self.hw.leds, [(40, 0, 0), (0, 0, 255)])

    def test_lights_wait_while_driving_forward(self):
        self.driver.handle("D|1|30|30|250", 1000)
        self.driver.handle("L|2|40|ffffff|off", 1000)
        self.driver.step(1000)
        self.driver.step(1100)
        self.assertNotIn(("eyes", 40, "all"), self.hw.calls)
        self.driver.handle("S|3", 1150)
        self.driver.step(1150)
        self.driver.step(1151)
        self.assertIn(("eyes", 40, "all"), self.hw.calls)

    def test_an_obstacle_stop_while_driving_forward_is_a_hit(self):
        self.driver.handle("D|1|30|30|250", 1000)
        self.driver.step(1000)
        self.hw.distance = 10
        self.driver.step(1050)
        self.driver.step(1100)
        self.assertEqual(self.driver.state, "obstacle")
        self.assertEqual([text.split("|")[2:] for text in self.sent("H")], [["obstacle", "30", "0"]])
        # A forward command in front of the obstacle moves nothing, so it is no hit.
        self.driver.handle("D|2|30|30|250", 1110)
        self.driver.step(1110)
        self.assertEqual(len(self.sent("H")), 1)

    def test_a_knock_around_motion_is_a_hit_with_its_strength(self):
        # At rest the shake strength is not read at all.
        self.hw.shake = 90
        for t in range(1000, 1400, 20):
            self.driver.step(t)
        self.assertEqual(self.sent("H"), [])
        self.hw.shake = 10
        for t in range(1400, 1600, 20):
            self.driver.handle("D|%d|-40|-40|250" % t, t)
            self.driver.step(t)
        self.assertEqual(self.sent("H"), [])
        # A knock while reversing: reported once, with the wheel power, then not again at once.
        self.hw.shake = 55
        for t in range(1600, 1800, 20):
            self.driver.handle("D|%d|-40|-40|250" % t, t)
            self.driver.step(t)
        self.assertEqual([text.split("|")[2:] for text in self.sent("H")], [["bump", "40", "55"]])
        self.assertEqual(self.driver.peak, 55)
        # Shortly after the wheels stop it still counts, and later it is no longer read.
        self.driver.handle("S|2000", 2000)
        for t in range(2000, 2300, 20):
            self.driver.step(t)
            self.driver.heard = t
        self.assertEqual(len(self.sent("H")), 2)
        self.driver.collected = 10**9
        count = len(self.hw.calls)
        reads = []
        self.robot.cyberpi.get_shakeval = lambda: reads.append(1) or 90
        for t in range(3000, 3600, 20):
            self.driver.step(t)
            self.driver.heard = t
        self.assertEqual(reads, [])
        self.assertEqual(len(self.sent("H")), 2)
        self.assertEqual(len(self.hw.calls), count)

    def test_notes_carry_only_characters_the_server_accepts(self):
        # CPython turns an OSError with the host's ECONNRESET (104 on Linux) into
        # ConnectionResetError, so the test uses EHOSTUNREACH, which it keeps as OSError.
        self.assertEqual(self.robot.why(OSError(113, "EHOSTUNREACH")), "OSError:-Errno-113--EHOSTUNREACH")
        self.assertEqual(self.robot.clean("a|b\n", 8), "a-b-")

    def test_session_reports_before_any_reading(self):
        class Gone(Wire):
            def line(self, wait=0):
                raise self.robot.Closed("closed")

        link = Gone()
        link.robot = self.robot
        with self.assertRaises(self.robot.Closed):
            self.robot.session(link, self.robot.Wheels(), self.robot.Sensors())
        self.assertEqual(link.sent[0], "T|1|-|-|-|-|-|-|-|-|-|-|-|0,0|ok|0")
        self.assertEqual(self.hw.leds, [(0, 40, 0)])

    def test_send_fails_instead_of_spinning(self):
        class Stuck:
            def send(self, data):
                return 0

        link = self.robot.Link.__new__(self.robot.Link)
        link.sock = Stuck()
        with self.assertRaises(self.robot.Closed):
            link.send("T|1")

    def test_handshake_stores_the_key_only_after_the_server_proves_it(self):
        robot = self.robot
        with tempfile.TemporaryDirectory() as folder:
            robot.KEY_FILE = os.path.join(folder, "key")
            robot.INVITE_ID = "00000000-0000-4000-8000-000000000001"
            robot.INVITE = "ab" * 32
            secret = hashlib.sha256(robot.INVITE.encode()).digest()
            sn = "1" * 32

            class Server(Wire):
                def __init__(self, ready):
                    super().__init__()
                    self.ready = ready

                def expect(self, tag, count):
                    if tag == "CHAL":
                        self.dn = self.sent[-1].split("|")[3]
                        return [sn]
                    key = std.new(secret, ("key|" + sn + "|" + self.dn).encode(), hashlib.sha256).digest()
                    ready = std.new(key, ("ready|" + sn + "|" + self.dn).encode(), hashlib.sha256)
                    return [robot.INVITE_ID, ready.hexdigest() if self.ready else "0" * 64]

            with self.assertRaises(robot.Closed):
                robot.handshake(Server(False), "robot1-test")
            self.assertEqual(robot.stored(), (None, None))
            server = Server(True)
            robot.handshake(server, "robot1-test")
            self.assertEqual(server.sent[0].split("|")[:3], ["ENROLL", "2", robot.INVITE_ID])
            self.assertEqual(robot.stored()[0], robot.INVITE_ID)
            server = Server(True)
            with self.assertRaises(robot.Closed):
                robot.handshake(server, "robot1-test")
            self.assertEqual(server.sent[0].split("|")[0], "HELLO")


class TestSound(unittest.TestCase):
    def setUp(self):
        self.hw = Hardware()
        self.robot = load(self.hw)
        self.robot.print = lambda *parts: None
        self.driver = self.robot.Driver(Wire(), self.robot.Wheels(), self.robot.Sensors(), 1000)
        self.seq = 0

    def send(self, body, now=1000):
        self.seq += 1
        parts = body.split("|")
        self.driver.handle("|".join([parts[0], str(self.seq)] + parts[1:]), now)

    def sounds(self):
        return [c for c in self.hw.calls if c[0] in ("volume", "play", "tone")]

    def test_plays_a_sound_and_a_tone_one_call_per_turn(self):
        self.send("A|sound|hello|40")
        self.driver.step(1000)
        self.assertEqual(self.sounds(), [("volume", 40)])
        self.driver.step(1010)
        self.assertEqual(self.sounds(), [("volume", 40), ("play", "hello")])
        # The volume is set again only when it changes.
        self.send("A|tone|880|40")
        self.driver.step(1020)
        self.driver.step(1030)
        self.send("A|sound|level-up|70")
        for now in (1040, 1050, 1060):
            self.driver.step(now)
        self.assertEqual(
            self.sounds(),
            [("volume", 40), ("play", "hello"), ("tone", 880, 0.2), ("volume", 70), ("play", "level-up")],
        )

    def test_sounds_wait_while_the_wheels_turn(self):
        self.send("D|30|30|250")
        self.send("A|sound|hi|50")
        # A newer sound replaces one still waiting.
        self.send("A|sound|wow|50")
        for now in (1000, 1010, 1020):
            self.driver.step(now)
        self.assertEqual(self.sounds(), [])
        self.driver.step(1300)
        self.driver.step(1310)
        self.driver.step(1320)
        self.assertEqual(self.sounds(), [("volume", 50), ("play", "wow")])

    def test_refuses_bad_sounds_and_survives_a_failing_speaker(self):
        for body in ("A|tone|10|50", "A|tone|880|0", "A|sound|Hello|50", "A|sound|a b|50", "A|beep|1|50"):
            with self.assertRaises(self.robot.Closed):
                self.send(body)

        def broken(level):
            raise OSError("speaker")

        self.robot.cyberpi.audio.set_vol = broken
        self.send("A|sound|hello|60")
        self.driver.step(1000)
        self.driver.step(1010)
        self.assertEqual(self.sounds(), [])
        self.assertEqual(self.driver.voice, [])


NONCES = "a" * 32 + "|" + "b" * 32


def update_mac(version, size, digest, key=KEY):
    text = "|".join(["update", str(version), str(size), digest, NONCES])
    return std.new(key, text.encode(), hashlib.sha256).hexdigest()


class TestUpdate(unittest.TestCase):
    def setUp(self):
        self.hw = Hardware()
        self.robot = load(self.hw)
        self.robot.print = lambda *parts: None
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        for name, file in (("APP_FILE", "app.py"), ("NEW_FILE", "app.new"), ("APP_STATE", "app.txt")):
            setattr(self.robot, name, os.path.join(self.folder.name, file))
        self.wire = Wire()
        self.wire.signer = self.robot.Signer(KEY)
        self.wire.nonces = NONCES
        self.driver = self.robot.Driver(self.wire, self.robot.Wheels(), self.robot.Sensors(), 1000)
        self.seq = 0
        # A program of three and a bit parts, as the server cuts it.
        self.source = b"# RobOS test program\n" + bytes(range(256)) * 7

    def send(self, *parts):
        self.seq += 1
        self.driver.handle("|".join([parts[0], str(self.seq)] + [str(p) for p in parts[1:]]), 1000)

    def begin(self, version=25, size=None, digest=None, mac=None):
        size = len(self.source) if size is None else size
        digest = digest or hashlib.sha256(self.source).hexdigest()
        self.send("U", version, size, digest, mac or update_mac(version, size, digest))

    def parts(self, size=576):
        import base64

        for offset in range(0, len(self.source), size):
            yield offset, base64.b64encode(self.source[offset : offset + size]).decode()

    def replies(self):
        return [line.split("|", 2)[2] for line in self.wire.sent if line.startswith("U|")]

    def read(self, name):
        with open(getattr(self.robot, name), "rb") as f:
            return f.read()

    def test_a_signed_update_is_written_in_parts_then_restarts(self):
        self.send("D", 30, 30, 250)
        self.driver.step(1000)
        self.begin()
        # The wheels stop and stay still until the update is done.
        self.assertEqual(self.hw.calls[-1], ("stop",))
        self.send("D", 30, 30, 250)
        self.driver.step(1000)
        self.assertEqual([c for c in self.hw.calls if c[0] == "power"], [("power", 30, -30)])
        chunks = list(self.parts())
        for offset, text in chunks[:-1]:
            self.send("F", offset, text)
        self.assertFalse(os.path.exists(self.robot.APP_FILE))
        with self.assertRaises(self.robot.Restart):
            self.send("F", *chunks[-1])
        self.assertEqual(
            self.replies(),
            ["ready|0", "got|576", "got|1152", "got|1728", "done|25"],
        )
        self.assertEqual(self.read("APP_FILE"), self.source)
        self.assertFalse(os.path.exists(self.robot.NEW_FILE))
        digest = hashlib.sha256(self.source).hexdigest()
        self.assertEqual(self.robot.installed(), ["25", digest, "new", 0])

    def test_refuses_unsigned_old_or_oversized_updates(self):
        self.begin(mac="0" * 64)
        self.begin(mac=update_mac(25, len(self.source), hashlib.sha256(self.source).hexdigest(), b"x" * 32))
        self.begin(version=24)
        self.begin(size=65537)
        self.begin(size=0)
        self.begin(digest="z" * 64)
        self.assertEqual(
            self.replies(),
            ["failed|denied", "failed|denied", "failed|version", "failed|size", "failed|size", "failed|digest"],
        )
        self.assertIsNone(self.driver.update)
        self.assertFalse(os.path.exists(self.robot.NEW_FILE))
        # A program on a link without a handshake key refuses any update.
        self.wire.signer = None
        self.begin()
        self.assertEqual(self.replies()[-1], "failed|denied")

    def test_a_wrong_part_or_digest_keeps_the_running_program(self):
        with open(self.robot.APP_FILE, "wb") as f:
            f.write(b"old")
        self.robot.mark("25", "1" * 64, "good")
        self.begin()
        chunks = list(self.parts())
        self.send("F", 576, chunks[1][1])
        self.assertEqual(self.replies()[-1], "failed|offset")
        self.assertFalse(os.path.exists(self.robot.NEW_FILE))
        # Parts already on their way are dropped.
        self.send("F", *chunks[0])
        self.assertEqual(self.replies()[-1], "failed|offset")
        self.begin(digest="0" * 64, mac=update_mac(25, len(self.source), "0" * 64))
        for offset, text in chunks:
            self.send("F", offset, text)
        self.assertEqual(self.replies()[-1], "failed|digest")
        self.begin()
        self.send("F", 0, "not base64!")
        self.assertEqual(self.replies()[-1], "failed|part")
        self.assertEqual(self.read("APP_FILE"), b"old")
        self.assertEqual(self.robot.installed(), ["25", "1" * 64, "good", 0])
        # A malformed frame closes the session, which drops the update.
        self.begin()
        with self.assertRaises(self.robot.Closed):
            self.send("F", "x", "AAAA")
        self.driver.end()
        self.assertFalse(os.path.exists(self.robot.NEW_FILE))

    def test_a_session_end_drops_an_unfinished_update(self):
        self.begin()
        self.send("F", *next(self.parts()))
        self.assertTrue(os.path.exists(self.robot.NEW_FILE))
        self.driver.end()
        self.assertIsNone(self.driver.update)
        self.assertFalse(os.path.exists(self.robot.NEW_FILE))

    def install(self, version, state, source=b"RAN = True\n", starts=0):
        with open(self.robot.APP_FILE, "wb") as f:
            f.write(source)
        self.robot.mark(str(version), hashlib.sha256(source).hexdigest(), state, starts)

    def launch(self, fails=None):
        ran = []

        def run(text, scope):
            ran.append((text, scope))
            if fails:
                raise fails

        self.robot.exec = run
        self.robot.WIFI_SSID, self.robot.SERVER_HOST = "home", "192.168.0.246"
        self.robot.last = "none"
        self.robot.launch()
        return ran

    def test_launch_starts_a_newer_installed_version_with_the_settings_and_counts_it(self):
        self.install(25, "new")
        ran = self.launch()
        self.assertEqual(len(ran), 1)
        text, scope = ran[0]
        self.assertEqual(text, "RAN = True\n")
        self.assertEqual(scope["ROBOS_SETTINGS"][:3], ("home", "", "192.168.0.246"))
        self.assertEqual(self.robot.installed()[2:], ["new", 1])
        self.install(25, "good", starts=1)
        self.assertEqual(len(self.launch()), 1)
        self.assertEqual(self.robot.installed()[2:], ["good", 2])
        self.assertEqual(self.robot.last, "none")

    def test_a_version_that_keeps_restarting_the_cyberpi_gives_way(self):
        # Each start is counted before the version runs, so a crash that resets the CyberPi
        # still counts. The version that never ran steadily is not started a fourth time.
        self.install(25, "good")
        for starts in range(1, self.robot.MAX_STARTS + 1):
            self.assertEqual(len(self.launch()), 1)
            self.assertEqual(self.robot.installed()[2:], ["good", starts])
        self.assertEqual(self.launch(), [])
        self.assertEqual(self.robot.installed()[2:], ["bad", self.robot.MAX_STARTS])
        self.assertEqual(self.robot.last, "app25-crashed")
        self.assertEqual(self.launch(), [])
        self.assertEqual(self.robot.last, "none")

    def test_launch_falls_back_to_the_uploaded_program(self):
        # A version that fails, or one that gives up waiting for the server.
        for error, reason in ((SyntaxError("bad"), "app25-error"), (self.robot.Fallback("offline"), "app25-offline")):
            self.install(25, "good")
            self.assertEqual(len(self.launch(error)), 1)
            self.assertEqual(self.robot.installed()[2:], ["bad", 1])
            self.assertEqual(self.robot.last, reason)
        # A changed file, or a version no newer than the uploaded one.
        self.install(25, "good")
        with open(self.robot.APP_FILE, "ab") as f:
            f.write(b"# changed")
        self.assertEqual(self.launch(), [])
        self.assertEqual(self.robot.installed()[2], "bad")
        self.assertEqual(self.robot.last, "app25-error")
        self.install(24, "good")
        self.assertEqual(self.launch(), [])
        self.assertEqual(self.robot.installed()[2], "good")
        # Versions 22 and 23 wrote three fields and left a version that did not come online
        # as trying. It is not started again.
        with open(self.robot.APP_STATE, "w") as f:
            f.write("25 " + "1" * 64 + " trying\n")
        self.assertEqual(self.robot.installed(), ["25", "1" * 64, "trying", 0])
        self.assertEqual(self.launch(), [])

    def installed_copy(self, version="25"):
        path = Path(__file__).with_name("robot.py")
        source = path.read_text().replace('VERSION = "24"', 'VERSION = "%s"' % version)
        settings = ("home", "secret", "192.168.0.246", 4110, "id", "")
        scope = {"__name__": "robos_app", "ROBOS_SETTINGS": settings}
        with patch.dict(sys.modules, self.hw.modules()):
            exec(compile(source, "robos_app.py", "exec"), scope)
        scope["print"] = lambda *parts: None
        scope["APP_STATE"] = self.robot.APP_STATE
        return scope, settings

    def test_an_installed_copy_takes_its_settings_and_confirms_itself(self):
        scope, settings = self.installed_copy()
        self.assertTrue(scope["INSTALLED"])
        self.assertEqual(
            [scope[n] for n in ("WIFI_SSID", "WIFI_PASSWORD", "SERVER_HOST", "SERVER_PORT", "INVITE_ID")],
            list(settings[:5]),
        )
        self.assertFalse(self.robot.INSTALLED)
        # Reaching the server confirms the version but keeps its starts.
        self.robot.mark("25", "1" * 64, "new", 1)
        scope["confirm"]()
        self.assertEqual(self.robot.installed(), ["25", "1" * 64, "good", 1])
        # A copy of another version changes nothing.
        other, _ = self.installed_copy("26")
        other["confirm"](True)
        self.assertEqual(self.robot.installed(), ["25", "1" * 64, "good", 1])

    def test_a_steady_session_counts_the_starts_afresh(self):
        scope, _ = self.installed_copy()
        self.robot.mark("25", "1" * 64, "good", 2)
        scope["settle_due"] = True
        driver = scope["Driver"](Wire(), scope["Wheels"](), scope["Sensors"](), 1000)
        self.assertEqual(driver.settle, 1000 + scope["STABLE_MS"])
        stable = 1000 + scope["STABLE_MS"]
        # The server keeps the session alive.
        driver.heard = stable - 1
        driver.step(stable - 1)
        self.assertEqual(self.robot.installed()[3], 2)
        driver.heard = stable
        driver.step(stable)
        self.assertEqual(self.robot.installed(), ["25", "1" * 64, "good", 0])
        self.assertFalse(scope["settle_due"])
        self.assertIsNone(driver.settle)
        # The next session of the same start has nothing more to count.
        self.assertIsNone(scope["Driver"](Wire(), scope["Wheels"](), scope["Sensors"](), 5000).settle)
        # The program uploaded with mBlock counts nothing.
        self.assertIsNone(self.robot.Driver(Wire(), self.robot.Wheels(), self.robot.Sensors(), 1000).settle)


# What the program uploaded with mBlock does after an update restarts the CyberPi: it runs
# the installed version, if newer, with its own settings. The fake hardware stays.
def restart(robot, hw):
    app = robot.installed()
    if not app or int(app[0]) <= int(robot.VERSION) or app[2] not in ("new", "good") or app[3] >= robot.MAX_STARTS:
        return robot
    with open(robot.APP_FILE, "rb") as f:
        data = f.read()
    if hashlib.sha256(data).hexdigest() != app[1]:
        robot.mark(app[0], app[1], "bad")
        return robot
    robot.mark(app[0], app[1], app[2], app[3] + 1)
    names = ("WIFI_SSID", "WIFI_PASSWORD", "SERVER_HOST", "SERVER_PORT", "INVITE_ID", "INVITE")
    installed = importlib.util.module_from_spec(importlib.machinery.ModuleSpec("robos_app", None))
    installed.ROBOS_SETTINGS = tuple(getattr(robot, name) for name in names)
    with patch.dict(sys.modules, hw.modules()):
        exec(compile(data.decode(), "robos_app.py", "exec"), installed.__dict__)
    for name in ("print", "KEY_FILE", "APP_FILE", "NEW_FILE", "APP_STATE"):
        setattr(installed, name, getattr(robot, name))
    return installed


def interop():
    # Called only by the Node tests, against a loopback server they started themselves.
    # Arguments: a program file, a key file, then optionally a port, robot id and token
    # that replace the program's own settings. An installed version is kept beside the key.
    path, key_file = sys.argv[2:4]
    # Driving shakes the fake CyberPi, so the server also receives knocks.
    hw = Hardware(knock=55)
    robot = load(hw, path)
    # Standard output carries the JSON events for the Node test; console lines go aside.
    robot.print = lambda *parts: print(*parts, file=sys.stderr)
    robot.KEY_FILE = key_file
    robot.APP_FILE, robot.NEW_FILE, robot.APP_STATE = (key_file + ext for ext in (".py", ".new", ".txt"))
    if len(sys.argv) > 4:
        robot.SERVER_HOST, robot.SERVER_PORT = "127.0.0.1", int(sys.argv[4])
        robot.INVITE_ID, robot.INVITE = sys.argv[5], sys.argv[6]
    if robot.SERVER_HOST != "127.0.0.1":
        raise SystemExit("loopback only")
    port = robot.SERVER_PORT
    calls = hw.calls

    class Report(list):
        def append(self, item):
            super().append(item)
            print(json.dumps(item), flush=True)

    hw.calls = Report(calls)

    # The CyberPi's LEDs, as ["led", r, g, b].
    class Lights(list):
        def append(self, item):
            super().append(item)
            print(json.dumps(["led"] + list(item)), flush=True)

    hw.leds = Lights()

    # Each console line, as ["screen", text].
    console = robot.cyberpi.console
    println = console.println

    def report(text):
        println(text)
        print(json.dumps(["screen", text]), flush=True)

    console.println = report
    # Two sessions, and one more after each update.
    sessions = 2
    while sessions:
        sessions -= 1
        sock = robot.socket.socket()
        sock.settimeout(5)
        sock.connect(("127.0.0.1", port))
        link = robot.Link(sock)
        try:
            robot.handshake(link, "robot%s-test" % robot.VERSION)
            robot.confirm()
            print(json.dumps(["online", robot.VERSION]), flush=True)
            robot.session(link, robot.Wheels(), robot.Sensors())
        except robot.Restart as version:
            print(json.dumps(["restart", str(version)]), flush=True)
            sock.close()
            robot = restart(robot, hw)
            sessions += 1
        except robot.Refused as reason:
            print(json.dumps(["refused", str(reason)]), flush=True)
        except (robot.Closed, OSError) as reason:
            print(json.dumps(["closed", str(reason)]), flush=True)
        finally:
            sock.close()


if __name__ == "__main__":
    if sys.argv[1:2] == ["interop"]:
        interop()
    else:
        unittest.main()
