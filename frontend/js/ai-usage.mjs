// AI usage on the Plans page (docs/AI_USAGE.md): balance, this month's allowance and use, the
// owner's daily and monthly limits, the exchange rate used, and recent charges at cost.
import { api, errorBlock, fmtDateTime, html, loading, mount, notice, toast, wsPath } from './core.mjs';

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Very small charges (a fraction of a paisa) read as "under ₹0.01" instead of ₹0.00.
export const rupees = value => value > 0 && value < 0.01 ? 'under ₹0.01' : inr.format(value);
const tokens = count => count.toLocaleString('en-IN');

export async function aiUsageSection(ctx, container, { owner }) {
  mount(container, loading('Loading AI usage…'));
  let data;
  try { data = await api('GET', wsPath('/ai/usage')); } catch (error) { mount(container, errorBlock(error)); return; }
  if (!ctx.alive()) return;
  const capValue = value => value == null ? '' : String(value);
  mount(container, html`<section class="card card-plain billing-ai" aria-labelledby="ai-usage-heading"><div class="billing-section-heading"><div><span class="account-panel__eyebrow">AI</span><h2 id="ai-usage-heading">AI usage</h2>
      <p>AI is charged at exactly what Schedora pays the model provider${data.buffer_percent ? `, plus ${data.buffer_percent}% to cover payment fees and exchange rate changes` : ''}. Your plan includes a monthly allowance.</p></div></div>
    <div class="grid-3 billing-ai__figures">
      <div><span class="muted">Balance</span><strong data-ai-balance>${rupees(data.balance_rupees)}</strong></div>
      <div><span class="muted">Included this month</span><strong>${rupees(data.allowance_rupees)}</strong></div>
      <div><span class="muted">Used this month</span><strong>${rupees(data.used_rupees)}</strong></div>
    </div>
    ${data.enforced && data.balance_rupees <= 0 ? notice('warn', html`<p>The AI balance is used up, so AI features are paused for this workspace until the allowance renews or the balance is topped up.</p>`) : ''}
    <p class="hint">Rate for ${data.exchange_rate.month}: ₹${data.exchange_rate.usd_inr.toFixed(2)} per US dollar. Unused monthly allowance ends with the month; purchased balance carries forward.</p>
    ${owner ? html`<form class="billing-ai__limits" data-ai-limits><fieldset><legend>Spending limits</legend>
      <label>Daily limit (₹)<input name="daily_cap_rupees" type="number" min="0" step="1" inputmode="decimal" value="${capValue(data.daily_cap_rupees)}" placeholder="No limit"></label>
      <label>Monthly limit (₹)<input name="monthly_cap_rupees" type="number" min="0" step="1" inputmode="decimal" value="${capValue(data.monthly_cap_rupees)}" placeholder="No limit"></label>
      <button class="btn btn-small" type="submit">Save limits</button><p class="hint">AI actions stop before they run once a limit would be passed. Leave empty for no limit.</p></fieldset></form>`
    : html`<p class="hint">${data.daily_cap_rupees != null || data.monthly_cap_rupees != null ? `Limits set by the owner: ${data.daily_cap_rupees != null ? `${rupees(data.daily_cap_rupees)} a day` : ''}${data.daily_cap_rupees != null && data.monthly_cap_rupees != null ? ', ' : ''}${data.monthly_cap_rupees != null ? `${rupees(data.monthly_cap_rupees)} a month` : ''}.` : 'Only the workspace owner can set AI spending limits.'}</p>`}
    <h3>Recent AI charges</h3>
    ${data.recent.length ? html`<div class="table-wrap"><table class="table"><thead><tr><th scope="col">When</th><th scope="col">Action</th><th scope="col">Model</th><th scope="col">Tokens in / out</th><th scope="col">Charge</th></tr></thead><tbody>
      ${data.recent.map(item => html`<tr><td>${fmtDateTime(item.created_at)}</td><td>${item.label}${item.status === 'failed' ? html` <span class="muted">(failed, not charged)</span>` : ''}</td><td>${item.model}</td>
        <td>${tokens(item.tokens.input + item.tokens.cache_read + item.tokens.cache_write)} / ${tokens(item.tokens.output)}</td><td>${rupees(item.charge_rupees)}</td></tr>`)}
    </tbody></table></div>` : html`<p class="muted">No AI actions yet this month.</p>`}
  </section>`);
  const form = container.querySelector('[data-ai-limits]');
  if (form) form.onsubmit = async event => {
    event.preventDefault();
    const read = name => form.elements[name].value.trim() === '' ? null : Number(form.elements[name].value);
    try {
      await api('PATCH', wsPath('/ai/settings'), { daily_cap_rupees: read('daily_cap_rupees'), monthly_cap_rupees: read('monthly_cap_rupees') });
      toast('AI spending limits saved.');
      aiUsageSection(ctx, container, { owner });
    } catch (error) { toast(error.message); }
  };
}
