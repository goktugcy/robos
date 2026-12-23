# RobOS robot link 2 - mBlock Python, CyberPi, Upload mode.
# The RobOS panel fills in the six settings below. This file contains your Wi-Fi
# password, so keep it private. The invitation works once and expires after 5 minutes.
# From version 22 the panel installs later versions over the link: see launch() below.
WIFI_SSID = ""
WIFI_PASSWORD = ""
SERVER_HOST = ""
SERVER_PORT = 4110
INVITE_ID = ""
INVITE = ""

# A version installed over the link runs inside the program uploaded with mBlock, which
# hands it the settings above. The installed file itself carries none.
try:
    WIFI_SSID, WIFI_PASSWORD, SERVER_HOST, SERVER_PORT, INVITE_ID, INVITE = ROBOS_SETTINGS  # pyright: ignore
    INSTALLED = True
except NameError:
    INSTALLED = False

import gc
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
try:
    import usocket as socket
except ImportError:
    import socket
try:
    import uselect as select
except ImportError:
    import select
try:
    import uhashlib as hashlib
except ImportError:
    import hashlib
try:
    import ubinascii as binascii
except ImportError:
    import binascii
try:
    import uos as os
except ImportError:
    import os
try:
    import machine
except ImportError:
    machine = None
try:
    import _thread
except ImportError:
    _thread = None

LINK = "2"
KEY_FILE = "/flash/robos_link.txt"
VERSION = "24"
# A newer version sent by the server: written to NEW_FILE, then moved to APP_FILE. APP_STATE
# holds its version, SHA-256, state and starts. The state is new until the version first
# reaches the server, then good, or bad once it has failed. Starts counts the starts since
# the version last stayed online for STABLE_MS.
APP_FILE = "/flash/robos_app.py"
NEW_FILE = "/flash/robos_app.new"
APP_STATE = "/flash/robos_app.txt"
MAX_PROGRAM = 65536
# A new version that has not reached the server this long after its start gives way to the
# program uploaded with mBlock, and so does one that restarted the CyberPi MAX_STARTS times
# without staying online for STABLE_MS. Version 22 counted no starts, so a version that
# crashed after its first session restarted the CyberPi over and over.
CONFIRM_MS = 90000
STABLE_MS = 120000
MAX_STARTS = 3
# The robot stops on its own when commands stop, the link goes quiet or button A is pressed.
WATCHDOG_MS = 300
SILENCE_MS = 3000
TELEMETRY_MS = 200
INFO_MS = 5000
# Lines read per loop turn, so a burst of commands cannot hold up reports.
MAX_LINES = 16
# A loop turn makes at most one CyberPi call, so the link is read between any two of them.
# The call goes to the task furthest behind its period: the buttons, the range ahead or
# the next value of the sensor sweep. On a slow loop each still gets its share.
BUTTON_MS = 150
RANGE_MS = 100
IDLE_RANGE_MS = 300
SWEEP_MS = 60
DRIVING_SWEEP_MS = 240
# The loop never sleeps or waits for the link: on MicroPython 1.11 a wait hands the
# interpreter lock to the firmware's prompt, which holds it while it waits for USB input,
# and getting it back takes tens of milliseconds. Sending blocks briefly, which lets the
# ESP32's idle task run.
# Collect garbage while the wheels stand still, so that a collection seldom falls in a drive.
COLLECT_EVERY_MS = 20000
MAX_POWER = 60
STOP_CM = 12
# While the wheels turn, and for a moment after, the CyberPi's shake strength (0 to 100) is
# read. Makeblock counts 20 as shaken; a knock of BUMP_SHAKE or more is reported as a hit.
SHAKE_MS = 120
SHAKE_AFTER_MS = 800
BUMP_SHAKE = 30
BUMP_GAP_MS = 400
HEX = "0123456789abcdef"
# What the screen shows during a session: the link and battery state or a text, both as lines
# from the server, or nothing. A redraw holds up the CyberPi calls for up to seconds, so the
# screen changes only while the wheels stand still, SCREEN_AFTER_MS after they last turned.
SCREENS = ("status", "text", "off")
SCREEN_AFTER_MS = 2000
# The fill light under the robot, on the quad RGB line sensor. Makeblock documents red, green
# and blue. Up to version 18 no call lit it because the sensor's cable had come loose.
LINE_LIGHTS = ("off", "red", "green", "blue")
# Sounds from the panel, from version 23: a preset sound, which plays on while the program
# goes on, or a short tone. Makeblock does not say whether a tone waits until it ends, so
# sounds play only while the wheels stand still.
TONE_S = 0.2
# Makeblock documents that a positive power turns each output shaft counterclockwise,
# so the right wheel needs the opposite sign to roll forward. Confirm with lifted wheels.
LEFT_SIGN = 1
RIGHT_SIGN = -1
CAPS = "light,loudness,battery,distance,line,orientation,acceleration,gyro,inputs,encoderAngles,encoderSpeeds"

if hasattr(time, "ticks_ms"):
    ticks_ms = time.ticks_ms
    ticks_us = time.ticks_us
    ticks_diff = time.ticks_diff
    sleep_ms = time.sleep_ms
else:

    def ticks_ms():
        return int(time.monotonic() * 1000)

    def ticks_us():
        return int(time.monotonic() * 1000000)

    def ticks_diff(a, b):
        return a - b

    def sleep_ms(ms):
        time.sleep(ms / 1000)


