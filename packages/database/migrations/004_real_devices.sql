-- The synthetic test camera and test controller no longer exist. Free the slots they held.
DELETE FROM devices WHERE model IN ('testCamera', 'testController');
INSERT OR IGNORE INTO migrations VALUES ('004_real_devices');
