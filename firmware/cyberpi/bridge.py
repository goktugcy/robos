# /// script
# requires-python = ">=3.10"
# dependencies = ["pyserial==3.5"]
# ///
"""One-way CyberPi USB reader. The only outbound connection is to the RobOS gateway."""

import argparse
import getpass
import http.client
import json
import math
import re
import sys
import time
from urllib.parse import urlsplit

# Wire order is fixed by sensors.py. An unavailable reading is a dash.
FIELDS = {
    "light": [(0, 100)],
    "loudness": [(0, 100)],
    "battery": [(1, 100)],
    "distance": [(5, 300)],
    "line": 4,
    "orientation": [(-90, 90), (-180, 180), (-180, 180)],
    "acceleration": [(-200, 200)] * 3,
    "gyro": [(-500, 500)] * 3,
    "inputs": 7,
    "encoderAngles": [(-2147483647, 2147483647)] * 2,
    "encoderSpeeds": [(-500, 500)] * 2,
}
KEY = re.compile("[a-f0-9]{64}")


def decode(line):
    if len(line) > 512 or not line.startswith(b"ROBOS1|") or not line.endswith(b"\n"):
        return None
    body, _, check = line.rstrip(b"\r\n").rpartition(b"|")
    checksum = 0
    for byte in body:
        checksum = (checksum * 31 + byte) % 65521
    if check != str(checksum).encode() or not body.isascii():
        return None
    parts = body.decode().split("|")
    if len(parts) != 3 + len(FIELDS):
        return None
    _, seq, version, *values = parts
    if not re.fullmatch(r"[1-9][0-9]{0,12}", seq) or not re.fullmatch(
        r"[a-zA-Z0-9.+_-]{1,48}", version
    ):
        return None
    readings = {}
    for (name, bounds), value in zip(FIELDS.items(), values):
        if isinstance(bounds, int):
            if len(value) == bounds and set(value) <= {"0", "1"}:
                readings[name] = [v == "1" for v in value]
            continue
        try:
            nums = [float(n) for n in value.split(",")]
        except ValueError:
            continue
        if len(nums) != len(bounds) or not all(
            math.isfinite(n) and lo <= n <= hi for n, (lo, hi) in zip(nums, bounds)
        ):
            continue
        if name == "distance" and nums[0] == 300:
            readings[name] = "outOfRange"
        else:
            readings[name] = nums[0] if len(nums) == 1 else nums
    return (int(seq), version, readings) if readings else None


class Source:
    def __init__(self, port):
        self.port = port
        self.last = 0
        self.version = None

    def next(self, timeout=3):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            sample = decode(self.port.read_until(b"\n", 513))
            if not sample:
                continue
            seq, version, readings = sample
            if self.version is not None and version != self.version:
                raise SystemExit(
                    "Firmware changed. Check the device / Cihazı kontrol edin."
                )
            if seq < self.last:
                raise SystemExit(
                    "Sequence reset. Check CyberPi / CyberPi yeniden başlatılmış olabilir."
                )
            if seq == self.last:
                continue
            self.last = seq
            self.version = version
            return readings
        return None

    def fresh(self):
        # Drop anything buffered during HTTP, backoff or the interactive prompt.
        # A USB disconnect requires a new explicit port choice, never auto-select.
        try:
            self.port.reset_input_buffer()
            return self.next()
        except OSError:
            raise SystemExit("USB disconnected / USB bağlantısı kesildi.") from None


def origin(value):
    url = urlsplit(value)
    if (
        not value.isascii()
        or any(ord(c) <= 32 for c in value)
        or not url.hostname
        or "@" in url.netloc
        or url.port == 0
        or url.path not in ("", "/")
        or url.query
        or url.fragment
        or "\\" in value
        or not (
            url.scheme == "https"
            or (
                url.scheme == "http"
                and url.hostname in ("127.0.0.1", "::1", "localhost")
            )
        )
    ):
        raise ValueError(
            "Use HTTPS or loopback HTTP / HTTPS veya yerel sunucu kullanın."
        )
    return url