class Refused(Exception):
    pass


class Closed(Exception):
    pass


# A new version is installed: the session ends and the CyberPi restarts.
class Restart(Exception):
    pass


# The installed version never reached the server: back to the program uploaded with mBlock.
class Fallback(Exception):
    pass


def sha(data):
    return hashlib.sha256(data).digest()


# MicroPython 1.11 has no hmac module. The padded keys are prepared once per key.
class Signer:
    def __init__(self, key):
        if len(key) > 64:
            key = sha(key)
        key = key + bytes(64 - len(key))
        self.inner = bytes([b ^ 0x36 for b in key])
        self.outer = bytes([b ^ 0x5C for b in key])

    def sign(self, text):
        if type(text) is str:
            text = text.encode()
        return sha(self.outer + sha(self.inner + text))


def hmac(key, text):
    return Signer(key).sign(text)


def hexs(data):
    return binascii.hexlify(data).decode()


def same(a, b):
    if len(a) != len(b):
        return False
    diff = 0
    for x, y in zip(a, b):
        diff |= ord(x) ^ ord(y)
    return diff == 0


def nonce():
    try:
        return hexs(os.urandom(16))
    except (AttributeError, NotImplementedError, OSError):
        import random

        return "".join(["%08x" % random.getrandbits(32) for _ in range(4)])


def number(value, low, high):
    if type(value) in (float, int) and low <= value <= high:
        return str(round(value, 2))
    return "-"


def whole(value, low, high):
    if type(value) in (float, int) and low <= value <= high:
        return str(int(value))
    return "-"


def flag(value):
    if type(value) == bool:
        return "1" if value else "0"
    return "-"


def read(getter, *args):
    try:
        return getter(*args)
    except Exception:
        return "-"


# Text the server accepts in a note: letters, digits and a few marks.
def clean(text, size):
    out = "".join([c if c.isalpha() or c.isdigit() or c in "=:,._%-" else "-" for c in str(text)])
    return out[:size] or "-"


def why(error):
    return clean(type(error).__name__ + ":" + str(error), 32)


def pressed(key):
    return read(cyberpi.controller.is_press, key) is True


# Ultrasonic Sensor 2 has eight blue LEDs, four in each eye. "all" sets both eyes; a number
# from 1 to 8 would set a single LED.
def eyes(level):
    mbuild.ultrasonic2.set_bri(level, "all", 1)


# Makeblock's current documentation names the fill light calls set_led and off_led, older
# release notes set_led_color and close_led. The first one the firmware has is used, and
# the console says which.
def line_light(color):
    sensor = mbuild.quad_rgb_sensor
    if color == "off":
        names, args = ("off_led", "close_led"), (1,)
    else:
        names, args = ("set_led", "set_led_color"), (color, 1)
    for name in names:
        call = getattr(sensor, name, None)
        if call:
            call(*args)
            print("RobOS line", color, name)
            return
    raise AttributeError(names[0])


# The CyberPi's five LEDs, all in one colour.
def paint(rgb):
    global light
    cyberpi.led.on(rgb[0], rgb[1], rgb[2])
    light = rgb


# A colour as six lowercase hex digits, as the server sends it.
def colour(text):
    if len(text) != 6 or [c for c in text if c not in HEX]:
        raise Closed("frame")
    return (int(text[0:2], 16), int(text[2:4], 16), int(text[4:6], 16))


# Up to eight lines of up to 24 printable ASCII characters, separated by "~".
def screen_lines(text):
    lines = text.split("~") if text else []
    if len(lines) > 8:
        raise Closed("frame")
    for line in lines:
        if len(line) > 24 or [c for c in line if not 32 <= ord(c) <= 125 or c == "|"]:
            raise Closed("frame")
    return lines


def whole_number(text, low, high):
    try:
        value = int(text)
    except ValueError:
        raise Closed("frame")
    if not low <= value <= high:
        raise Closed("frame")
    return value


# Redrawing the console takes seconds on the CyberPi and holds up the other CyberPi calls,
# so the screen changes only outside a session. The LEDs show the link state instead: blue
# while connecting, amber offline, then the colour chosen in RobOS, and red after button A.
screen = []
# The screen mode the server chose last, which the program keeps between sessions.
screen_mode = None


def show(*lines):
    global screen
    if list(lines) == screen:
        return
    screen = list(lines)
    try:
        cyberpi.console.clear()
        for line in lines:
            cyberpi.console.println(line)
    except (AttributeError, OSError, RuntimeError, TypeError, ValueError):
        pass
    # Wait here for the drawing rather than inside the next session.
    read(cyberpi.get_bri)


light = None
# The speaker volume last set, so that it is set only when it changes.
volume = None


# Makeblock's preset sound names: lowercase letters and hyphens, such as hello or level-up.
def sound_name(text):
    if not 1 <= len(text) <= 16 or [c for c in text if not ("a" <= c <= "z" or c == "-")]:
        raise Closed("frame")
    return text


def loudness(level):
    global volume
    if volume != level:
        cyberpi.audio.set_vol(level)
        volume = level


def led(r, g, b):
    global light
    if light != (r, g, b):
        light = (r, g, b)
        read(cyberpi.led.on, r, g, b)


