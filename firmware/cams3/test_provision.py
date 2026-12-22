"""Provisioning validation tests. No USB device or network access is used."""
import json
import secrets
import unittest
from unittest.mock import patch

import provision


class SetupTests(unittest.TestCase):
    def test_plaintext_origin_is_rejected_before_reading_secrets(self):
        with patch("builtins.input", return_value="http://camera.local"), self.assertRaises(ValueError):
            provision.config()

    def test_reject_mixed_certificate_and_private_material(self):
        content = "-----BEGIN CERTIFICATE-----\n-----BEGIN PRIVATE KEY-----"
        with patch("builtins.input", side_effect=["https://cam.local", "test.pem"]), \
                patch.object(provision.Path, "read_text", return_value=content), \
                self.assertRaises(ValueError):
            provision.config()

    def test_configuration_is_one_bounded_line_without_console_output(self):
        ticket = secrets.token_hex(32)
        password = secrets.token_hex(10)
        prompts = ["https://cam.local/", "test.pem", "clock.local", "Test network"]
        with patch("builtins.input", side_effect=prompts), \
                patch.object(provision.Path, "read_text", return_value="-----BEGIN CERTIFICATE-----"), \
                patch.object(provision.ssl, "SSLContext") as tls, \
                patch.object(provision.getpass, "getpass", side_effect=[password, ticket]), \
                patch("builtins.print") as output:
            tls.return_value.get_ca_certs.return_value = [{}]
            raw = provision.config()
            output.assert_not_called()
        self.assertEqual(len(raw.splitlines()), 1)
        self.assertLessEqual(len(raw), 6001)
        self.assertEqual(json.loads(raw)["origin"], "https://cam.local")
        self.assertEqual(json.loads(raw)["token"], ticket)


if __name__ == "__main__":
    unittest.main()
