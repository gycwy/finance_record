export const SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS transactions (
    id                TEXT PRIMARY KEY,
    tx_date           TEXT NOT NULL,
    tx_type           TEXT NOT NULL,
    amount_minor      INTEGER NOT NULL,
    currency          TEXT NOT NULL DEFAULT 'CNY',
    fx_rate_used      REAL NOT NULL DEFAULT 1.0,
    amount_cny_minor  INTEGER NOT NULL,
    category_id       TEXT NOT NULL,
    quick_tag         TEXT NOT NULL DEFAULT '',
    account_id        TEXT NOT NULL,
    target_account_id TEXT,
    is_settled        INTEGER NOT NULL DEFAULT 1,
    in_budget         INTEGER NOT NULL DEFAULT 1,
    is_custodial      INTEGER NOT NULL DEFAULT 0,
    note              TEXT NOT NULL DEFAULT '',
    created_at        TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(tx_date);`,
  `CREATE INDEX IF NOT EXISTS idx_tx_category ON transactions(category_id);`,
  `CREATE INDEX IF NOT EXISTS idx_tx_type ON transactions(tx_type);`,

  `CREATE TABLE IF NOT EXISTS monthly_configs (
    year_month        TEXT PRIMARY KEY,
    sgd_to_cny_rate   REAL NOT NULL DEFAULT 5.31,
    hkd_to_cny_rate   REAL NOT NULL DEFAULT 0.92,
    usd_to_cny_rate   REAL NOT NULL DEFAULT 7.15,
    budget_cny_minor  INTEGER NOT NULL DEFAULT 400000,
    carryover_minor   INTEGER NOT NULL DEFAULT 0,
    note              TEXT NOT NULL DEFAULT ''
  );`,

  `CREATE TABLE IF NOT EXISTS fx_exchanges (
    id                   TEXT PRIMARY KEY,
    exchange_date        TEXT NOT NULL,
    from_currency        TEXT NOT NULL,
    from_amount_minor    INTEGER NOT NULL,
    to_currency          TEXT NOT NULL,
    to_amount_minor      INTEGER NOT NULL,
    exchange_rate        REAL NOT NULL,
    quote_base_currency  TEXT NOT NULL,
    cny_cost_delta_minor INTEGER NOT NULL DEFAULT 0,
    channel              TEXT NOT NULL DEFAULT '',
    note                 TEXT NOT NULL DEFAULT '',
    created_at           TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_fx_date ON fx_exchanges(exchange_date);`,

  `CREATE TABLE IF NOT EXISTS offline_currency_rates (
    currency         TEXT PRIMARY KEY,
    manual_rate_cny  REAL NOT NULL,
    use_holding_cost INTEGER NOT NULL DEFAULT 1,
    updated_at       TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS investment_assets (
    id               TEXT PRIMARY KEY,
    asset_class      TEXT NOT NULL,
    symbol           TEXT NOT NULL DEFAULT '',
    name             TEXT NOT NULL,
    market           TEXT NOT NULL,
    currency         TEXT NOT NULL DEFAULT 'CNY',
    quantity         REAL NOT NULL DEFAULT 0,
    avg_cost_price   REAL NOT NULL DEFAULT 0,
    extra_fee_total  REAL NOT NULL DEFAULT 0,
    current_price    REAL NOT NULL DEFAULT 0,
    target_cap_cny   REAL,
    strategy_note    TEXT NOT NULL DEFAULT '',
    price_updated_at TEXT NOT NULL,
    sort_order       INTEGER NOT NULL DEFAULT 0
  );`,

  `CREATE TABLE IF NOT EXISTS investment_trades (
    id           TEXT PRIMARY KEY,
    asset_id     TEXT NOT NULL,
    trade_date   TEXT NOT NULL,
    action       TEXT NOT NULL,
    quantity     REAL NOT NULL,
    unit_price   REAL NOT NULL,
    fee          REAL NOT NULL DEFAULT 0,
    realized_pnl REAL NOT NULL DEFAULT 0,
    note         TEXT NOT NULL DEFAULT '',
    created_at   TEXT NOT NULL,
    FOREIGN KEY (asset_id) REFERENCES investment_assets(id) ON DELETE CASCADE
  );`,
  `CREATE INDEX IF NOT EXISTS idx_trades_asset ON investment_trades(asset_id);`,

  `CREATE TABLE IF NOT EXISTS app_settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );`,
];
