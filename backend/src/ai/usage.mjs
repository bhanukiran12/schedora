// AI usage balance (docs/AI_USAGE.md). Clients pay for AI exactly what Schedora is charged: every
// Claude call is metered from the token counts the API returns, priced at the model's list price and
// the month's published USD to INR rate, plus an optional buffer the owner of Schedora sets (default 0).
//
// Money is held as integer milli-paise (1 rupee = 100,000) in an append-only ledger:
//   allowance  the month's included AI use from the workspace's plans (expires at month end)
//   expiry     the unused part of a past month's allowance
//   purchase   a top-up; never expires
//   hold       the most a call could cost, reserved before it runs
//   release    the hold returned once the call finishes or fails
//   usage      the actual charge for a finished call
//   adjustment an audited manual grant or correction
// The balance is the sum of all entries. Within a month, usage spends that month's allowance first.
// All functions here are synchronous and run inside app.db.transaction (they nest safely).
import { randomUUID } from 'node:crypto';
import { fail } from '../http.mjs';
import { entitlementsFor, usagePeriod } from '../billing/entitlements.mjs';

export const MPAISE_PER_RUPEE = 100000;
const DAY_MS = 86400000;
// A call still pending after this long belongs to a process that stopped; its hold is returned.
const STALE_HOLD_MS = 15 * 60000;

// Anthropic list prices in US cents per million tokens, as published in December 2026. Cache reads
// default to 10% of input and cache writes to 125% unless listed. Update this table when prices change.
export const MODEL_PRICES = {
  'claude-fable-5-2': { input: 800, output: 4000, cacheRead: 20 },
  'claude-fable-5-1': { input: 1000, output: 5000 },
  'claude-fable-5': { input: 1000, output: 5000 },
  'claude-opus-5-6': { input: 400, output: 2000, cacheRead: 20 },
  'claude-opus-5-5': { input: 400, output: 2000, cacheRead: 20 },
  'claude-opus-5': { input: 500, output: 2500 },
  'claude-opus-4-8': { input: 500, output: 2500 },
  'claude-sonnet-5-6': { input: 200, output: 1000, cacheRead: 10 },
  'claude-sonnet-5-5': { input: 200, output: 1000, cacheRead: 10 },
  'claude-sonnet-5': { input: 200, output: 1000 },
  // Prompts over 100K input tokens are billed at the higher rate.
  'claude-haiku-5-5': { input: 10, output: 50, long: { above: 100000, input: 50, output: 250 } }
};
// An unknown model is priced as the most expensive one listed, so a call is never charged below cost.
const FALLBACK_PRICE = MODEL_PRICES['claude-fable-5-1'];

export const priceFor = model => MODEL_PRICES[model] || FALLBACK_PRICE;

/** Cost in US centimicro (1/100 of a millionth of a dollar) for one response's usage block. */
export function costCentimicro(model, usage = {}) {
  const input = usage.input_tokens || 0;
  const output = usage.output_tokens || 0;
  const cacheRead = usage.cache_read_input_tokens || 0;
  const cacheWrite = usage.cache_creation_input_tokens || 0;
  let price = priceFor(model);
  if (price.long && input + cacheRead + cacheWrite > price.long.above) price = { ...price, input: price.long.input, output: price.long.output, cacheRead: undefined };
  const readRate = price.cacheRead ?? price.input / 10;
  const writeRate = price.cacheWrite ?? price.input * 1.25;
  return Math.ceil(input * price.input + output * price.output + cacheRead * readRate + cacheWrite * writeRate);
}

/** Converts a dollar cost to milli-paise at a rate in paise per dollar, with an optional buffer, rounded up. */
export function chargeMpaise(centimicro, ratePaise, bufferPercent = 0) {
  // centimicro / 1e8 = dollars; x ratePaise = paise; x 1000 = milli-paise.
  return Math.ceil(centimicro * ratePaise * (100 + bufferPercent) / 1e7);
}

// The most a request could cost: its input at roughly 3 characters a token, plus every output token.
export function estimateCentimicro(model, request) {
  const inputTokens = Math.ceil(JSON.stringify([request.system ?? '', request.messages ?? [], request.tools ?? []]).length / 3);
  const price = priceFor(model);
  const rates = price.long && inputTokens > price.long.above ? price.long : price;
  return inputTokens * rates.input + (request.max_tokens || 0) * rates.output;
}