# Each motor call goes over the mBot2 bus and takes tens of milliseconds, so the wheels
# are told only when the power changes.
class Wheels:
    def __init__(self):
        self.left = self.right = 0
        self.spent = 0

    def timed(self, start):
        self.spent += ticks_diff(ticks_ms(), start)

    # Commands stop only moving wheels. Session ends and failures always stop.
    def stop(self, always=True):
        if not always and not self.left and not self.right:
            return
        start = ticks_ms()
        self.left = self.right = 0
        try:
            mbot2.EM_stop("all")
        except Exception:
            read(mbot2.drive_power, 0, 0)
        self.timed(start)

    def run(self, left, right):
        if (left, right) == (self.left, self.right):
            return
        start = ticks_ms()
        try:
            mbot2.drive_power(LEFT_SIGN * left, RIGHT_SIGN * right)
            self.left, self.right = left, right
        except Exception as error:
            self.stop()
            raise Closed("motor " + why(error))
        self.timed(start)


# Wire order of the eleven groups, shared with sensors.py and the server. Every reader is a
# single CyberPi call, and groups with several values are read one value at a time.
GROUPS = (
    ("light", "", (lambda: number(cyberpi.get_bri(), 0, 100),)),
    ("loudness", "", (lambda: number(cyberpi.get_loudness("maximum"), 0, 100),)),
    # The battery API can also return zero without a shield.
    ("battery", "", (lambda: number(cyberpi.get_battery(), 1, 100),)),
    ("distance", "", (None,)),
    ("line", "", tuple([(lambda c=c: flag(mbuild.quad_rgb_sensor.is_line(c, 1))) for c in ("L2", "L1", "R1", "R2")])),
    (
        "orientation",
        ",",
        (
            lambda: number(cyberpi.get_pitch(), -90, 90),
            lambda: number(cyberpi.get_roll(), -180, 180),
            lambda: number(cyberpi.get_yaw(), -180, 180),
        ),
    ),
    ("acceleration", ",", tuple([(lambda a=a: number(cyberpi.get_acc(a), -200, 200)) for a in ("x", "y", "z")])),
    ("gyro", ",", tuple([(lambda a=a: number(cyberpi.get_gyro(a), -500, 500)) for a in ("x", "y", "z")])),
    (
        "inputs",
        "",
        tuple(
            [
                (lambda k=k: flag(cyberpi.controller.is_press(k)))
                for k in ("a", "b", "up", "down", "left", "right", "middle")
            ]
        ),
    ),
    ("encoderAngles", ",", tuple([(lambda p=p: whole(mbot2.EM_get_angle(p), -2147483647, 2147483647)) for p in (1, 2)])),
    ("encoderSpeeds", ",", tuple([(lambda p=p: number(mbot2.EM_get_speed(p), -500, 500)) for p in (1, 2)])),
)


class Sensors:
    def __init__(self):
        self.parts = [["-"] * len(group[2]) for group in GROUPS]
        # The battery first, so the panel knows it soon after the start.
        self.jobs = [(2, 0)] + [(g, p) for g in range(len(GROUPS)) for p in range(len(GROUPS[g][2])) if g != 2]
        self.turn = 0
        self.distance = None
        # Makeblock's API notes that the quad RGB sensor sets its fill lights itself when it
        # senses, so a line reading would undo the colour chosen in RobOS. The line is read
        # only while the fill light is off.
        self.lined = True

    # A group with a missing value is sent as missing.
    def values(self):
        return ["-" if "-" in parts else GROUPS[g][1].join(parts) for g, parts in enumerate(self.parts)]

    def range(self):
        text = number(read(lambda: mbuild.ultrasonic2.get(1)), 5, 300)
        self.distance = float(text) if text != "-" and float(text) < 300 else None
        self.parts[3][0] = text

    def near(self):
        return self.distance is not None and self.distance <= STOP_CM

    # Reads the next value and returns its group name.
    def tick(self):
        while True:
            g, p = self.jobs[self.turn]
            self.turn = (self.turn + 1) % len(self.jobs)
            if self.lined or GROUPS[g][0] != "line":
                break
            self.parts[g][p] = "-"
        reader = GROUPS[g][2][p]
        if reader:
            self.parts[g][p] = read(reader)
        else:
            self.range()
        return GROUPS[g][0]

    def battery(self):
        return self.parts[2][0]


# Time spent reading and sending is added up for the note.
class Link:
    def __init__(self, sock):
        self.sock = sock
        self.buf = b""
        self.rx = 0
        self.tx = 0
        # Set by the handshake: the link key and the session's nonces, which sign an update.
        self.signer = None
        self.nonces = ""
        self.poller = select.poll()
        self.poller.register(sock, select.POLLIN)

    def send(self, text):
        start = ticks_ms()
        data = (text + "\n").encode()
        while data:
            sent = self.sock.send(data)
            if not sent:
                raise Closed("send")
            data = data[sent:]
        self.tx += ticks_diff(ticks_ms(), start)

    # The next whole line, or None when none has arrived. Only the handshake waits.
    def line(self, wait_ms=0):
        while True:
            cut = self.buf.find(b"\n")
            if cut >= 0:
                line = self.buf[:cut]
                self.buf = self.buf[cut + 1 :]
                return line.decode().strip()
            if len(self.buf) > 1024:
                raise Closed("long")
            start = ticks_ms()
            try:
                if not self.poller.poll(wait_ms):
                    return None
                chunk = self.sock.recv(1024)
            finally:
                self.rx += ticks_diff(ticks_ms(), start)
            if not chunk:
                raise Closed("closed")
            self.buf += chunk
            wait_ms = 0

    def expect(self, tag, count):
        start = ticks_ms()
        while ticks_diff(ticks_ms(), start) < 5000:
            line = self.line(100)
            if line is None:
                continue
            parts = line.split("|")
            if parts[0] == "NO":
                raise Refused(parts[1] if len(parts) > 1 else "denied")
            if parts[0] != tag or len(parts) != count:
                raise Closed("handshake")
            return parts[1:]
        raise Closed("timeout")


