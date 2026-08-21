ALTER TABLE operations ADD COLUMN source TEXT NOT NULL DEFAULT 'dashboard'
  CHECK (source IN ('dashboard', 'whatsapp'));

CREATE TABLE whatsapp_authorized_numbers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_whatsapp_authorized_phone ON whatsapp_authorized_numbers(phone);
