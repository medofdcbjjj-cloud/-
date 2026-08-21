ALTER TABLE products ADD COLUMN archived INTEGER NOT NULL DEFAULT 0
  CHECK (archived IN (0, 1));
ALTER TABLE products ADD COLUMN archived_at TEXT;
ALTER TABLE products ADD COLUMN purge_after TEXT;
ALTER TABLE products ADD COLUMN permanently_deleted INTEGER NOT NULL DEFAULT 0
  CHECK (permanently_deleted IN (0, 1));

CREATE INDEX idx_products_archived ON products(archived, purge_after);
CREATE INDEX idx_products_permanently_deleted ON products(permanently_deleted);