def stored():
    try:
        with open(KEY_FILE) as f:
            parts = f.read().split()
        if len(parts) == 2 and len(parts[1]) == 64:
            return parts[0], binascii.unhexlify(parts[1])
    except (OSError, ValueError):
        pass
    return None, None


def save(robot, key):
    with open(KEY_FILE, "w") as f:
        f.write(robot + "\n" + hexs(key) + "\n")


# Both sides prove the shared key with fresh nonces. The invitation token itself is never sent.
# This is the only place the program computes HMAC-SHA256: on the CyberPi one took a large
# part of a loop turn, too slow for every frame. Later frames carry only a sequence number
# and ride on this authenticated connection.
def handshake(link, firmware):
    robot, key = stored()
    enroll = bool(INVITE_ID) and robot != INVITE_ID
    if enroll:
        robot = INVITE_ID
        secret = sha(INVITE.encode())
    elif not key:
        raise Refused("unpaired")
    dn = nonce()
    link.send("|".join(["ENROLL" if enroll else "HELLO", LINK, robot, dn, firmware, CAPS]))
    sn = link.expect("CHAL", 2)[0]
    if len(sn) != 32:
        raise Closed("handshake")
    if enroll:
        proof = hexs(hmac(secret, "enroll|" + sn + "|" + dn))
        key = hmac(secret, "key|" + sn + "|" + dn)
    else:
        proof = hexs(hmac(key, "auth|" + sn + "|" + dn))
    link.send("PROOF|" + proof)
    got = link.expect("OK", 3)
    signer = Signer(key)
    if got[0] != robot or not same(got[1], hexs(signer.sign("ready|" + sn + "|" + dn))):
        raise Closed("server")
    if enroll:
        save(robot, key)
    link.signer = signer
    link.nonces = sn + "|" + dn


def clamp(value):
    return max(-MAX_POWER, min(MAX_POWER, value))


def remove(path):
    try:
        os.remove(path)
    except OSError:
        pass


# The installed version's [version, sha256, state, starts], or None. Versions 22 and 23
# wrote no starts.
def installed():
    try:
        with open(APP_STATE) as f:
            parts = f.read().split()
        if len(parts) == 3:
            parts.append("0")
        if len(parts) == 4 and parts[0].isdigit() and len(parts[1]) == 64 and parts[3].isdigit():
            return parts[:3] + [int(parts[3])]
    except (OSError, ValueError):
        pass
    return None


def mark(version, digest, state, starts=0):
    with open(APP_STATE, "w") as f:
        f.write(" ".join([version, digest, state, str(starts)]) + "\n")


# A newer version of this program, which the server sends in parts after the robot has
# checked its version, size and SHA-256 against the link key. The parts are written beside
# the running program, which stays until the file is whole and its digest matches.
class Update:
    def __init__(self, version, size, digest):
        self.version = version
        self.size = size
        self.digest = digest
        self.got = 0
        self.hash = hashlib.sha256()
        self.file = open(NEW_FILE, "wb")

    # True once the last part is written.
    def add(self, offset, text):
        if offset != self.got:
            raise ValueError("offset")
        try:
            data = binascii.a2b_base64(text)
        except ValueError:
            raise ValueError("part")
        if not data or self.got + len(data) > self.size:
            raise ValueError("size")
        self.file.write(data)
        self.hash.update(data)
        self.got += len(data)
        return self.got == self.size

    def finish(self):
        self.close()
        if hexs(self.hash.digest()) != self.digest:
            raise ValueError("digest")
        remove(APP_FILE)
        os.rename(NEW_FILE, APP_FILE)
        mark(self.version, self.digest, "new")

    def close(self):
        if self.file:
            self.file.close()
            self.file = None

    def drop(self):
        self.close()
        remove(NEW_FILE)


# Why the robot refused an update, or None. The MAC binds it to this session.
def refuse(link, version, size, digest, mac):
    text = "|".join(["update", version, size, digest, link.nonces])
    if not link.signer or len(mac) != 64 or not same(mac, hexs(link.signer.sign(text))):
        return "denied"
    if not version.isdigit() or int(version) <= int(VERSION):
        return "version"
    if not size.isdigit() or not 0 < int(size) <= MAX_PROGRAM:
        return "size"
    if len(digest) != 64 or [c for c in digest if c not in HEX]:
        return "digest"
    return None


