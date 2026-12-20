-- Per-IP counters for the code-guessing endpoints on Workers (the Node server keeps these in memory, which does not work across Workers isolates).
-- One row per (client address, time window); old windows are deleted by the limiter itself.
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT NOT NULL,
  windowStart INTEGER NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (key, windowStart)
);
