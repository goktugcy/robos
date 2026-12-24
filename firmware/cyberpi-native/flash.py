# /// script
# requires-python = ">=3.10"
# dependencies = ["esptool==4.9.0", "bitstring==4.3.1", "pyserial==3.5"]
# ///
"""Back up, replace and restore the CyberPi's firmware over USB. Run it with `uv run flash.py`.

  check                 read the chip, its flash size and its security fuses; writes nothing
  backup                save the whole 8 MB flash to a private file outside the repository
  install BACKUP        erase the CyberPi and write the RobOS firmware; needs a full backup
  update                write a newly built RobOS firmware over the old one, keeping its settings
  settings [ROBOT.PY]   send Wi-Fi, server and invitation from the panel's robot program
  watch [SECONDS]       print the firmware's status lines
  raw                   print the next replies of the shield and the sensors
  restore BACKUP        write a full backup back, byte for byte
"""

import argparse
import ast
import hashlib
import os
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

FLASH = 0x800000
PIECE = 0x40000
HERE = Path(__file__).resolve().parent
KEEP = Path.home() / "robos-cyberpi-backup"
# The panel's names for the settings, and the firmware's.
SETTINGS = {
    "WIFI_SSID": "ssid",
    "WIFI_PASSWORD": "pass",
    "SERVER_HOST": "host",
    "SERVER_PORT": "port",
    "INVITE_ID": "id",
    "INVITE": "invite",
}


def esptool(port, *args, module="esptool", capture=False):
    # The first CyberPi tried lost bytes at 460800 and 921600 baud.
    speed = ["--baud", "230400"] if module == "esptool" else []
    command = [sys.executable, "-m", module, "--chip", "esp32", "--port", port, *speed, *map(str, args)]
    done = subprocess.run(command, text=True, stdout=subprocess.PIPE if capture else None)
    if done.returncode:
        raise SystemExit(f"{module} failed; see its message above")
    return done.stdout


def free(port):
    """Two programs on one port corrupt each other, so refuse while mLink or mBlock has it open."""
    if not Path(port).exists():
        raise SystemExit(f"{port} not found. Is the CyberPi connected and switched on?")
    users = subprocess.run(["lsof", "-Fc", port], text=True, capture_output=True).stdout
    names = sorted({line[1:] for line in users.splitlines() if line.startswith("c")})
    if names:
        raise SystemExit(f"{port} is in use by {', '.join(names)}. Close it first.")


def whole(path):
    """A usable backup is a full image with a bootloader and a partition table in place."""
    data = Path(path).expanduser().read_bytes()
    if len(data) != FLASH:
        raise SystemExit(f"{path} has {len(data)} bytes, a full backup has {FLASH}")
    if data[0x1000] != 0xE9 or data[0x8000:0x8002] != b"\xaa\x50":
        raise SystemExit(f"{path} holds no bootloader or partition table")
    return data


def check(port):
    chip = esptool(port, "flash_id", capture=True)
    fuses = esptool(port, "summary", module="espefuse", capture=True)
    print("\n".join(x for x in chip.splitlines() if re.match("Chip is|Features|Detected flash", x)))
    if "8MB" not in chip:
        raise SystemExit("Expected 8 MB of flash. Stopping.")
    values = {}
    for name in ("FLASH_CRYPT_CNT", "ABS_DONE_0", "ABS_DONE_1", "UART_DOWNLOAD_DIS"):
        found = re.search(rf"^{name}\b.*= (\S+) ", fuses, re.M)
        values[name] = found and found[1]
    # Older chip revisions do not list the last two.
    known = values["FLASH_CRYPT_CNT"] and values["ABS_DONE_0"]
    if not known or any(value not in ("0", "False", None) for value in values.values()):
        raise SystemExit(f"The chip may be locked, so it could refuse other firmware: {values}")
    print("Flash encryption, secure boot and the download lock are all off.")