class Driver:
    def __init__(self, link, wheels, sensors, now):
        self.link = link
        self.wheels = wheels
        self.sensors = sensors
        self.inbound = 0
        self.outbound = 0
        self.ack = 0
        self.deadline = None
        self.forward = False
        self.state = "ok"
        self.latched = False
        self.heard = now
        self.report = now
        self.info = now + INFO_MS
        self.last = now
        self.gap = 0
        # The newest drive or stop command, applied as soon as the waiting lines are read.
        self.pending = None
        # When each chore last ran. The first turns check the buttons, then the range.
        self.button = now - 2 * BUTTON_MS
        self.ranged = now - IDLE_RANGE_MS
        self.swept = now
        self.shaken = now
        # Light calls still to make, one per turn, and the LED colour chosen in RobOS. The
        # LEDs stay green until the server sends it.
        self.todo = []
        self.colour = (0, 40, 0)
        # The screen to draw once the wheels stand still.
        self.drawing = None
        # The speaker calls still to make, one per turn while the wheels stand still.
        self.voice = []
        # When the wheels last turned and with what power, for the hits and the screen.
        self.moved = now - SCREEN_AFTER_MS
        self.power = 0
        self.bumped = now - BUMP_GAP_MS
        self.peak = 0
        self.calls = 0
        self.slowest = 0
        self.turns = 0
        self.window = now
        self.collected = now
        # A new version being received. The wheels stay still until it is done.
        self.update = None
        # When this installed version will have stayed online for STABLE_MS.
        self.settle = now + STABLE_MS if settle_due else None

    def halt(self, state):
        # Stopping in front of an obstacle while driving forward is a hit for the panel.
        if state == "obstacle" and self.wheels.left + self.wheels.right > 0:
            self.hit("obstacle", max(abs(self.wheels.left), abs(self.wheels.right)), 0)
        self.wheels.stop(False)
        self.deadline = None
        self.forward = False
        self.state = state

    def handle(self, line, now):
        parts = line.split("|")
        try:
            seq = int(parts[1])
        except (IndexError, ValueError):
            raise Closed("frame")
        if seq <= self.inbound:
            raise Closed("replay")
        self.inbound = seq
        self.heard = now
        self.ack = seq
        kind = parts[0]
        if kind == "D" and len(parts) == 5:
            left, right, ttl = clamp(int(parts[2])), clamp(int(parts[3])), int(parts[4])
            self.pending = (left, right, now + max(0, min(ttl, WATCHDOG_MS)))
        elif kind == "S" and len(parts) == 2:
            self.pending = (0, 0, now)
        elif kind == "P" and len(parts) == 2:
            # Answer at once so the server can measure the round trip.
            self.report = now
        elif kind == "L" and len(parts) == 5 and parts[4] in LINE_LIGHTS:
            level, fill = whole_number(parts[2], 0, 100), parts[4]
            self.colour = colour(parts[3])
            self.sensors.lined = fill == "off"
            self.todo = [lambda: eyes(level), lambda: line_light(fill), self.glow]
        elif kind == "W" and len(parts) == 4 and parts[2] in SCREENS:
            self.drawing = (parts[2], screen_lines(parts[3]))
        elif kind == "A" and len(parts) == 5 and parts[2] in ("sound", "tone"):
            self.sound(parts[2], parts[3], whole_number(parts[4], 1, 100))
        elif kind == "U" and len(parts) == 6:
            self.begin(parts[2], parts[3], parts[4], parts[5])
        elif kind == "F" and len(parts) == 4:
            # Parts still on their way after a failed update are dropped.
            if self.update:
                self.part(parts[2], parts[3])
        else:
            raise Closed("frame")

    # A newer sound replaces one still waiting.
    def sound(self, kind, value, level):
        if kind == "tone":
            hz = whole_number(value, 20, 5000)
            play = lambda: cyberpi.audio.play_tone(hz, TONE_S)
        else:
            name = sound_name(value)
            play = lambda: cyberpi.audio.play(name)
        self.voice = [lambda: loudness(level), play]

    def begin(self, version, size, digest, mac):
        self.pending = None
        self.halt("ok")
        self.end()
        reason = refuse(self.link, version, size, digest, mac)
        if not reason:
            try:
                self.update = Update(version, int(size), digest)
            except OSError:
                reason = "storage"
        if reason:
            print("RobOS update refused", reason)
            self.frame(["U", "failed", reason])
            return
        print("RobOS update to v" + version, size, "bytes")
        self.frame(["U", "ready", "0"])

    # Each part is acknowledged, so the server sends only a few ahead.
    def part(self, offset, text):
        update = self.update
        try:
            done = update.add(whole_number(offset, 0, MAX_PROGRAM), text)
            if done:
                update.finish()
        except Closed:
            raise
        except Exception as error:
            update.drop()
            self.update = None
            reason = str(error)
            if reason not in ("offset", "size", "digest", "part"):
                reason = "storage" if isinstance(error, OSError) else "part"
            print("RobOS update failed", reason, why(error))
            self.frame(["U", "failed", reason])
            return
        if not done:
            self.frame(["U", "got", str(update.got)])
            return
        self.update = None
        print("RobOS update to v" + update.version, "stored")
        self.frame(["U", "done", update.version])
        raise Restart(update.version)

    # An unfinished update is dropped when the session ends.
    def end(self):
        if self.update:
            self.update.drop()
            self.update = None

    # Older commands from the same burst are dropped, never replayed.
    def apply(self, now):
        if self.pending is None:
            return
        left, right, deadline = self.pending
        self.pending = None
        if self.latched or self.update or (not left and not right):
            self.halt("ok")
        elif left + right > 0 and self.sensors.near():
            self.halt("obstacle")
        elif ticks_diff(now, deadline) >= 0:
            self.halt("watchdog")
        else:
            self.wheels.run(left, right)
            self.deadline = deadline
            self.forward = left + right > 0
            self.state = "ok"

    def send_report(self, now):
        self.report = now + TELEMETRY_MS
        self.frame(
            ["T"]
            + self.sensors.values()
            + [
                str(self.wheels.left) + "," + str(self.wheels.right),
                "latch" if self.latched else self.state,
                str(self.ack),
            ]
        )

    def hit(self, kind, power, shake):
        self.frame(["H", kind, str(min(100, int(power))), str(min(100, max(0, int(shake))))])

    def frame(self, parts):
        self.outbound += 1
        self.link.send("|".join([parts[0], str(self.outbound)] + parts[1:]))

    # Reads every waiting line without blocking and applies the newest command at once.
    def service(self):
        line = self.link.line()
        count = 0
        while line is not None:
            self.handle(line, ticks_ms())
            count += 1
            line = self.link.line() if count < MAX_LINES else None
        self.apply(ticks_ms())

    # One loop turn: safety checks and reports, then a single CyberPi call.
    def step(self, now):
        self.gap = max(self.gap, ticks_diff(now, self.last))
        self.last = now
        self.apply(now)
        if self.wheels.left or self.wheels.right:
            self.moved = now
            self.power = max(abs(self.wheels.left), abs(self.wheels.right))
        if self.deadline is not None and ticks_diff(now, self.deadline) >= 0:
            self.halt("watchdog")
        if ticks_diff(now, self.heard) > SILENCE_MS:
            raise Closed("silent")
        if self.settle is not None and ticks_diff(now, self.settle) >= 0:
            self.settle = None
            settle()
        if ticks_diff(now, self.report) >= 0:
            self.send_report(now)
        elif ticks_diff(now, self.info) >= 0:
            self.send_info(now)
        elif self.deadline is None and ticks_diff(now, self.collected) >= COLLECT_EVERY_MS:
            collect()
            self.collected = ticks_ms()
            return
        self.chore(now)

    # Light calls come first, except while driving forward, when the range ahead must not
    # wait. Otherwise the task furthest behind its period, measured in periods. The range
    # ahead counts more while driving forward and the sweep less while the wheels turn. The
    # shake strength is read only around motion.
    def next_chore(self, now):
        if self.todo and not self.forward:
            return "lights"
        driving = self.deadline is not None
        if self.voice and not driving:
            return "sound"
        if self.drawing and not driving and ticks_diff(now, self.moved) >= SCREEN_AFTER_MS:
            return "screen"
        tasks = [
            ("button", self.button, BUTTON_MS),
            ("range", self.ranged, RANGE_MS if self.forward else IDLE_RANGE_MS),
            ("sweep", self.swept, DRIVING_SWEEP_MS if driving else SWEEP_MS),
        ]
        if driving or ticks_diff(now, self.moved) < SHAKE_AFTER_MS:
            tasks.append(("shake", self.shaken, SHAKE_MS))
        best, most = "sweep", -1.0
        for name, last, period in tasks:
            behind = ticks_diff(now, last) / period
            if (behind >= 1 or name == "sweep") and behind > most:
                best, most = name, behind
        return best

    def chore(self, now):
        start = ticks_ms()
        self.turns += 1
        name = self.next_chore(now)
        if name == "button":
            self.button = now
            self.buttons()
        elif name == "range":
            self.ranged = now
            self.sensors.range()
            if self.forward and self.sensors.near():
                self.halt("obstacle")
        elif name == "lights":
            job = self.todo.pop(0)
            try:
                job()
            except Exception as error:
                print("RobOS light", why(error))
        elif name == "shake":
            self.shaken = now
            self.shake(now)
        elif name == "sound":
            job = self.voice.pop(0)
            try:
                job()
            except Exception as error:
                self.voice = []
                print("RobOS sound", why(error))
        elif name == "screen":
            self.draw()
        else:
            self.swept = now
            self.sensors.tick()
        took = ticks_diff(ticks_ms(), start)
        self.calls += took
        self.slowest = max(self.slowest, took)

    # show() waits until the CyberPi has drawn, so the console line gives the real cost.
    def draw(self):
        global screen_mode
        start = ticks_ms()
        screen_mode, lines = self.drawing
        self.drawing = None
        show(*lines)
        print("RobOS screen", screen_mode, ticks_diff(ticks_ms(), start), "ms")

    # A knock while driving or just after: hitting something, or something hitting the robot.
    def shake(self, now):
        # Inside a lambda, so a firmware without the call only loses the hits.
        value = read(lambda: cyberpi.get_shakeval())
        if type(value) not in (int, float):
            return
        self.peak = max(self.peak, int(value))
        if value >= BUMP_SHAKE and ticks_diff(now, self.bumped) >= BUMP_GAP_MS:
            self.bumped = now
            self.hit("bump", self.power, value)

    # The LEDs take the colour from RobOS, unless button A has stopped the robot: they stay
    # red until B.
    def glow(self):
        if not self.latched:
            paint(self.colour)

    def buttons(self):
        if not self.latched and pressed("a"):
            self.latched = True
            self.halt("ok")
            led(40, 0, 0)
        elif self.latched and pressed("b"):
            self.latched = False
            led(*self.colour)

    # A note for the panel, about the window since the previous one: seconds since the
    # program started, why the previous session ended, loop turns, the strongest shake, the
    # longest turn, the window's length, and the milliseconds spent reading the link,
    # sending, in CyberPi calls (and the slowest one) and in motor calls. The rest of the
    # window went to this program's own work or to other threads and tasks.
    def send_info(self, now):
        self.info = now + INFO_MS
        note = "v%s up=%d last=%s n=%d sh=%d gap=%d win=%d rx=%d tx=%d io=%d max=%d mo=%d" % (
            VERSION,
            ticks_diff(now, STARTED) // 1000,
            last[:16],
            self.turns,
            self.peak,
            self.gap,
            ticks_diff(now, self.window),
            self.link.rx,
            self.link.tx,
            self.calls,
            self.slowest,
            self.wheels.spent,
        )
        # Also on the USB console, for a robot on the cable.
        print("RobOS", note)
        self.frame(["I", note[:96]])
        self.window = ticks_ms()
        self.gap = 0
        self.peak = 0
        self.turns = 0
        self.calls = 0
        self.slowest = 0
        self.wheels.spent = 0
        self.link.rx = 0
        self.link.tx = 0


