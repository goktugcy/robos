"""Checks flash.py without a CyberPi: no serial port is opened and nothing is flashed."""

import io
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

import flash

ROBOT = Path(__file__).parent.parent / "cyberpi/robot.py"
FUSES = "\n".join(f"{name} (BLOCK0)   text   = {value} R/W (0b0)" for name, value in
                  dict(FLASH_CRYPT_CNT=0, ABS_DONE_0=False, ABS_DONE_1=False, UART_DOWNLOAD_DIS=False).items())
CHIP = "Chip is ESP32-D0WD-V3 (revision v3.0)\nDetected flash size: 8MB\n"


def image(size=flash.FLASH):
    data = bytearray(size)
    data[0x1000], data[0x8000:0x8002] = 0xE9, b"\xaa\x50"
    return bytes(data)


class FlashTests(unittest.TestCase):
    def test_settings_come_from_the_panels_program(self):
        text = ROBOT.read_text()
        with self.assertRaises(SystemExit):
            flash.settings(text)
        values = dict(WIFI_SSID='"Ev \\u00e7\\" 1"', WIFI_PASSWORD='"p w"', SERVER_HOST='"10.0.0.2"',
                      INVITE_ID='"i"', INVITE='"t"')
        for name, value in values.items():
            text = text.replace(f'{name} = ""', f"{name} = {value}", 1)
        found = flash.settings(text)
        self.assertEqual(found["ssid"], 'Ev ç" 1'.encode())
        self.assertEqual((found["pass"], found["port"], found["id"], found["invite"]), (b"p w", b"4110", b"i", b"t"))

    def test_a_partial_backup_never_leads_to_erasing(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(flash, "esptool") as tool:
            path = Path(folder, "b.bin")
            for bad in (image(0x9000), bytes(flash.FLASH)):
                path.write_bytes(bad)
                with self.assertRaises(SystemExit):
                    flash.install("port", path, Path(folder))
                with self.assertRaises(SystemExit):
                    flash.restore("port", path)
            path.write_bytes(image())
            with self.assertRaises(SystemExit):  # nothing built yet
                flash.install("port", path, Path(folder))
            tool.assert_not_called()

    def test_a_lost_piece_is_read_again(self):
        whole, calls = image(), []

        def tool(port, *args, **_):
            calls.append(args)
            if "read_flash" in args:
                at, size, path = args[-3:]
                if len(calls) == 3:
                    raise SystemExit("lost")
                Path(path).write_bytes(whole[at:at + size])

        with tempfile.TemporaryDirectory() as folder, patch.object(flash, "KEEP", Path(folder, "k")), \
                patch.object(flash, "esptool", tool), patch.object(flash.time, "sleep"), \
                redirect_stdout(io.StringIO()):
            flash.backup("port")
            (saved,) = Path(folder, "k").iterdir()
            self.assertEqual(saved.read_bytes(), whole)
            self.assertEqual(saved.stat().st_mode & 0o777, 0o600)
        self.assertEqual(len(calls), flash.FLASH // flash.PIECE + 2)
        self.assertIn("verify_flash", calls[-1])

    def test_an_update_needs_our_partition_table_and_keeps_the_settings(self):
        ours, calls = bytes(range(256)) * 12, []

        def tool(port, *args, **_):
            calls.append(args)
            if "read_flash" in args:
                Path(args[-1]).write_bytes(held)

        with tempfile.TemporaryDirectory() as folder, patch.object(flash, "esptool", tool):
            Path(folder, "partitions.bin").write_bytes(ours)
            Path(folder, "firmware.bin").write_bytes(b"x")
            held = bytes(0xC00)
            with self.assertRaises(SystemExit):
                flash.update("port", Path(folder))
            self.assertEqual(len(calls), 1)
            held = ours
            flash.update("port", Path(folder))
        self.assertEqual(calls[-1][-2:], ("0x10000", Path(folder, "firmware.bin")))
        self.assertNotIn("--erase-all", calls[-1])

    def test_a_locked_or_unknown_chip_is_refused(self):
        def run(chip, fuses):
            with patch.object(flash, "esptool", side_effect=[chip, fuses]), redirect_stdout(io.StringIO()):
                flash.check("port")

        run(CHIP, FUSES)
        for chip, fuses in ((CHIP.replace("8MB", "4MB"), FUSES), (CHIP, FUSES.replace("= 0 ", "= 1 ")), (CHIP, "")):
            with self.assertRaises(SystemExit):
                run(chip, fuses)


if __name__ == "__main__":
    unittest.main()