def backup(port):
    KEEP.mkdir(mode=0o700, exist_ok=True)
    path = KEEP / time.strftime("cyberpi-%Y%m%d-%H%M%S.bin")
    part = path.with_suffix(".part")
    try:
        with open(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb") as image:
            os.close(os.open(part, os.O_CREAT | os.O_WRONLY, 0o600))
            # USB loses a byte now and then, which ends a read, so read in pieces and repeat those.
            for at in range(0, FLASH, PIECE):
                for attempt in range(6):
                    try:
                        # The board must not start in between: CyberOS writes to its flash.
                        esptool(port, "--after", "no_reset", "read_flash", at, PIECE, part, capture=True)
                    except SystemExit:
                        print(f"{at:#x}: bytes lost, reading again", flush=True)
                        time.sleep(1)
                        continue
                    if part.stat().st_size == PIECE:
                        break
                else:
                    raise SystemExit("The USB connection is too unreliable. Try another cable or port.")
                image.write(part.read_bytes())
                print(f"{(at + PIECE) * 100 // FLASH} %", flush=True)
    except BaseException:
        path.unlink(missing_ok=True)
        raise
    finally:
        part.unlink(missing_ok=True)
    data = whole(path)
    esptool(port, "verify_flash", 0, path)
    print(f"{path}\nSHA-256 {hashlib.sha256(data).hexdigest()}")
    print("Keep this file private: it holds the Wi-Fi password stored on the CyberPi.")


def install(port, saved, build):
    whole(saved)
    parts = {0x1000: "bootloader.bin", 0x8000: "partitions.bin", 0x10000: "firmware.bin"}
    images = [str(x) for at, name in parts.items() for x in (hex(at), build / name)]
    for image in images[1::2]:
        if not Path(image).is_file():
            raise SystemExit(f"{image} is missing. Build the firmware first.")
    # Writes are compared with the chip's own checksum. With no boot record app0 starts.
    esptool(port, "write_flash", "--erase-all", "--flash_size", "8MB", *images)


def update(port, build):
    """Writes only the program, so the network, the server and the robot's key stay."""
    image = build / "firmware.bin"
    if not image.is_file():
        raise SystemExit(f"{image} is missing. Build the firmware first.")
    with tempfile.TemporaryDirectory() as folder:
        table = Path(folder, "table.bin")
        esptool(port, "--after", "no_reset", "read_flash", hex(0x8000), hex(0xC00), table, capture=True)
        if table.read_bytes() != (build / "partitions.bin").read_bytes()[:0xC00]:
            raise SystemExit("This CyberPi does not hold the RobOS firmware. Use backup and install first.")
    esptool(port, "write_flash", "--flash_size", "8MB", hex(0x10000), image)


def restore(port, saved):
    whole(saved)
    esptool(port, "write_flash", "--flash_size", "keep", "--flash_mode", "keep", "--flash_freq", "keep", 0, saved)


def settings(text):
    """Reads the six values the panel filled in. The program itself is never run."""
    found = {}
    for name, key in SETTINGS.items():
        line = re.search(rf"^{name} = (.+)$", text, re.M)
        value = ast.literal_eval(line[1]) if line else ""
        if value == "" and name == "INVITE" and found["id"]:
            raise SystemExit("The panel still holds this robot's old pairing, and its key was erased with CyberOS. "
                             "Unpair it in the panel, create the program again and copy it.")
        if value == "" and name != "WIFI_PASSWORD":
            raise SystemExit(f"{name} is empty. Copy the program from the panel's pairing card.")
        found[key] = str(value).encode()
        if len(found[key]) > 128:
            raise SystemExit(f"{name} is too long")
    return found


def send(port, found):
    import serial

    # Opening keeps DTR and RTS as they are, so the board does not restart.
    with serial.Serial(port, 115200, timeout=0.5, write_timeout=5) as link:
        time.sleep(2)
        for key, value in found.items():
            for _ in range(3):
                link.reset_input_buffer()
                # The empty line ends whatever the start of the connection left behind.
                link.write(b"\nSET %s %s\n" % (key.encode(), value.hex().encode()))
                end = time.monotonic() + 2
                saved = False
                while not saved and time.monotonic() < end:
                    saved = link.readline().strip() == b"RobOS saved " + key.encode()
                if saved:
                    break
            else:
                raise SystemExit(f"No answer for {key}. Is the RobOS firmware running?")
        link.write(b"START\n")
        link.flush()
    print("Saved on the CyberPi. It restarts and connects; the invitation lasts 5 minutes.")


def watch(port, seconds, ask=b""):
    import serial

    with serial.Serial(port, 115200, timeout=0.5) as link:
        link.write(ask)
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            line = link.readline().decode(errors="replace").strip()
            if line:
                print(line, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--port", required=True, help="the CyberPi's serial port, such as /dev/cu.usbserial-110")
    parser.add_argument("--build", type=Path, default=HERE / ".pio/build/cyberpi", help="where the built firmware is")
    parser.add_argument("action", choices=["check", "backup", "install", "update", "settings", "watch", "raw", "restore"])
    parser.add_argument("value", nargs="?")
    args = parser.parse_args()
    if args.action in ("install", "restore") and not args.value:
        parser.error(f"{args.action} needs the backup file")
    found = None
    if args.action == "settings":
        # Without a file, the program copied in the panel is taken from the macOS clipboard.
        text = (Path(args.value).read_text() if args.value
                else subprocess.run(["pbpaste"], text=True, capture_output=True, check=True).stdout)
        found = settings(text)
    free(args.port)
    if args.action == "check":
        check(args.port)
    elif args.action == "backup":
        check(args.port)
        backup(args.port)
    elif args.action == "install":
        check(args.port)
        install(args.port, args.value, args.build)
    elif args.action == "update":
        update(args.port, args.build)
    elif args.action == "restore":
        restore(args.port, args.value)
    elif args.action == "settings":
        send(args.port, found)
    elif args.action == "raw":
        watch(args.port, 6, b"\nRAW\n")
    else:
        watch(args.port, float(args.value or 30))


if __name__ == "__main__":
    main()