const rupees = mpaise => mpaise / MPAISE_PER_RUPEE;
const dayStart = now => Math.floor(now / DAY_MS) * DAY_MS;

function ledger(app, entry) {
  app.db.run(`INSERT OR IGNORE INTO ai_ledger (id, workspace_id, entry_type, amount_mpaise, period, usage_id, idempotency_key, note, actor, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, randomUUID(), entry.workspaceId, entry.type, entry.amount, entry.period ?? null, entry.usageId ?? null,
  entry.key, entry.note ?? null, entry.actor ?? null, app.now());
}

/** This month's included AI use in milli-paise: the sum over the workspace's active plans. */
export function allowanceFor(app, workspaceId) {
  const allowances = app.config.ai?.allowances || {};
  const sources = new Set(Object.values(entitlementsFor(app, workspaceId)).filter(item => item.active).map(item => item.source));
  // A Suite subscription already covers every product; otherwise each plan held adds its own allowance.
  const rupeeTotal = sources.has('suite') ? allowances.suite || 0 : [...sources].reduce((total, source) => total + (allowances[source] || 0), 0);
  return Math.round(rupeeTotal * MPAISE_PER_RUPEE);
}

// Grants this month's allowance (topping it up if a plan was added mid-month) and expires the unused
// part of earlier months. Idempotent.
export function syncAllowance(app, workspaceId) {
  const period = usagePeriod(app.now());
  const target = allowanceFor(app, workspaceId);
  const granted = app.db.get("SELECT COALESCE(SUM(amount_mpaise), 0) AS total FROM ai_ledger WHERE workspace_id = ? AND entry_type = 'allowance' AND period = ?", workspaceId, period).total;
  if (target > granted) ledger(app, { workspaceId, type: 'allowance', amount: target - granted, period, key: `allowance:${workspaceId}:${period}:${target}`, note: 'Monthly AI allowance from the plan' });
  const past = app.db.all(`SELECT a.period, SUM(a.amount_mpaise) AS granted FROM ai_ledger a WHERE a.workspace_id = ? AND a.entry_type = 'allowance' AND a.period < ?
    AND NOT EXISTS (SELECT 1 FROM ai_ledger e WHERE e.workspace_id = a.workspace_id AND e.entry_type = 'expiry' AND e.period = a.period) GROUP BY a.period`, workspaceId, period);
  for (const row of past) {
    const used = -app.db.get("SELECT COALESCE(SUM(amount_mpaise), 0) AS total FROM ai_ledger WHERE workspace_id = ? AND entry_type = 'usage' AND period = ?", workspaceId, row.period).total;
    const unused = Math.max(0, row.granted - used);
    ledger(app, { workspaceId, type: 'expiry', amount: -unused, period: row.period, key: `expiry:${workspaceId}:${row.period}`, note: 'Unused monthly AI allowance' });
  }
}

export const balanceMpaise = (app, workspaceId) =>
  app.db.get('SELECT COALESCE(SUM(amount_mpaise), 0) AS total FROM ai_ledger WHERE workspace_id = ?', workspaceId).total;

function releaseStaleHolds(app, workspaceId) {
  for (const row of app.db.all("SELECT id FROM ai_usage WHERE workspace_id = ? AND status = 'pending' AND created_at < ?", workspaceId, app.now() - STALE_HOLD_MS)) {
    settleUsage(app, row.id, { error: 'abandoned' });
  }
}

function spent(app, workspaceId, since) {
  const charged = app.db.get("SELECT COALESCE(SUM(charge_mpaise), 0) AS total FROM ai_usage WHERE workspace_id = ? AND status = 'settled' AND created_at >= ?", workspaceId, since).total;
  const held = app.db.get("SELECT COALESCE(SUM(held_mpaise), 0) AS total FROM ai_usage WHERE workspace_id = ? AND status = 'pending'", workspaceId).total;
  return charged + held;
}

const monthStart = now => { const date = new Date(now); return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1); };

/**
 * Reserves the most a call could cost. Fails with ai_cap_reached when an owner-set ceiling would be
 * passed, and, when billing is enforced, with ai_balance_low when the balance can't cover it.
 * meter = { workspaceId, userId, feature }.
 */
export function beginUsage(app, meter, model, request) {
  if (!meter?.workspaceId || !meter.feature) throw new Error('Every AI call needs a workspace and a feature to meter.');
  const { ratePaise, bufferPercent } = app.config.ai;
  return app.db.transaction(() => {
    releaseStaleHolds(app, meter.workspaceId);
    syncAllowance(app, meter.workspaceId);
    const held = chargeMpaise(estimateCentimicro(model, request), ratePaise, bufferPercent);
    const settings = app.db.get('SELECT * FROM ai_settings WHERE workspace_id = ?', meter.workspaceId);
    const now = app.now();
    if (settings?.daily_cap_mpaise != null && spent(app, meter.workspaceId, dayStart(now)) + held > settings.daily_cap_mpaise) {
      fail(429, 'ai_cap_reached', 'This workspace has reached the daily AI limit its owner set. The owner can change it on the Plans page.');
    }
    if (settings?.monthly_cap_mpaise != null && spent(app, meter.workspaceId, monthStart(now)) + held > settings.monthly_cap_mpaise) {
      fail(429, 'ai_cap_reached', 'This workspace has reached the monthly AI limit its owner set. The owner can change it on the Plans page.');
    }
    if (app.config.billingMode === 'enforced' && balanceMpaise(app, meter.workspaceId) < held) {
      fail(402, 'ai_balance_low', 'This workspace\'s AI balance is too low for this action. The owner can top up on the Plans page.');
    }
    const id = randomUUID();
    app.db.run(`INSERT INTO ai_usage (id, workspace_id, user_id, feature, model, status, rate_paise, buffer_percent, held_mpaise, created_at)
      VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`, id, meter.workspaceId, meter.userId ?? null, meter.feature, model, ratePaise, bufferPercent, held, now);
    ledger(app, { workspaceId: meter.workspaceId, type: 'hold', amount: -held, usageId: id, key: `hold:${id}` });
    return id;
  });
}

/** Returns the hold and charges the actual usage of a finished call, or only returns it on failure. */
export function settleUsage(app, usageId, { response = null, error = null } = {}) {
  return app.db.transaction(() => {
    const row = app.db.get('SELECT * FROM ai_usage WHERE id = ?', usageId);
    if (!row || row.status !== 'pending') return row;
    ledger(app, { workspaceId: row.workspace_id, type: 'release', amount: row.held_mpaise, usageId, key: `release:${usageId}` });
    if (!response) {
      app.db.run("UPDATE ai_usage SET status = 'failed', error = ?, settled_at = ? WHERE id = ?", String(error || 'failed').slice(0, 200), app.now(), usageId);
      return app.db.get('SELECT * FROM ai_usage WHERE id = ?', usageId);
    }
    const model = response.model || row.model;
    const usage = response.usage || {};
    const cost = costCentimicro(model, usage);
    const charge = chargeMpaise(cost, row.rate_paise, row.buffer_percent);
    if (charge > 0) ledger(app, { workspaceId: row.workspace_id, type: 'usage', amount: -charge, period: usagePeriod(row.created_at), usageId, key: `usage:${usageId}` });
    app.db.run(`UPDATE ai_usage SET status = 'settled', model = ?, input_tokens = ?, output_tokens = ?, cache_read_tokens = ?, cache_write_tokens = ?,
      cost_usd_centimicro = ?, charge_mpaise = ?, settled_at = ? WHERE id = ?`, model, usage.input_tokens || 0, usage.output_tokens || 0,
    usage.cache_read_input_tokens || 0, usage.cache_creation_input_tokens || 0, cost, charge, app.now(), usageId);
    return app.db.get('SELECT * FROM ai_usage WHERE id = ?', usageId);
  });
}

/** A top-up, for example after a verified payment. Idempotent per order. */
export function grantPurchase(app, { workspaceId, orderId, rupeeAmount, note }) {
  const amount = Math.round(rupeeAmount * MPAISE_PER_RUPEE);
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('A purchase needs a positive amount.');
  app.db.transaction(() => ledger(app, { workspaceId, type: 'purchase', amount, key: `purchase:${orderId}`, note: note || 'AI balance top-up' }));
}

const capRupees = (value, field) => {
  if (value === null || value === '' || value === undefined) return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 1000000) fail(400, 'invalid_' + field, 'Enter an amount from ₹0 to ₹10,00,000, or leave it empty for no limit.');
  return Math.round(number * MPAISE_PER_RUPEE);
};

export function updateAiSettings(app, workspaceId, userId, body = {}) {
  const current = app.db.get('SELECT * FROM ai_settings WHERE workspace_id = ?', workspaceId);
  const daily = 'daily_cap_rupees' in body ? capRupees(body.daily_cap_rupees, 'daily_cap_rupees') : current?.daily_cap_mpaise ?? null;
  const monthly = 'monthly_cap_rupees' in body ? capRupees(body.monthly_cap_rupees, 'monthly_cap_rupees') : current?.monthly_cap_mpaise ?? null;
  app.db.run(`INSERT INTO ai_settings (workspace_id, daily_cap_mpaise, monthly_cap_mpaise, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (workspace_id) DO UPDATE SET daily_cap_mpaise = excluded.daily_cap_mpaise, monthly_cap_mpaise = excluded.monthly_cap_mpaise,
    updated_by = excluded.updated_by, updated_at = excluded.updated_at`, workspaceId, daily, monthly, userId, app.now());
  return aiUsageSummary(app, workspaceId);
}

const FEATURE_NAMES = { recap: 'Meeting recap', chat: 'Ask AI', meeting_prep: 'Meeting brief', meet_assist: 'Meet Assist email', form_draft: 'Form drafted with AI', form_edit: 'Form changed with AI', theme_draft: 'Theme designed with AI', branding_draft: 'Booking page branding with AI', flow_draft: 'Flow set up with AI', flow_edit: 'Flow changed with AI' };

/** What the Plans page shows: balance, this month's allowance and use, limits, rate and recent charges. */
export function aiUsageSummary(app, workspaceId) {
  app.db.transaction(() => syncAllowance(app, workspaceId));
  const period = usagePeriod(app.now());
  const sum = type => app.db.get('SELECT COALESCE(SUM(amount_mpaise), 0) AS total FROM ai_ledger WHERE workspace_id = ? AND entry_type = ? AND period = ?', workspaceId, type, period).total;
  const settings = app.db.get('SELECT * FROM ai_settings WHERE workspace_id = ?', workspaceId);
  const recent = app.db.all(`SELECT id, feature, model, status, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, charge_mpaise, created_at
    FROM ai_usage WHERE workspace_id = ? AND status <> 'pending' ORDER BY created_at DESC, id DESC LIMIT 50`, workspaceId);
  const { ratePaise, bufferPercent, model } = app.config.ai;
  return {
    period,
    enforced: app.config.billingMode === 'enforced',
    balance_rupees: rupees(balanceMpaise(app, workspaceId)),
    allowance_rupees: rupees(sum('allowance')),
    used_rupees: rupees(-sum('usage')),
    daily_cap_rupees: settings?.daily_cap_mpaise == null ? null : rupees(settings.daily_cap_mpaise),
    monthly_cap_rupees: settings?.monthly_cap_mpaise == null ? null : rupees(settings.monthly_cap_mpaise),
    exchange_rate: { usd_inr: ratePaise / 100, month: period },
    buffer_percent: bufferPercent,
    model,
    prices_usd_per_million: Object.fromEntries(Object.entries(MODEL_PRICES).map(([name, price]) => [name, { input: price.input / 100, output: price.output / 100 }])),
    recent: recent.map(item => ({
      id: item.id, feature: item.feature, label: FEATURE_NAMES[item.feature] || item.feature, model: item.model, status: item.status,
      tokens: { input: item.input_tokens, output: item.output_tokens, cache_read: item.cache_read_tokens, cache_write: item.cache_write_tokens },
      charge_rupees: rupees(item.charge_mpaise), created_at: item.created_at
    }))
  };
}
