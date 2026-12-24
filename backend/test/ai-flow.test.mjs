// Chat-built Flow, first version: Claude drafts a one-step flow from a description using the
// workspace's own event types, forms and members; the draft is checked exactly as a save would be,
// one correction round is allowed, and nothing is saved or run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publishedEventType, setup, signUp } from './helpers.mjs';

function fakeClaude(responses) {
  const requests = [];
  return { requests, beta: { messages: { create: async request => { requests.push(structuredClone(request)); return responses.shift(); } } } };
}
const json = value => ({ model: 'claude-opus-5-5', stop_reason: 'end_turn', usage: { input_tokens: 2500, output_tokens: 600 }, content: [{ type: 'text', text: JSON.stringify(value) }] });

async function world(env) {
  const owner = env.client();
  const { ws } = await signUp(owner, 'Coach');
  const type = await publishedEventType(owner, ws);
  const form = (await owner.post(`/api/workspaces/${ws.id}/forms`, { definition: { title: 'Application', presentation: 'classic', fields: [
    { id: 'name', type: 'short_text', label: 'Your name', required: true }, { id: 'email', type: 'email', label: 'Email', required: true }] } })).body;
  return { owner, ws, type, form };
}

test('a booking flow is drafted from a description with the workspace\'s own items, and nothing is saved', async () => {
  const env = await setup();
  try {
    const { owner, ws, type } = await world(env);
    env.app.anthropic = fakeClaude([json({ name: 'Prep questions for strategy calls', trigger_type: 'meet.booking.created', trigger_source: type.id, action_type: 'email',
      email: { to: 'invitee', subject: 'Before our call, {{invitee.name}}', body: 'Looking forward to {{booking.start}}. Three questions to think about before we meet.' }, task: null,
      unsupported: 'Sending it a day before the call needs a delay, which Flow does not have yet.' })]);
    const drafted = await owner.post(`/api/workspaces/${ws.id}/flows/ai/draft`, { prompt: 'When someone books a strategy call, email them my prep questions a day before.' });
    assert.equal(drafted.status, 200);
    assert.deepEqual([drafted.body.flow.trigger_type, drafted.body.flow.trigger_source, drafted.body.flow.action_type, drafted.body.flow.action_config.to], ['meet.booking.created', type.id, 'email', 'invitee']);
    assert.equal(drafted.body.flow.status, undefined, 'a draft carries no status; the editor saves it as a draft');
    assert.match(drafted.body.unsupported, /delay/);
    const content = env.app.anthropic.requests[0].messages[0].content;
    assert.match(content, new RegExp(type.id), 'the workspace\'s event types are offered by id');
    assert.equal(env.app.db.get('SELECT COUNT(*) AS count FROM flows WHERE workspace_id = ?', ws.id).count, 0, 'drafting saves nothing');
    assert.equal(env.app.db.get("SELECT feature FROM ai_usage WHERE status = 'settled'").feature, 'flow_draft');
    const saved = await owner.post(`/api/workspaces/${ws.id}/flows`, drafted.body.flow);
    assert.deepEqual([saved.status, saved.body.status], [201, 'draft']);
  } finally { await env.close(); }
});

test('a flow the checks refuse gets one correction round; a second refusal is reported', async () => {
  const env = await setup();
  try {
    const { owner, ws, form } = await world(env);
    // Invitee recipients need a booking trigger, so this first draft is refused.
    const wrong = { name: 'Thank applicants', trigger_type: 'forms.response.created', trigger_source: form.id, action_type: 'email', email: { to: 'invitee', subject: 'Thank you', body: 'Thanks for applying.' }, task: null, unsupported: null };
    const right = { ...wrong, email: { ...wrong.email, to: 'field:email' } };
    env.app.anthropic = fakeClaude([json(wrong), json(right)]);
    const drafted = await owner.post(`/api/workspaces/${ws.id}/flows/ai/draft`, { prompt: 'Thank everyone who applies by email.' });
    assert.equal(drafted.status, 200);
    assert.equal(drafted.body.flow.action_config.to, 'field:email');
    assert.match(env.app.anthropic.requests[1].messages.at(-1).content, /refused/);
    env.app.anthropic = fakeClaude([json(wrong), json(wrong)]);
    const failed = await owner.post(`/api/workspaces/${ws.id}/flows/ai/draft`, { prompt: 'Thank everyone who applies by email.' });
    assert.deepEqual([failed.status, failed.body.error.code], [422, 'ai_flow_invalid']);
  } finally { await env.close(); }
});

test('changing the editor\'s flow sends it along and is charged as an edit', async () => {
  const env = await setup();
  try {
    const { owner, ws } = await world(env);
    env.app.anthropic = fakeClaude([json({ name: 'Prepare for calls', trigger_type: 'meet.booking.created', trigger_source: null, action_type: 'task', email: null,
      task: { title: 'Prepare for {{invitee.name}}', details: '{{event.title}} at {{booking.start_host}}', due_in_hours: 24, assign_to: 'host' }, unsupported: null })]);
    const current = { name: 'Prepare', trigger_type: 'meet.booking.created', trigger_source: null, action_type: 'task', action_config: { title: 'Prepare', details: '', assign_to: 'none' } };
    const drafted = await owner.post(`/api/workspaces/${ws.id}/flows/ai/draft`, { prompt: 'Give the host a day to prepare and assign it to them.', flow: current });
    assert.equal(drafted.status, 200);
    assert.deepEqual([drafted.body.flow.action_config.due_in_hours, drafted.body.flow.action_config.assign_to], [24, 'host']);
    assert.match(env.app.anthropic.requests[0].messages[0].content, /The current flow/);
    assert.equal(env.app.db.get("SELECT feature FROM ai_usage WHERE status = 'settled'").feature, 'flow_edit');
  } finally { await env.close(); }
});
