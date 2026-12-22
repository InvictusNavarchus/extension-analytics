-- A field that makes sense for every extension is a column; anything else goes in props.
CREATE TABLE events (
  id              INTEGER PRIMARY KEY,
  received_at     INTEGER NOT NULL,            -- unix ms, set by the Worker
  app             TEXT    NOT NULL,
  event           TEXT    NOT NULL,
  install_id      TEXT,                        -- NULL once unlinked
  app_version     TEXT    NOT NULL,
  installed_on    TEXT,                        -- NULL once unlinked
  install_type    TEXT    NOT NULL,
  browser         TEXT    NOT NULL,
  browser_version INTEGER,
  os              TEXT    NOT NULL,
  ui_language     TEXT,
  country         TEXT,                        -- two letters, NULL if not shared
  props           TEXT    NOT NULL DEFAULT '{}'
);
CREATE INDEX events_app_event_time ON events (app, event, received_at);
CREATE INDEX events_install_time   ON events (install_id, received_at);

CREATE TABLE monthly_totals (
  month  TEXT    NOT NULL,                     -- '2026-12'
  app    TEXT    NOT NULL,
  metric TEXT    NOT NULL,                     -- 'active_installs', ...
  value  INTEGER NOT NULL,
  PRIMARY KEY (month, app, metric)
);
