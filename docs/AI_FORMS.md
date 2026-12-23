# AI Forms

Status (23 December 2026): implemented and tested locally with a stand-in Claude client. Not tried against the real Anthropic API.

## What members can do

- **Create with AI** (Forms, *Choose a starting point*): describe the form, including the look, and get a draft with questions, pages, choices, show-if conditions, an ending and an optional theme. A working preview and a summary show before anything is created. Members can ask for changes in plain words as many times as they like, then press **Create draft**.
- **Design a theme with AI** (`POST /api/workspaces/:ws/form-themes/ai`): a description of a mood, brand or colours gives a font and five colours, checked like a saved theme, with contrast advice. Nothing is saved until the member saves it. The theme library button is the next step (AI themes piece).

## Safety by construction

- Claude returns JSON through structured output against a fixed schema of the definition subset it may use. Jumps, hide rules, URL parameters, media and new question types stay hand-built.
- The draft is checked by `inspectDefinition`, the same code as Import JSON. If the checks refuse it, Claude gets the exact problems once and tries again; a second refusal returns `ai_form_invalid` (422) with the problems.
- The routes never save. The member creates the draft through `POST /forms/import`, so AI can produce nothing a hand-written file couldn't, and publishing stays a separate step.
- Changing an existing draft sends the current definition and asks Claude to keep existing ids, so answers keep their meaning. Saving the change still goes through the builder's draft save, which refuses changes to ids a published version uses.
- The member's description is treated as a request; the system prompt says it cannot change the rules.

## Cost

Every call is metered at cost against the AI balance (docs/AI_USAGE.md) as `form_draft`, `form_edit` or `theme_draft`. A correction round is a second charged call. With Claude Opus 5.5 at list price, a draft is roughly 3,000 tokens in and 1,500 to 3,000 out: about ₹4 to ₹7.

## API

- `POST /api/workspaces/:ws/forms/ai/draft` (`forms.manage`): `{ prompt, definition? }` → `{ definition, summary, warnings, source }`. `source` is the definition file to send to `/forms/import`.
- `POST /api/workspaces/:ws/form-themes/ai` (`forms.manage`): `{ prompt }` → `{ theme, warnings }`.

Both share the per-client `ai` rate limit (20 a minute).
