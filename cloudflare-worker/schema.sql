CREATE TABLE IF NOT EXISTS fuel_prices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_url TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  valid_from TEXT NOT NULL,
  valid_to TEXT NOT NULL,
  pb95 REAL NOT NULL,
  pb98 REAL NOT NULL,
  diesel REAL NOT NULL,
  published_at TEXT,
  fetched_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fuel_prices_validity
  ON fuel_prices(valid_from, valid_to);

CREATE INDEX IF NOT EXISTS idx_fuel_prices_fetched
  ON fuel_prices(fetched_at);
