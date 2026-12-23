-- AI usage balance (docs/AI_USAGE.md). Additive: older releases ignore these tables.
-- Clients pay for AI exactly what Schedora is charged: each Claude call is metered from the token
-- counts the API returns, priced at the model's list price and the month's published exchange rate.
-- Amounts are milli-paise (1 rupee = 100,000) so a call costing a fraction of a paisa is charged exactly.
-- ai_ledger is append-only: the code never updates or deletes a row. The balance is SUM(amount_mpaise).
CREATE TABLE ai_ledger (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('allowance', 'expiry', 'purchase', 'hold', 'release', 'usage', 'adjustment')),
  amount_mpaise INTEGER NOT NULL,
  period TEXT,
  usage_id TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  note TEXT,
  actor TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX ai_ledger_workspace ON ai_ledger (workspace_id, created_at);
CREATE INDEX ai_ledger_period ON ai_ledger (workspace_id, period, entry_type);

-- One row per Claude call: what was done, by which model, the tokens and the charge.
CREATE TABLE ai_usage (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT,
  feature TEXT NOT NULL,
  model TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'settled', 'failed')),
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd_centimicro INTEGER NOT NULL DEFAULT 0,
  rate_paise INTEGER NOT NULL,
  buffer_percent INTEGER NOT NULL DEFAULT 0,
  held_mpaise INTEGER NOT NULL DEFAULT 0,
  charge_mpaise INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at INTEGER NOT NULL,
  settled_at INTEGER
);
CREATE INDEX ai_usage_workspace ON ai_usage (workspace_id, created_at);

-- Owner-set spending ceilings. NULL means no ceiling.
CREATE TABLE ai_settings (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  daily_cap_mpaise INTEGER CHECK (daily_cap_mpaise IS NULL OR daily_cap_mpaise >= 0),
  monthly_cap_mpaise INTEGER CHECK (monthly_cap_mpaise IS NULL OR monthly_cap_mpaise >= 0),
  updated_by TEXT,
  updated_at INTEGER NOT NULL
);
