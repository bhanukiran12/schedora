// AI Forms: Claude drafts a definition with structured output, the Import JSON checks decide whether
// it is usable, one correction round is allowed, and nothing is saved until the member imports it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, signUp } from './helpers.mjs';

function fakeClaude(responses) {
  const requests = [];
  return { requests, beta: { messages: { create: async request => { requests.push(structuredClone(request)); return responses.shift(); } } } };
}
const json = value => ({ model: 'claude-opus-5-5', stop_reason: 'end_turn', usage: { input_tokens: 3000, output_tokens: 1500 }, content: [{ type: 'text', text: JSON.stringify(value) }] });
const field = (id, type, label, extra = {}) => ({ id, type, label, help: null, required: true, placeholder: null, options: null, show_if: null, ...extra });
const APPLICATION = {
  title: 'Coaching application', description: 'Tell me about you and your goals.', presentation: 'classic', submit_label: 'Apply',
  fields: [
    field('full_name', 'short_text', 'Your full name'),
    field('email', 'email', 'Email address'),
    field('stage', 'single_choice', 'Where are you in your career?', { options: [{ id: 'founder', label: 'Founder' }, { id: 'executive', label: 'Executive' }, { id: 'other', label: 'Something else' }] }),
    field('stage_other', 'short_text', 'Tell me more', { show_if: { field: 'stage', op: 'equals', value: 'other' } }),
    field('page_goals', 'page_break', 'Your goals', { required: false }),
    field('goals', 'long_text', 'What would you like to change in the next six months?', { required: false })
  ],
  endings: [{ id: 'thanks', title: 'Thank you', message: 'I read every application and reply within two days.' }],
  theme: { name: 'Navy and cream', font: 'serif', background: '#f7f3ea', question: '#14213d', answer: '#22304f', button: '#14213d', button_text: '#ffffff' }
};

async function world(env) {
  const owner = env.client();
  const { ws } = await signUp(owner, 'Coach');
  return { owner, ws };
}

test('a form is drafted from a sentence, checked like an import, and created only on import', async () => {
  const env = await setup();
  try {
    const { owner, ws } = await world(env);
    env.app.anthropic = fakeClaude([json(APPLICATION)]);
    const before = env.app.db.get('SELECT COUNT(*) AS count FROM forms WHERE workspace_id = ?', ws.id).count;
    const drafted = await owner.post(`/api/workspaces/${ws.id}/forms/ai/draft`, { prompt: 'An application form for 1:1 executive coaching, calm navy and cream look.' });
    assert.equal(drafted.status, 200);
    assert.equal(drafted.body.summary.title, 'Coaching application');
    assert.equal(drafted.body.summary.question_count, 5);
    assert.equal(drafted.body.summary.conditional_count, 1);
    assert.equal(drafted.body.definition.fields[0].help, undefined, 'nulls from structured output are left out');
    assert.equal(drafted.body.definition.fields[4].required, undefined, 'a page break carries no required flag');
    const request = env.app.anthropic.requests[0];
    assert.equal(request.output_config.format.type, 'json_schema');
    assert.match(request.messages[0].content, /executive coaching/);
    assert.equal(env.app.db.get('SELECT COUNT(*) AS count FROM forms WHERE workspace_id = ?', ws.id).count, before, 'drafting saves nothing');
    assert.equal(env.app.db.get("SELECT feature FROM ai_usage WHERE status = 'settled'").feature, 'form_draft');
    const created = await owner.post(`/api/workspaces/${ws.id}/forms/import`, { source: drafted.body.source });
    assert.equal(created.status, 201);
    assert.equal(created.body.form.draft.title, 'Coaching application');
    assert.equal(created.body.form.draft.theme.name, 'Navy and cream');
  } finally { await env.close(); }
});

test('a draft refused by the checks gets one correction round with the exact problems', async () => {
  const env = await setup();
  try {
    const { owner, ws } = await world(env);
    const broken = { ...APPLICATION, fields: [field('Full Name', 'short_text', 'Your name'), ...APPLICATION.fields.slice(1)] };
    env.app.anthropic = fakeClaude([json(broken), json(APPLICATION)]);
    const drafted = await owner.post(`/api/workspaces/${ws.id}/forms/ai/draft`, { prompt: 'A coaching application form.' });
    assert.equal(drafted.status, 200);
    const retry = env.app.anthropic.requests[1];
    assert.match(retry.messages.at(-1).content, /refused/);
    assert.match(retry.messages.at(-1).content, /id/);
    assert.equal(env.app.db.get("SELECT COUNT(*) AS count FROM ai_usage WHERE status = 'settled'").count, 2, 'both calls are charged');

    env.app.anthropic = fakeClaude([json(broken), json(broken)]);
    const failed = await owner.post(`/api/workspaces/${ws.id}/forms/ai/draft`, { prompt: 'A coaching application form.' });
    assert.deepEqual([failed.status, failed.body.error.code], [422, 'ai_form_invalid']);
  } finally { await env.close(); }
});

