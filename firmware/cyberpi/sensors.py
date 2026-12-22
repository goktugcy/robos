# RobOS 1 - Copy this file into mBlock Python, CyberPi, Upload mode.
# Local display and outbound telemetry only. No input or actuator commands.
import time

import cyberpi

try:
    import mbuild
except ImportError:
    mbuild = cyberpi

try:
    import mbot2
except ImportError:
    mbot2 = getattr(cyberpi, "mbot2", None)


def number(value, low, high):
    if type(value) in (float, int) and low <= value <= high:
        return str(round(value, 2))
    return "-"


def flag(value):
    if type(value) == bool:
        return "1" if value else "0"
    return "-"


def read(getter, *args):
    try:
        return getter(*args)
    except (
        AttributeError,
        IndexError,
        KeyError,
        OSError,
        RuntimeError,
        TypeError,
        ValueError,
    ):
        return "-"


def axes(getter, limit):
    return ",".join([number(getter(axis), -limit, limit) for axis in ("x", "y", "z")])


def encoders(getter, limit):
    return ",".join([number(getter(port), -limit, limit) for port in (1, 2)])


def sample():
    return [
        read(lambda: number(cyberpi.get_bri(), 0, 100)),
        read(lambda: number(cyberpi.get_loudness("maximum"), 0, 100)),
        # The battery API can also return zero without a shield.
        read(lambda: number(cyberpi.get_battery(), 1, 100)),
        read(lambda: number(mbuild.ultrasonic2.get(1), 5, 300)),
        read(
            lambda: "".join(
                [
                    flag(mbuild.quad_rgb_sensor.is_line(ch, 1))
                    for ch in ("L2", "L1", "R1", "R2")
                ]
            )
        ),
        read(
            lambda: ",".join(
                [
                    number(cyberpi.get_pitch(), -90, 90),
                    number(cyberpi.get_roll(), -180, 180),
                    number(cyberpi.get_yaw(), -180, 180),
                ]
            )
        ),
        read(lambda: axes(cyberpi.get_acc, 200)),
        read(lambda: axes(cyberpi.get_gyro, 500)),
        read(
            lambda: "".join(
                [
                    flag(cyberpi.controller.is_press(key))
                    for key in ("a", "b", "up", "down", "left", "right", "middle")
                ]
            )
        ),
        read(lambda: encoders(mbot2.EM_get_angle, 2147483647)),
        read(lambda: encoders(mbot2.EM_get_speed, 500)),
    ]


def frame(version, sequence, fields):
    body = "ROBOS1|" + str(sequence) + "|" + version + "|" + "|".join(fields)
    checksum = 0
    for ch in body:
        checksum = (checksum * 31 + ord(ch)) % 65521
    return body + "|" + str(checksum)


def screen(fields):
    light, sound, battery, distance, line = fields[:5]
    if distance in ("300", "300.0"):
        distance = "Out of range"
    elif distance != "-":
        distance += " cm"
    cyberpi.console.clear()
    cyberpi.console.println("RobOS  " + (battery + "%" if battery != "-" else "--"))
    cyberpi.console.println("Light " + light + "  S " + sound)
    cyberpi.console.println(distance)
    cyberpi.console.println("Line " + line)


def run():
    version = read(lambda: str(cyberpi.get_firmware_version()))
    if not version or version == "-" or version == "None":
        version = "unknown"
    sequence = 0
    while True:
        fields = sample()
        sequence += 1
        print(frame(version, sequence, fields))
        if sequence % 4 == 1:
            read(screen, fields)
        time.sleep(0.25)


run()
