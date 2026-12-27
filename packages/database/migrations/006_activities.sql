-- What the robot did, from when to when. The samples between the two times belong to it.
CREATE TABLE IF NOT EXISTS activities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  start INTEGER NOT NULL,
  end INTEGER NOT NULL,
  facts TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS activities_start ON activities(start);
CREATE INDEX IF NOT EXISTS activities_end ON activities(end);
INSERT OR IGNORE INTO migrations VALUES ('006_activities');
