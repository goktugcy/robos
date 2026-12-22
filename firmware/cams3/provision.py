"""Interactive local USB configuration. This program does not upload firmware."""
import getpass
import json
from pathlib import Path
import re
import ssl
import sys
import time
from urllib.parse import urlsplit

import serial


def config():
    origin = input("Private HTTPS origin > ").strip().rstrip("/")
    url = urlsplit(origin)
    if (url.scheme != "https" or not url.hostname or "@" in url.netloc or url.port == 0
            or url.query or url.fragment or url.path or not origin.isascii()
            or any(ch.isspace() for ch in origin)):
        raise ValueError("Expected an HTTPS origin only")
    ca = Path(input("PEM root certificate path > ").strip()).expanduser().read_text().strip() + "\n"
    if ca.count("-----BEGIN CERTIFICATE-----") != 1 or "PRIVATE KEY" in ca:
        raise ValueError("Provide one public CA certificate")
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.load_verify_locations(cadata=ca)
    if len(context.get_ca_certs()) != 1:
        raise ValueError("A public root CA certificate is required")
    ntp = input("Local NTP host > ").strip()
    ssid = input("Wi-Fi SSID > ")
    password = getpass.getpass("Wi-Fi password > ")
    token = getpass.getpass("RobOS pairing code > ").strip()
    if not re.fullmatch("[0-9a-f]{64}", token) or not re.fullmatch("[a-zA-Z0-9_.:-]{1,253}", ntp):
        raise ValueError("Missing time server or malformed code")
    if not 1 <= len(ssid.encode()) <= 32 or not 8 <= len(password.encode()) <= 63:
        raise ValueError("Check Wi-Fi settings")
    payload = json.dumps(dict(origin=origin, ca=ca, ntp=ntp, ssid=ssid,
                              password=password, token=token)).encode()
    if len(payload) > 6000:
        raise ValueError("Configuration is too large")
    return payload + b"\n"


def main():
    if len(sys.argv) != 2 or not sys.stdin.isatty():
        raise SystemExit("Run interactively with a single, explicitly selected USB serial port")
    data = config()
    with serial.Serial(sys.argv[1], 115200, timeout=1, write_timeout=5) as port:
        time.sleep(2)
        port.reset_input_buffer()
        port.write(data)
        port.flush()
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            answer = port.readline().strip()
            if answer == b"Saved. Restarting.":
                print("Saved on device. Check RobOS for registration status.")
                return
            if answer in (b"Invalid configuration", b"NVS write failed"):
                raise SystemExit("Device rejected the configuration")
        raise SystemExit("No acknowledgement. Check the device before trying again.")


if __name__ == "__main__":
    main()
