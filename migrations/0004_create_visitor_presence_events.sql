CREATE TABLE IF NOT EXISTS visitor_presence_events (
  event_id INTEGER PRIMARY KEY AUTOINCREMENT,
  visitor_id TEXT NOT NULL,
  status INTEGER NOT NULL CHECK (status IN (0, 1)),
  changed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_presence_visitor_time
ON visitor_presence_events(visitor_id, changed_at);

CREATE INDEX IF NOT EXISTS idx_presence_time
ON visitor_presence_events(changed_at);
