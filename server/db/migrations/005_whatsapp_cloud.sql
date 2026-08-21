CREATE TABLE whatsapp_inbound_events (
  message_id TEXT PRIMARY KEY,
  payload TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processed', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  processed_at TEXT
);

CREATE INDEX idx_whatsapp_inbound_events_status
  ON whatsapp_inbound_events(status, received_at);