def session(link, wheels, sensors):
    driver = Driver(link, wheels, sensors, ticks_ms())
    # Report at once, before any CyberPi call, so the server sees the session start.
    driver.send_report(ticks_ms())
    # The first note follows soon, so the panel learns why the previous session ended.
    driver.info = ticks_ms() + 1000
    led(0, 40, 0)
    try:
        while True:
            driver.service()
            driver.step(ticks_ms())
    finally:
        driver.end()


# In status mode the screen says when the link is down. The drawing holds up the reconnect,
# which waits a second or more anyway.
def offline(reason):
    if screen_mode == "status":
        show("RobOS offline", reason, SERVER_HOST)


def wifi():
    net = cyberpi.wifi
    online = getattr(net, "is_connect", None) or net.is_connected
    if online():
        return
    show("RobOS", "Wi-Fi", WIFI_SSID)
    net.connect(WIFI_SSID, WIFI_PASSWORD)
    start = ticks_ms()
    while not online():
        if ticks_diff(ticks_ms(), start) > 20000:
            raise Closed("wifi")
        sleep_ms(250)


def version():
    text = str(read(cyberpi.get_firmware_version))
    clean = "".join([c for c in text if c.isalpha() or c.isdigit() or c in "._+-"])
    return ("robot" + VERSION + "-" + clean)[:48]