test('changing an existing draft sends the current definition and asks to keep ids', async () => {
  const env = await setup();
  try {
    const { owner, ws } = await world(env);
    const changed = { ...APPLICATION, fields: APPLICATION.fields.map(item => item.id === 'goals' ? { ...item, required: true } : item) };
    env.app.anthropic = fakeClaude([json(changed)]);
    const current = { title: 'Coaching application', fields: [{ id: 'goals', type: 'long_text', label: 'Goals', required: false }] };
    const drafted = await owner.post(`/api/workspaces/${ws.id}/forms/ai/draft`, { prompt: 'Make the goals question required.', definition: current });
    assert.equal(drafted.status, 200);
    assert.match(env.app.anthropic.requests[0].messages[0].content, /Keep every existing id/);
    assert.match(env.app.anthropic.requests[0].messages[0].content, /"goals"/);
    assert.equal(env.app.db.get("SELECT feature FROM ai_usage WHERE status = 'settled'").feature, 'form_edit');
    assert.equal((await owner.post(`/api/workspaces/${ws.id}/forms/ai/draft`, { prompt: 'Hi' })).status, 400);
  } finally { await env.close(); }
});

test('a theme is designed from a description and checked like a saved theme', async () => {
  const env = await setup();
  try {
    const { owner, ws } = await world(env);
    env.app.anthropic = fakeClaude([json({ name: 'Quiet luxury', font: 'serif', background: '#F7F3EA', question: '#14213D', answer: '#22304F', button: '#14213D', button_text: '#FFFFFF' }),
      json({ name: 'Pale', font: 'system', background: '#ffffff', question: '#eeeeee', answer: '#111111', button: '#000000', button_text: '#ffffff' }),
      json({ name: 'Bad', font: 'comic', background: 'navy', question: '#000000', answer: '#000000', button: '#000000', button_text: '#ffffff' })]);
    const theme = await owner.post(`/api/workspaces/${ws.id}/form-themes/ai`, { prompt: 'quiet luxury, navy and cream' });
    assert.equal(theme.status, 200);
    assert.equal(theme.body.theme.background, '#f7f3ea');
    assert.deepEqual(theme.body.warnings, []);
    const saved = await owner.post(`/api/workspaces/${ws.id}/form-themes`, theme.body.theme);
    assert.equal(saved.status, 201);
    const pale = await owner.post(`/api/workspaces/${ws.id}/form-themes/ai`, { prompt: 'very pale' });
    assert.match(pale.body.warnings[0], /hard to read/);
    assert.equal((await owner.post(`/api/workspaces/${ws.id}/form-themes/ai`, { prompt: 'something odd' })).body.error.code, 'ai_theme_invalid');
  } finally { await env.close(); }
});

test('booking page branding is suggested for review and not saved', async () => {
  const env = await setup();
  try {
    const { owner, ws } = await world(env);
    env.app.anthropic = fakeClaude([json({ brand_color: '#1F4D3A', welcome_message: 'Welcome. Choose a time that suits you and we will take it from there.' }),
      json({ brand_color: '#f5f5f5', welcome_message: 'Hello.' }), json({ brand_color: 'green', welcome_message: 'Hi' })]);
    const before = env.app.db.get('SELECT brand_color, welcome_message FROM workspaces WHERE id = ?', ws.id);
    const suggestion = await owner.post(`/api/workspaces/${ws.id}/branding/ai`, { prompt: 'Executive coach, calm and premium, deep green' });
    assert.equal(suggestion.status, 200);
    assert.deepEqual([suggestion.body.brand_color, suggestion.body.warnings], ['#1f4d3a', []]);
    assert.deepEqual(env.app.db.get('SELECT brand_color, welcome_message FROM workspaces WHERE id = ?', ws.id), before, 'nothing is saved');
    assert.match((await owner.post(`/api/workspaces/${ws.id}/branding/ai`, { prompt: 'very pale' })).body.warnings[0], /hard to read/);
    assert.equal((await owner.post(`/api/workspaces/${ws.id}/branding/ai`, { prompt: 'green' })).body.error.code, 'ai_branding_invalid');
    assert.equal(env.app.db.get("SELECT COUNT(*) AS count FROM ai_usage WHERE feature = 'branding_draft' AND status = 'settled'").count, 3);
  } finally { await env.close(); }
});
