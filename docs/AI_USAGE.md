# AI usage balance

Status (23 December 2026): implemented and tested locally with a stand-in Claude client. Not verified against real Anthropic billing or real Razorpay payments.

## Policy (owner decision, 23 December 2026)

Clients pay for AI exactly what Schedora is charged. Schedora's profit comes from plan prices, not from AI. Every Claude call is metered from the token counts the API returns and priced at the model's list price, converted to rupees at one published exchange rate a month. An optional buffer (`AI_CHARGE_BUFFER_PERCENT`, default 0) can absorb exchange rate changes and payment fees; whether to use it is the owner's choice.

## How a charge works

1. Before a call, the server holds the most it could cost: the request's input at about 3 characters a token, plus every allowed output token.
2. If the owner's daily or monthly limit would be passed, the call stops with `ai_cap_reached` (429) before any tokens are spent. With `BILLING_MODE=enforced`, a balance that can't cover the hold stops it with `ai_balance_low` (402).
3. After the call, the hold is returned and the actual tokens (input, output, cache reads, cache writes) are charged. A refusal is charged for the tokens it used. A call that fails without a response is charged nothing.
4. A hold left pending for 15 minutes (a stopped process) is returned automatically.

Amounts are milli-paise (1 rupee = 100,000) so a call costing a fraction of a paisa is charged exactly, rounded up to the next milli-paisa.

## Ledger

`ai_ledger` is append-only (a PostgreSQL trigger refuses updates). The balance is the sum of its entries: `allowance`, `expiry`, `purchase`, `hold`, `release`, `usage`, `adjustment`. `ai_usage` keeps one row per call with the model, tokens, dollar cost, rate and charge. `ai_settings` keeps owner limits.

- **Monthly allowance**: granted the first time a workspace uses or views AI in a month, from its active plans (Suite alone, or the sum of the separate plans held). A plan added mid-month tops it up. The unused part expires when the month ends; within a month, usage spends that month's allowance first.
- **Purchases**: `grantPurchase()` credits a top-up once per order id and never expires. Razorpay top-up checkout is not wired yet.

## Prices

`MODEL_PRICES` in `backend/src/ai/usage.mjs` holds Anthropic's list prices (December 2026) in US cents per million tokens. Cache reads default to 10% of input and cache writes to 125% unless listed. Claude Haiku 5.5 prompts above 100K input tokens use its higher rate. A model missing from the table is charged at the highest listed price and raises a release warning. Update the table when Anthropic changes prices.

## Configuration

| Variable | Meaning | Default |
| --- | --- | --- |
| `AI_USD_INR_RATE` | Rupees per US dollar for the month, from the bank's rate on last month's Anthropic bill | `88.00` (production warns until set) |
| `AI_CHARGE_BUFFER_PERCENT` | Whole percent added to AI charges, 0 to 20 | `0` |
| `AI_ALLOWANCES` | JSON of monthly rupee allowances for `evaluation`, `meet`, `forms`, `flow`, `suite` | Development: 100, 100, 100, 200, 500. Production: none |
| `AI_PAUSED` | `true` stops every AI call with `ai_paused` (503) | off |

## API

- `GET /api/workspaces/:ws/ai/usage` (owners and admins): balance, this month's allowance and use, limits, rate, buffer, prices and the last 50 calls.
- `PATCH /api/workspaces/:ws/ai/settings` (owner): `{ daily_cap_rupees, monthly_cap_rupees }`, a number or `null` for no limit.

The Plans page shows the same in an AI usage section, with the limit form for the owner.

## Open before launch

- Owner decisions: allowance amounts per plan, the buffer, and the monthly rate procedure.
- Razorpay top-up checkout for the AI balance (the Meet credit recharge flow is the model to reuse).
- Tax: whether paying Anthropic in US dollars creates GST obligations, and when registration is needed.
- A real-key smoke test comparing one month of `ai_usage` totals with Anthropic's invoice.
