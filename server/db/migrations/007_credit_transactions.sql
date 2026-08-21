CREATE TABLE credit_transactions (
  id TEXT PRIMARY KEY,
  transaction_type TEXT NOT NULL CHECK (transaction_type IN ('sale', 'purchase')),
  party_type TEXT CHECK (party_type IN ('customer', 'supplier') OR party_type IS NULL),
  product_id TEXT,
  product_name_snapshot TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity >= 1),
  unit_price REAL NOT NULL CHECK (unit_price >= 0),
  total_amount REAL NOT NULL CHECK (total_amount >= 0),
  paid_amount REAL NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  remaining_amount REAL NOT NULL CHECK (remaining_amount >= 0),
  status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'partially_paid', 'paid')),
  source TEXT NOT NULL DEFAULT 'dashboard' CHECK (source IN ('dashboard', 'whatsapp')),
  idempotency_key TEXT UNIQUE,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (
    (transaction_type = 'sale' AND party_type IS NULL) OR
    (transaction_type = 'purchase' AND party_type IN ('customer', 'supplier'))
  ),
  CHECK (paid_amount <= total_amount),
  CHECK (ABS(remaining_amount - (total_amount - paid_amount)) < 0.00001),
  FOREIGN KEY (product_id) REFERENCES products(id) ON UPDATE CASCADE ON DELETE SET NULL,
  FOREIGN KEY (created_by) REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL
);

CREATE TABLE credit_payments (
  id TEXT PRIMARY KEY,
  credit_transaction_id TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  source TEXT NOT NULL DEFAULT 'dashboard' CHECK (source IN ('dashboard', 'whatsapp')),
  idempotency_key TEXT UNIQUE,
  created_by INTEGER,
  paid_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (credit_transaction_id) REFERENCES credit_transactions(id) ON UPDATE CASCADE ON DELETE CASCADE,
  FOREIGN KEY (created_by) REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL
);

CREATE INDEX idx_credit_transactions_status ON credit_transactions(status, created_at DESC);
CREATE INDEX idx_credit_transactions_type ON credit_transactions(transaction_type, created_at DESC);
CREATE INDEX idx_credit_transactions_product ON credit_transactions(product_id);
CREATE INDEX idx_credit_payments_transaction ON credit_payments(credit_transaction_id, paid_at DESC);