STARTED = ticks_ms()


# One collection takes about 90 ms on the CyberPi's large heap. The program collects while
# the wheels stand still, and otherwise only when memory runs out, as MicroPython does by
# default, even if the firmware has set a threshold.
def collect():
    gc.collect()


def memory():
    read(gc.threshold, -1)
    collect()
# Why the previous session ended, sent to the panel in the next one.
last = "none"


# A busy loop of about ms milliseconds that never calls out. Returns the milliseconds taken
# from it in pauses of over 1 ms, the longest pause and the loop count. An idle CyberPi
# should take almost nothing.
def spin(ms):
    start = last = ticks_us()
    stolen = worst = turns = 0
    while ticks_diff(last, start) < ms * 1000:
        now = ticks_us()
        pause = ticks_diff(now, last)
        if pause > 1000:
            stolen += pause
            worst = max(worst, pause)
        last = now
        turns += 1
    return stolen // 1000, worst // 1000, turns


# Version 21: what this firmware offers to keep the Wi-Fi radio awake. The CyberPi's ESP32
# sleeps between the access point's beacons, so each packet to the robot can wait for it
# to wake. The check only lists names and changes nothing. It looks at the network module
# only if the firmware has loaded it already, since a first import can set up Wi-Fi again.
def radio():
    import sys

    def names(thing, words=()):
        found = [n for n in dir(thing) if not n.startswith("_")]
        if words:
            found = [n for n in found if [w for w in words if w in n.lower()]]
        return ",".join(sorted(found)) or "-"

    net = sys.modules.get("network")
    return "network=%s wlan=%s wifi=%s board=%s" % (
        names(net) if net else "-",
        names(net.WLAN) if net and hasattr(net, "WLAN") else "-",
        names(cyberpi.wifi),
        names(cyberpi, ("wifi", "ble", "blue", "net", "radio", "power", "sleep")),
    )


# Average microseconds of one call of job, over `times` calls.
def timed(job, times=5):
    start = ticks_us()
    for _ in range(times):
        job()
    return ticks_diff(ticks_us(), start) // times


