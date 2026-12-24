// Create a form with AI (docs/AI_FORMS.md). The member describes the form, sees a working preview and
// what it contains, can ask for changes in plain words, and creates the draft through the same import
// route as Import JSON. Drafting saves nothing; each AI call is charged at cost from the AI balance.
import { $, api, html, mount, notice, session } from './core.mjs';
import { withEvaluationPolicy } from '/shared/forms-logic.mjs';

const plural = (count, one, many = one + 's') => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
const EXAMPLES = [
  'An application form for my 1:1 executive coaching. Ask about their role, goals and budget. Calm navy and cream look.',
  'A client intake form for a nutrition consultation, one question at a time.',
  'A short feedback form after a strategy session, with a 1 to 5 rating as choices.'
];

const errorDetails = error => {
  const problems = error.details?.problems || [];
  return html`<div class="notice notice-bad" role="alert"><p>${error.message}</p>${problems.length ? html`<ul>${problems.slice(0, 5).map(problem => html`<li>${problem}</li>`)}</ul>` : ''}</div>`;
};

/** Opens the dialog. onCreated(form) runs after the draft is created; the dialog closes first. */
export function openAiFormDialog({ onCreated, workspaceId = session.workspaceId }) {
  const path = route => `/api/workspaces/${encodeURIComponent(workspaceId)}${route}`;
  const workspaceName = session.workspaces.find(item => item.id === workspaceId)?.name || 'this workspace';
  const dialog = document.createElement('dialog');
  dialog.className = 'card import-dialog ai-form-dialog';
  dialog.setAttribute('aria-labelledby', 'ai-form-title');
  mount(dialog, html`<div class="row-between"><h2 id="ai-form-title" tabindex="-1">Create a form with AI</h2><button class="btn btn-small" type="button" data-close>Close</button></div>
    <p class="hint">Describe the form in your own words. You see a working preview before anything is created, and the draft stays unpublished in <strong>${workspaceName}</strong> until you publish it. AI use is charged at cost from your AI balance.</p>
    <label for="ai-form-prompt" data-prompt-label>What should the form do?</label>
    <textarea id="ai-form-prompt" rows="4" maxlength="2000" placeholder="${EXAMPLES[0]}"></textarea>
    <p class="hint">Examples: ${EXAMPLES.slice(1).map(example => html`<button class="btn btn-link" type="button" data-example>${example}</button>`)}</p>
    <div id="ai-form-status" tabindex="-1"></div>
    <div id="ai-form-result" tabindex="-1"></div>
    <div class="actions"><button class="btn btn-primary" type="button" data-draft>Draft form</button><button class="btn" type="button" data-close>Cancel</button></div>`);
  const opener = document.activeElement;
  document.body.append(dialog);
  const prompt = $('#ai-form-prompt', dialog);
  const result = $('#ai-form-result', dialog);
  const status = $('#ai-form-status', dialog);
  const actions = $('.actions', dialog);
  let drafted = null;
  let busy = false;

  const showDraft = async data => {
    drafted = data;
    mount(status, '');
    const { summary, warnings } = data;
    mount(result, html`<section class="import-preview" aria-labelledby="ai-form-preview-title">
      <p class="tag">Draft ready to review</p><h3 id="ai-form-preview-title">${summary.title}</h3>
      <p class="import-facts">${[plural(summary.question_count, 'question'), plural(summary.page_count, 'page'), `${summary.required_count} required`, summary.conditional_count ? plural(summary.conditional_count, 'conditional question') : null].filter(Boolean).join(' · ')}</p>
      <p class="hint">${summary.presentation === 'conversational' ? 'One question at a time' : 'Classic layout'}${summary.theme ? ` · Theme: ${summary.theme}` : ''}</p>
      ${warnings.length ? html`<div class="notice notice-warn"><ul>${warnings.map(warning => html`<li>${warning}</li>`)}</ul></div>` : ''}
      <div class="template-preview-form ai-form-preview"></div></section>`);
    const { renderForm } = await import('./forms.mjs');
    renderForm($('.ai-form-preview', result), withEvaluationPolicy(data.definition), { preview: true });
    $('[data-prompt-label]', dialog).textContent = 'Want changes? Describe them';
    prompt.value = '';
    prompt.placeholder = 'For example: make the budget question optional, and add a question about their timeline.';
    mount(actions, html`<button class="btn btn-primary" type="button" data-create>Create draft</button><button class="btn" type="button" data-draft>Apply changes</button><button class="btn" type="button" data-close>Cancel</button>`);
    result.focus();
  };

  const draft = async () => {
    if (busy) return;
    const text = prompt.value.trim();
    if (text.length < 5) { mount(status, notice('bad', html`<p>${drafted ? 'Describe the change first.' : 'Describe the form in a sentence or two first.'}</p>`)); prompt.focus(); return; }
    busy = true;
    mount(status, html`<p class="muted" role="status">${drafted ? 'Changing the draft…' : 'Drafting your form…'} This can take up to a minute.</p>`);
    try {
      const data = await api('POST', path('/forms/ai/draft'), drafted ? { prompt: text, definition: drafted.definition } : { prompt: text }, {}, { timeout: 120000 });
      await showDraft(data);
    } catch (error) {
      mount(status, html`${errorDetails(error)}${drafted ? html`<p class="hint">Your last draft below is unchanged.</p>` : ''}`);
      status.focus();
    } finally { busy = false; }
  };

  const create = async () => {
    if (busy || !drafted) return;
    busy = true;
    try {
      const { form } = await api('POST', path('/forms/import'), { source: drafted.source }, {}, { timeout: 30000 });
      dialog.returnValue = 'created';
      dialog.close();
      onCreated(form);
    } catch (error) { mount(status, errorDetails(error)); status.focus(); }
    finally { busy = false; }
  };

  dialog.addEventListener('click', event => {
    if (event.target.closest('[data-close]')) dialog.close();
    else if (event.target.closest('[data-draft]')) draft();
    else if (event.target.closest('[data-create]')) create();
    else if (event.target.closest('[data-example]')) { prompt.value = event.target.closest('[data-example]').textContent; prompt.focus(); }
  });
  dialog.addEventListener('close', () => { dialog.remove(); if (dialog.returnValue !== 'created') opener?.focus?.(); });
  dialog.showModal();
  prompt.focus();
  return dialog;
}
