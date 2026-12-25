CREATE TABLE IF NOT EXISTS visitor_events (
  event_id INTEGER PRIMARY KEY AUTOINCREMENT,
  visitor_id TEXT NOT NULL,
  visited_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_visitor_events_visitor_time
ON visitor_events(visitor_id, visited_at);

CREATE INDEX IF NOT EXISTS idx_visitor_events_time
ON visitor_events(visited_at);
