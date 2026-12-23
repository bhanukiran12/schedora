// AI usage balance: every Claude call is held, then charged at cost from the tokens the API reports
// (docs/AI_USAGE.md). Covers pricing math, allowances and their monthly expiry, top-ups, owner
// limits, enforcement, failed calls and the operator pause.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, signUp } from './helpers.mjs';
import { costCentimicro, chargeMpaise, grantPurchase, MPAISE_PER_RUPEE } from '../src/ai/usage.mjs';

function fakeClaude(responses) {
  const requests = [];
  return { requests, beta: { messages: { create: async request => { requests.push(structuredClone(request)); const next = responses.shift(); if (next instanceof Error) throw next; return next; } } } };
}
const RECAP = { summary: 'Budget approved.', decisions: ['Approve budget'], action_items: [], follow_up_email: { subject: 'Next steps', body: 'Thanks.' } };
// 10,000 input and 2,000 output tokens on Opus 5.5 = $0.08 = ₹7.04 at ₹88 per dollar.
const recapResponse = (usage = { input_tokens: 10000, output_tokens: 2000 }) => ({ model: 'claude-opus-5-5', stop_reason: 'end_turn', usage, content: [{ type: 'text', text: JSON.stringify(RECAP) }] });

async function world(env) {
  const owner = env.client();
  const { ws } = await signUp(owner, 'Host');
  const transcript = (await owner.post(`/api/workspaces/${ws.id}/transcripts`, { title: 'Kickoff', content: 'Asha: the budget is approved. Ben: I will send the proposal.' })).body;
  const recap = () => owner.post(`/api/workspaces/${ws.id}/transcripts/${transcript.id}/recap`);
  const usage = async () => (await owner.get(`/api/workspaces/${ws.id}/ai/usage`)).body;
  return { owner, ws, recap, usage };
}

test('prices follow the model list price, cache rates and the long-prompt tier', () => {
  assert.equal(costCentimicro('claude-opus-5-5', { input_tokens: 10000, output_tokens: 2000 }), 8000000); // $0.08
  // Cache reads at $0.20 and writes at 125% of input.
  assert.equal(costCentimicro('claude-opus-5-6', { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 100000, cache_creation_input_tokens: 1000 }), 100000 * 20 + 1000 * 500);
  // Haiku 5.5 switches to $0.50 / $2.50 above 100K input tokens.
  assert.equal(costCentimicro('claude-haiku-5-5', { input_tokens: 2000, output_tokens: 500 }), 2000 * 10 + 500 * 50);
  assert.equal(costCentimicro('claude-haiku-5-5', { input_tokens: 120000, output_tokens: 100 }), 120000 * 50 + 100 * 250);
  // An unknown model is never charged below the highest listed price.
  assert.equal(costCentimicro('claude-unknown', { input_tokens: 1000, output_tokens: 0 }), 1000 * 1000);
  assert.equal(chargeMpaise(8000000, 8800), 704000); // ₹7.04
  assert.equal(chargeMpaise(8000000, 8800, 5), 739200); // with a 5% buffer
  assert.equal(chargeMpaise(1, 8800), 1); // a fraction of a milli-paisa rounds up, never down to free
});

test('a call is held, then charged at cost against the monthly allowance, and listed for the owner', async () => {
  const env = await setup();
  try {
    const { recap, usage } = await world(env);
    env.app.anthropic = fakeClaude([recapResponse()]);
    assert.equal((await recap()).status, 201);
    const summary = await usage();
    assert.equal(summary.allowance_rupees, 100); // development evaluation allowance
    assert.equal(summary.used_rupees, 7.04);
    assert.equal(summary.balance_rupees, 92.96);
    assert.deepEqual(summary.exchange_rate, { usd_inr: 88, month: '2026-10' });
    assert.equal(summary.buffer_percent, 0);
    assert.equal(summary.recent.length, 1);
    assert.deepEqual([summary.recent[0].label, summary.recent[0].model, summary.recent[0].tokens.input, summary.recent[0].tokens.output, summary.recent[0].charge_rupees],
      ['Meeting recap', 'claude-opus-5-5', 10000, 2000, 7.04]);
    const entries = env.app.db.all('SELECT entry_type, amount_mpaise FROM ai_ledger ORDER BY created_at, rowid').map(row => row.entry_type);
    assert.deepEqual(entries, ['allowance', 'hold', 'release', 'usage']);
    const [hold, release] = env.app.db.all("SELECT amount_mpaise FROM ai_ledger WHERE entry_type IN ('hold', 'release') ORDER BY rowid").map(row => row.amount_mpaise);
    assert.equal(hold + release, 0);
    assert.ok(-hold > 704000, 'the hold covers the most the call could cost');
  } finally { await env.close(); }
});

