-- OxSteed status D1 schema. Subscriber PII columns hold ciphertext and
-- blind indexes only. Apply: wrangler d1 execute oxsteed-status --file=schema.sql
CREATE TABLE IF NOT EXISTS status_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS probe_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT, component_id TEXT NOT NULL,
  ok INTEGER NOT NULL, latency_ms INTEGER, raw_state TEXT NOT NULL, checked_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS probe_samples_component_time ON probe_samples(component_id, checked_at);
CREATE TABLE IF NOT EXISTS daily_rollups (
  component_id TEXT NOT NULL, day TEXT NOT NULL, checks INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (component_id, day)
);
CREATE TABLE IF NOT EXISTS incidents (id TEXT PRIMARY KEY, started_at TEXT NOT NULL, status TEXT NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS maintenance (id TEXT PRIMARY KEY, starts_at TEXT NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS subscribers (id TEXT PRIMARY KEY, blind_index TEXT NOT NULL UNIQUE, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS webhooks (id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS admin_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT, at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notification_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, ref TEXT, detail TEXT, at TEXT NOT NULL
);
