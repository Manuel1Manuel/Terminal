CREATE TABLE IF NOT EXISTS visitors (
  visitor_id TEXT PRIMARY KEY,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  visit_count INTEGER NOT NULL DEFAULT 1,
  analytics_consent INTEGER NOT NULL DEFAULT 0,
  ip_location_consent INTEGER NOT NULL DEFAULT 0,
  ip_address TEXT,
  location_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_visitors_last_seen ON visitors(last_seen);

CREATE TABLE IF NOT EXISTS admin_login_attempts (
  ip_hash TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL
);