class Gateway:
    def __init__(self, url):
        self.url = url
        self.token = ""
        self.stream = None

    def post(self, path, payload, headers=None):
        # http.client sends only to the selected host. Never follow redirects.
        connection = (
            http.client.HTTPSConnection
            if self.url.scheme == "https"
            else http.client.HTTPConnection
        )
        conn = connection(self.url.hostname, self.url.port, timeout=3)
        try:
            conn.request(
                "POST",
                "/api/v1/gateway/" + path,
                json.dumps(payload, allow_nan=False),
                {
                    "Authorization": "Bearer " + self.token,
                    "Content-Type": "application/json",
                    **(headers or {}),
                },
            )
            response = conn.getresponse()
            if response.status == 401:
                if path == "telemetry":
                    raise ConnectionError()
                raise SystemExit(
                    "Pairing invalid or revoked / Eşleştirme geçersiz veya iptal edildi."
                )
            if response.status in (409, 429) or response.status >= 500:
                raise ConnectionError()
            if response.status not in (200, 201):
                raise SystemExit("Gateway HTTP " + str(response.status))
            result = json.loads(response.read(2048))
            if not isinstance(result, dict):
                raise http.client.HTTPException("Unexpected response")
            return result
        finally:
            conn.close()

    def register(self, ticket, version, capabilities):
        if not KEY.fullmatch(ticket):
            raise SystemExit("Invalid code / Geçersiz kod")
        self.token = ticket
        result = self.post(
            "register",
            {
                "protocolVersion": 1,
                "model": "cyberpi",
                "firmware": version,
                "capabilities": list(capabilities),
            },
        )
        self.token = result.get("token")
        if not isinstance(self.token, str) or not KEY.fullmatch(self.token):
            raise ValueError()
        self.capabilities = set(capabilities)

    def connect(self):
        result = self.post("connect", {"protocolVersion": 1})
        self.stream = result.get("stream")
        if (
            not isinstance(self.stream, str)
            or not re.fullmatch("[0-9a-f-]{36}", self.stream)
            or type(result.get("time")) is not int
        ):
            raise ValueError()
        self.offset = result["time"] - time.monotonic_ns() // 1000000
        self.sequence = 0

    def publish(self, sample):
        payload = {k: v for k, v in sample.items() if k in self.capabilities}
        if not payload:
            return
        self.sequence += 1
        self.post(
            "telemetry",
            payload,
            {
                "X-RobOS-Stream": self.stream,
                "X-RobOS-Time": str(self.offset + time.monotonic_ns() // 1000000),
                "X-RobOS-Sequence": str(self.sequence),
            },
        )


def monitor(source, server):
    while True:
        try:
            if not server.stream:
                server.connect()
                print("Gateway connected / Sunucuya bağlandı")
            sample = source.fresh()
            if sample:
                server.publish(sample)
            else:
                print("No new sample / Yeni ölçüm yok")
        except (OSError, http.client.HTTPException):
            server.stream = None
            print(
                "Gateway unavailable. Retrying / Sunucu bağlantısı yeniden denenecek."
            )
            time.sleep(6)


def main():
    import serial
    from serial.tools.list_ports import comports

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "server", nargs="?", type=origin, help="RobOS origin. Omit to test USB only."
    )
    parser.add_argument(
        "--port", help="Explicit serial port. Omit to select interactively."
    )
    args = parser.parse_args()
    if not sys.stdin.isatty():
        raise SystemExit("Use an interactive terminal / Etkileşimli terminal kullanın.")
    name = args.port
    if not name:
        for item in comports():
            print(item.device)
        name = input("CyberPi USB port / USB bağlantı noktası > ").strip()
    if not name:
        raise SystemExit("No port selected / Port seçilmedi.")
    port = serial.Serial(baudrate=115200, timeout=0.5, exclusive=True)
    # Keep DTR and RTS asserted. Clearing them on open drops DTR before RTS,
    # which pulses EN through the ESP32 auto-reset circuit, restarts CyberPi
    # and stops sensors.py.
    port.dtr = port.rts = True
    port.port = name
    with port:
        source = Source(port)
        print("Waiting for sensors.py / Sensör programı bekleniyor…")
        sample = source.next(25)
        if not sample:
            raise SystemExit(
                "No ROBOS1 data. Run sensors.py on CyberPi / CyberPi'de sensors.py çalıştırın."
            )
        print("CyberPi ·", source.version, "·", json.dumps(sample))
        if not args.server:
            return
        server = Gateway(args.server)
        server.register(
            getpass.getpass("Pairing code / Eşleştirme kodu > ").strip(),
            source.version,
            sample.keys(),
        )
        print("Paired / Eşleşti · Ctrl+C stops the bridge / Ctrl+C köprüyü durdurur")
        monitor(source, server)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except (OSError, ValueError, http.client.HTTPException):
        sys.exit(
            "Check USB, server and pairing / USB bağlantısını, sunucuyu ve eşleştirmeyi kontrol edin."
        )