# One line on the USB console at start: the clock, free memory, the milliseconds a busy loop
# lost in half a second and its turns, which show how fast the interpreter runs, and the cost of one SHA-256, one HMAC and one hand-off of the
# interpreter lock, which on MicroPython 1.11 an uncontended lock makes.
def check():
    data = b"T|1|" + b"0" * 96
    signer = Signer(b"k" * 32)
    lock = _thread.allocate_lock() if _thread else None

    def handoff():
        lock.acquire()
        lock.release()

    stolen, _, turns = spin(500)

    print(
        "RobOS check v%s mhz=%s free=%s lost=%d spin=%d sha=%dus hmac=%dus lock=%sus"
        % (
            VERSION,
            read(lambda: machine.freq() // 1000000),
            read(lambda: gc.mem_free() // 1024),
            stolen,
            turns,
            timed(lambda: sha(data)),
            timed(lambda: signer.sign(data)),
            timed(handoff) if lock else "-",
        )
    )


# The first session of a newly installed version shows that it works, and a session of
# STABLE_MS that it runs steadily: its starts are counted afresh.
def confirm(stable=False):
    app = installed()
    if not app or app[0] != VERSION:
        return
    starts = 0 if stable else app[3]
    if app[2] != "good" or starts != app[3]:
        mark(app[0], app[1], "good", starts)
        print("RobOS installed v" + VERSION, "stable" if stable else "confirmed")


# Set by run() while this installed version has yet to stay online for STABLE_MS.
settle_due = False


def settle():
    global settle_due
    settle_due = False
    confirm(True)


# After an update: give the last frame time to leave, then start again. The program uploaded
# with mBlock runs first and starts the new version.
def reboot():
    sleep_ms(1000)
    if machine:
        machine.reset()


def run():
    global last, settle_due
    app = installed() if INSTALLED else None
    mine = bool(app) and app[0] == VERSION
    trial = mine and app[2] == "new"
    settle_due = mine and app[3] > 0
    wheels = Wheels()
    wheels.stop()
    memory()
    # Both of the ultrasonic sensor's eyes light up when the CyberPi reaches the sensor. The
    # server then sends the brightness saved in RobOS.
    read(eyes, 100)
    sensors = Sensors()
    firmware = version()
    delay = 1000
    check()
    print("RobOS radio", read(radio))
    show("RobOS link " + VERSION, SERVER_HOST, "LEDs: RobOS colour", "A stop, B release")
    while True:
        if trial and ticks_diff(ticks_ms(), STARTED) > CONFIRM_MS:
            raise Fallback("offline")
        wheels.stop()
        sock = None
        restart = False
        try:
            wifi()
            led(0, 0, 40)
            sock = socket.socket()
            sock.settimeout(5)
            sock.connect(socket.getaddrinfo(SERVER_HOST, SERVER_PORT)[0][-1])
            link = Link(sock)
            handshake(link, firmware)
            print("RobOS online", SERVER_HOST)
            if trial:
                confirm()
                trial = False
            delay = 1000
            session(link, wheels, sensors)
        except Restart as new:
            led(0, 0, 40)
            show("RobOS", "Updated to v" + str(new), "Restarting")
            restart = True
        except Refused as reason:
            led(40, 0, 0)
            show("RobOS", "Not paired", str(reason), "Pair again in RobOS")
            delay = 10000
        except Exception as error:
            # Any other failure, including a fault in this program, ends only the session.
            last = clean(str(error), 32) if type(error) is Closed else why(error)
            print("RobOS offline", last)
            led(30, 20, 0)
            offline(last)
        finally:
            wheels.stop()
            if sock:
                try:
                    sock.close()
                except OSError:
                    pass
        if restart:
            reboot()
        sleep_ms(delay)
        delay = min(delay * 2, 10000)


# The program uploaded with mBlock starts a newer installed version if there is one, with
# its own settings, and counts the start. The version is marked bad, and this program runs
# instead until the panel sends another, when it fails to start, does not reach the server
# within CONFIRM_MS of its first start, or has restarted the CyberPi MAX_STARTS times without
# staying online for STABLE_MS. The reason goes to the panel in the first note.
def launch():
    global last
    app = installed()
    if not app or int(app[0]) <= int(VERSION):
        return
    number, digest, state, starts = app
    if state not in ("new", "good"):
        return
    if starts >= MAX_STARTS:
        print("RobOS installed v" + number, "restarted", starts, "times")
        mark(number, digest, "bad", starts)
        last = "app" + number + "-crashed"
        return
    try:
        with open(APP_FILE, "rb") as f:
            data = f.read()
        if hexs(sha(data)) != digest:
            raise ValueError("digest")
        mark(number, digest, state, starts + 1)
        print("RobOS starting installed v" + number, "start", starts + 1)
        text = data.decode()
        data = None
        collect()
        settings = (WIFI_SSID, WIFI_PASSWORD, SERVER_HOST, SERVER_PORT, INVITE_ID, INVITE)
        exec(text, {"__name__": "robos_app", "ROBOS_SETTINGS": settings})
    except Exception as error:
        # The installed program defines its own Fallback class.
        offline = type(error).__name__ == "Fallback"
        print("RobOS installed v" + number, "failed", why(error))
        mark(number, digest, "bad", starts + 1)
        last = "app" + number + ("-offline" if offline else "-error")


# Started directly, not from cyberpi.event.start: on firmware 44.01.011 that start crashed
# the CyberPi at boot with "Cache disabled but cached memory region accessed".
# Version 10 ran the loop as a micropython.schedule callback, so that the interpreter would
# not switch threads within it. That did not speed the loop up, and it may have kept mBlock
# from uploading: an upload runs short scripts through the interpreter, and Ctrl-C cannot
# reach a scheduled callback.
# The uploaded program starts an installed version from here rather than from a function,
# so that version runs as few calls deep as possible.
if not getattr(cyberpi, "ROBOS_TEST", False):
    if not INSTALLED:
        launch()
    run()
