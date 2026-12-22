CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY NOT NULL,
  robot TEXT NOT NULL,
  slot TEXT NOT NULL CHECK(slot IN ('controller','camera')),
  model TEXT NOT NULL,
  invitation TEXT UNIQUE,
  expires INTEGER,
  credential TEXT UNIQUE,
  paired INTEGER,
  firmware TEXT,
  capabilities TEXT NOT NULL DEFAULT '[]',
  UNIQUE(robot, slot),
  CHECK(
    (invitation IS NOT NULL AND expires IS NOT NULL AND credential IS NULL AND paired IS NULL)
    OR
    (invitation IS NULL AND expires IS NULL AND credential IS NOT NULL AND paired IS NOT NULL)
  )
);
INSERT OR IGNORE INTO migrations VALUES ('002_devices');
