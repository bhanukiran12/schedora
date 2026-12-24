# Chat-built Flow (first version)

Status (23 December 2026): implemented and tested locally with a stand-in Claude client. Not tried against the real Anthropic API.

## What members can do

In the flow editor, administrators describe what should happen in plain words (**Set it up with AI** on a new flow, **Apply with AI** on an existing one). Claude fills in the editor's own settings: name, trigger, which event type or form, and an email or a task with its text, recipient, deadline and assignee. The member reviews the summary sentence and every field, saves, simulates and enables as usual. Nothing is saved or run by the AI step.

## Limits of this version

The engine runs one trigger and one action, so AI builds within that: a booking or a form response, then one email or one task. When a request needs more (a delay, a condition, several steps, SMS or WhatsApp), Claude builds the most useful single step and says plainly what was left out; the editor shows that note. Multi-step flows, waits, conditions, approvals and AI steps inside runs need the engine work planned for February 2027.

## Safety by construction

- Claude sees only the workspace's event types, forms (titles and question ids) and members, and must use their ids.
- Structured output against a fixed schema; the draft is checked by `checkFlow`, the same validation as saving. One correction round with the exact refusal; a second refusal returns `ai_flow_invalid` (422).
- The route never saves. New AI drafts stay drafts until the member enables them.
- The description is treated as a request; the system prompt says it cannot change the rules.

## Cost

Metered at cost as `flow_draft` or `flow_edit` (docs/AI_USAGE.md). Roughly 2,500 tokens in and 600 out on Claude Opus 5.5: about ₹2.

## API

`POST /api/workspaces/:ws/flows/ai/draft` (`flows.manage`): `{ prompt, flow? }` → `{ flow, unsupported }`. `flow` is ready for `POST /flows` or `PATCH /flows/:id`.
