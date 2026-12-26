-- What the camera recognises places of the home by. The rest of the map is one setting.
CREATE TABLE IF NOT EXISTS map_views (id INTEGER PRIMARY KEY, view TEXT NOT NULL);
INSERT OR IGNORE INTO migrations VALUES ('005_map');
