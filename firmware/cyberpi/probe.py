# RobOS runtime probe - Upload with mBlock Python, CyberPi, Upload mode.
# Read-only: lists modules and APIs, times sensor getters and echoes USB input.
# It never calls a motor, LED, audio or Wi-Fi connect function.
import gc
import sys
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

MODULES = (
    "socket", "usocket", "ssl", "ussl", "urequests", "requests", "hashlib",
    "uhashlib", "hmac", "binascii", "ubinascii", "select", "uselect", "json",
    "ujson", "struct", "os", "_thread", "random", "micropython", "cryptolib",
    "ucryptolib", "uwebsocket", "umqtt.simple", "machine", "event",
)


def now():
    try:
        return time.ticks_ms()
    except AttributeError:
        return int(cyberpi.timer.get() * 1000)


def since(start):
    try:
        return time.ticks_diff(time.ticks_ms(), start)
    except AttributeError:
        return now() - start


def out(*parts):
    print("PROBE|" + "|".join([str(p) for p in parts]))


def names(obj):
    if obj is None:
        return "missing"
    try:
        return ",".join([n for n in dir(obj) if not n.startswith("_")])
    except Exception as e:
        return "error:" + type(e).__name__


def modules():
    found = []
    for name in MODULES:
        try:
            __import__(name)
            found.append(name + ":ok")
        except Exception as e:
            found.append(name + ":" + type(e).__name__)
    return " ".join(found)


def module(name):
    try:
        return __import__(name)
    except Exception:
        return None


def timed(label, fn, rounds=5):
    start = now()
    status = "ok"
    for _ in range(rounds):
        try:
            fn()
        except Exception as e:
            status = type(e).__name__
    return label + "=" + str(since(start) // rounds) + "ms:" + status


def timings():
    return " ".join(
        [
            timed("bri", lambda: cyberpi.get_bri()),
            timed("loud", lambda: cyberpi.get_loudness("maximum")),
            timed("battery", lambda: cyberpi.get_battery()),
            timed("ultrasonic", lambda: mbuild.ultrasonic2.get(1)),
            timed("line1", lambda: mbuild.quad_rgb_sensor.is_line("L1", 1)),
            timed("pitch", lambda: cyberpi.get_pitch()),
            timed("acc", lambda: cyberpi.get_acc("x")),
            timed("gyro", lambda: cyberpi.get_gyro("x")),
            timed("press", lambda: cyberpi.controller.is_press("a")),
            timed("angle", lambda: mbot2.EM_get_angle(1)),
            timed("speed", lambda: mbot2.EM_get_speed(1)),
            timed("print", lambda: print("PROBE|t")),
        ]
    )


def digest():
    lib = module("hashlib") or module("uhashlib")
    if lib is None:
        return "none"
    try:
        h = lib.sha256(b"abc").digest()
        return "".join(["%02x" % b for b in h])[:16]
    except Exception as e:
        return "error:" + type(e).__name__


def report():
    out("version", str(sys.implementation), sys.platform, sys.version)
    out("modules", modules())
    out("cyberpi", names(cyberpi))
    for name in ("wifi", "wifi_broadcast", "upload_broadcast", "mesh_broadcast", "cloud", "timer", "controller"):
        out("cyberpi." + name, names(getattr(cyberpi, name, None)))
    out("mbot2", names(mbot2))
    for name in ("socket", "usocket", "ssl", "ussl", "select", "uselect", "_thread", "time"):
        out("mod." + name, names(module(name)))
    out("sha256(abc)", digest(), "expect ba7816bf8f01cfea")
    gc.collect()
    out("memory", "free=" + str(gc.mem_free()), "alloc=" + str(gc.mem_alloc()))
    os = module("os")
    if os:
        try:
            out("files", ",".join(os.listdir("/")))
        except Exception as e:
            out("files", type(e).__name__)
    try:
        out("wifi", cyberpi.wifi.is_connect())
    except Exception as e:
        out("wifi", type(e).__name__)
    out("timings", timings())


def poller():
    lib = module("select") or module("uselect")
    if lib is None:
        out("stdin", "no select")
        return None
    try:
        p = lib.poll()
        p.register(sys.stdin, lib.POLLIN)
        return p
    except Exception as e:
        out("stdin", "poll " + type(e).__name__, str(e))
        return None


def run():
    cyberpi.console.clear()
    cyberpi.console.println("RobOS probe")
    cyberpi.console.println("Keep USB on")
    poll = poller()
    received = 0
    last = None
    while True:
        if last is None or since(last) > 15000:
            report()
            out("stdin received", received)
            last = now()
        if poll is None:
            time.sleep(0.2)
            continue
        if poll.poll(100):
            line = sys.stdin.readline()
            received += 1
            out("stdin", received, repr(line)[:80])
            cyberpi.console.println("RX " + str(received))


run()