test('with billing enforced, a call needs enough balance; a top-up pays for it', async () => {
  const env = await setup({ config: { billingMode: 'enforced' } });
  try {
    const { ws, recap, usage } = await world(env);
    env.app.anthropic = fakeClaude([recapResponse()]);
    const refused = await recap();
    assert.deepEqual([refused.status, refused.body.error.code], [402, 'ai_balance_low']);
    assert.equal(env.app.anthropic.requests.length, 0, 'no tokens are spent when the balance is too low');
    grantPurchase(env.app, { workspaceId: ws.id, orderId: 'order_1', rupeeAmount: 50 });
    grantPurchase(env.app, { workspaceId: ws.id, orderId: 'order_1', rupeeAmount: 50 }); // the same order is credited once
    assert.equal((await recap()).status, 201);
    assert.equal((await usage()).balance_rupees, 42.96);
  } finally { await env.close(); }
});

test('owner-set limits stop calls before they run; the owner changes them on the Plans page', async () => {
  const env = await setup();
  try {
    const { owner, ws, recap, usage } = await world(env);
    env.app.anthropic = fakeClaude([recapResponse(), recapResponse()]);
    const set = await owner.patch(`/api/workspaces/${ws.id}/ai/settings`, { daily_cap_rupees: 5 });
    assert.equal(set.body.daily_cap_rupees, 5);
    const capped = await recap();
    assert.deepEqual([capped.status, capped.body.error.code], [429, 'ai_cap_reached']);
    assert.equal(env.app.anthropic.requests.length, 0);
    assert.equal((await owner.patch(`/api/workspaces/${ws.id}/ai/settings`, { daily_cap_rupees: -1 })).body.error.code, 'invalid_daily_cap_rupees');
    await owner.patch(`/api/workspaces/${ws.id}/ai/settings`, { daily_cap_rupees: null, monthly_cap_rupees: 1000 });
    assert.equal((await recap()).status, 201);
    const summary = await usage();
    assert.deepEqual([summary.daily_cap_rupees, summary.monthly_cap_rupees], [null, 1000]);
  } finally { await env.close(); }
});

test('a failed call returns its hold and charges nothing; the operator can pause AI', async () => {
  const env = await setup();
  try {
    const { recap, usage } = await world(env);
    env.app.anthropic = fakeClaude([new Error('network down')]);
    assert.equal((await recap()).status, 500);
    const summary = await usage();
    assert.deepEqual([summary.balance_rupees, summary.used_rupees], [100, 0]);
    assert.equal(summary.recent[0].status, 'failed');
    env.app.config.ai.paused = true;
    assert.equal((await recap()).body.error.code, 'ai_paused');
  } finally { await env.close(); }
});

test('a refusal is still charged for the tokens it used', async () => {
  const env = await setup();
  try {
    const { recap, usage } = await world(env);
    env.app.anthropic = fakeClaude([{ model: 'claude-opus-5-5', stop_reason: 'refusal', usage: { input_tokens: 1000, output_tokens: 10 }, content: [] }]);
    assert.equal((await recap()).body.error.code, 'ai_declined');
    // 1,000 x $4/M + 10 x $20/M = $0.0042 = ₹0.3696
    assert.equal((await usage()).used_rupees, 0.3696);
  } finally { await env.close(); }
});

test('an unused monthly allowance expires at month end and the new month gets its own', async () => {
  const env = await setup();
  try {
    const { recap, usage } = await world(env);
    env.app.anthropic = fakeClaude([recapResponse()]);
    await recap();
    env.clock.now = Date.UTC(2026, 10, 3, 6, 0); // 3 November
    const summary = await usage();
    assert.equal(summary.period, '2026-11');
    assert.deepEqual([summary.allowance_rupees, summary.used_rupees, summary.balance_rupees], [100, 0, 100]);
    const expiry = env.app.db.get("SELECT amount_mpaise, period FROM ai_ledger WHERE entry_type = 'expiry'");
    assert.deepEqual([expiry.amount_mpaise, expiry.period], [-92.96 * MPAISE_PER_RUPEE, '2026-10']);
  } finally { await env.close(); }
});

test('purchased balance carries into the next month', async () => {
  const env = await setup();
  try {
    const { ws, usage } = await world(env);
    grantPurchase(env.app, { workspaceId: ws.id, orderId: 'order_2', rupeeAmount: 500 });
    await usage();
    env.clock.now = Date.UTC(2026, 10, 3, 6, 0);
    assert.equal((await usage()).balance_rupees, 600); // ₹500 kept, ₹100 October allowance expired, ₹100 November allowance
  } finally { await env.close(); }
});
